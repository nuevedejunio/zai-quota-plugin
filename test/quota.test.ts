import type { CredentialEntry, OpenCodeClient } from "@opencode/client";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { describe, expect, it } from "vitest";
import {
  buildBarCells,
  fetchQuota,
  formatCountdown,
  parseQuota,
  resolveKey,
} from "../src/quota";
import type { QuotaWindow } from "../src/quota";
import {
  quotaRowSpans,
  titleSpans,
  resolveApiKey,
  resolveStoredKey,
  storedKeyOf,
  planSpans,
} from "../glm-quota";

const fixture = {
  code: 200,
  msg: "Operation successful",
  success: true,
  data: {
    limits: [
      {
        type: "TOKENS_LIMIT",
        unit: 3,
        number: 5,
        percentage: 24,
        nextResetTime: 1796407271613,
      },
      {
        type: "TOKENS_LIMIT",
        unit: 6,
        number: 1,
        percentage: 39,
        nextResetTime: 1796940023999,
      },
      {
        type: "TIME_LIMIT",
        unit: 5,
        number: 1,
        usage: 100,
        currentValue: 0,
        remaining: 100,
        percentage: 0,
        nextResetTime: 1797205150999,
      },
    ],
    level: "lite",
  },
};

const MIN = 60_000;
const NOW = 1_000_000_000_000;

describe("parseQuota", () => {
  it("maps HAR fixture: 5h→24, week→39, tools→0%, level→lite", () => {
    const parsed = parseQuota(fixture);
    expect(parsed["5h"]?.percentage).toBe(24);
    expect(parsed["week"]?.percentage).toBe(39);
    expect(parsed.tools).toEqual({
      percentage: 0,
      nextResetTime: 1797205150999,
    });
    expect(parsed.level).toBe("lite");
  });

  it("keeps finite nextResetTime values", () => {
    const parsed = parseQuota(fixture);
    expect(parsed["5h"]?.nextResetTime).toBe(1796407271613);
    expect(parsed["week"]?.nextResetTime).toBe(1796940023999);
  });

  it("omits a missing weekly entry", () => {
    const parsed = parseQuota({ data: { limits: [fixture.data.limits[0]] } });
    expect(parsed["5h"]?.percentage).toBe(24);
    expect(parsed["week"]).toBeUndefined();
  });

  it("drops countdown when nextResetTime is garbage", () => {
    const parsed = parseQuota({
      data: { limits: [{ type: "TOKENS_LIMIT", unit: 3, percentage: 10, nextResetTime: "soon" }] },
    });
    expect(parsed["5h"]?.percentage).toBe(10);
    expect(parsed["5h"]?.nextResetTime).toBeUndefined();
  });

  it("drops entries with non-finite percentage", () => {
    const parsed = parseQuota({
      data: { limits: [{ type: "TOKENS_LIMIT", unit: 3, percentage: "99" }] },
    });
    expect(parsed["5h"]).toBeUndefined();
  });

  it("tolerates garbage payloads", () => {
    expect(parseQuota(null)).toEqual({});
    expect(parseQuota(undefined)).toEqual({});
    expect(parseQuota({})).toEqual({});
    expect(parseQuota({ data: { limits: "x" } })).toEqual({});
    expect(parseQuota({ data: { limits: [null, 3, { type: "TOKENS_LIMIT" }] } })).toEqual({});
  });
});

const timeLimitEntry = fixture.data.limits.find((entry) => entry.type === "TIME_LIMIT")!;

describe("parseQuota tools entry", () => {
  it("ignores usageDetails when present", () => {
    const withDetails = {
      ...fixture,
      data: {
        ...fixture.data,
        limits: [
          ...fixture.data.limits.filter((entry) => entry.type !== "TIME_LIMIT"),
          { ...timeLimitEntry, usageDetails: [{ modelCode: "search-prime", usage: 51 }] },
        ],
      },
    };
    const parsed = parseQuota(withDetails);
    expect(parsed.tools).toEqual({
      percentage: 0,
      nextResetTime: 1797205150999,
    });
  });

  it("omits tools when the TIME_LIMIT entry is missing", () => {
    const parsed = parseQuota({
      code: 200,
      msg: "Operation successful",
      success: true,
      data: {
        limits: fixture.data.limits.filter((entry) => entry.type !== "TIME_LIMIT"),
        level: "lite",
      },
    });
    expect(parsed.tools).toBeUndefined();
    expect(parsed["week"]?.percentage).toBe(39);
    expect(parsed.level).toBe("lite");
  });

  it("parses TIME_LIMIT with only a percentage, ignoring allowance fields", () => {
    const parsed = parseQuota({
      data: {
        limits: [{ type: "TIME_LIMIT", unit: 5, usage: 100, currentValue: 5, remaining: 95, percentage: 42 }],
      },
    });
    expect(parsed.tools).toEqual({ percentage: 42 });
  });

  it("drops TIME_LIMIT entries without a finite percentage", () => {
    const parsed = parseQuota({
      data: {
        limits: [{ type: "TIME_LIMIT", unit: 5, usage: 100, currentValue: 5, remaining: 95 }],
      },
    });
    expect(parsed.tools).toBeUndefined();
  });

  it("keeps only the first TIME_LIMIT entry", () => {
    const parsed = parseQuota({
      data: { limits: [timeLimitEntry, { ...timeLimitEntry, percentage: 99 }] },
    });
    expect(parsed.tools?.percentage).toBe(0);
  });

  it("keeps parsing windows when limits is missing but level exists", () => {
    const parsed = parseQuota({ data: { level: "pro" } });
    expect(parsed).toEqual({ level: "pro" });
  });

  it("omits level when absent or empty", () => {
    const withLevel = parseQuota({ data: { limits: fixture.data.limits, level: "lite" } });
    expect(withLevel.level).toBe("lite");
    const withoutLevel = parseQuota({ data: { limits: fixture.data.limits } });
    expect(withoutLevel.level).toBeUndefined();
    expect(withoutLevel.tools).toBeDefined();
    const emptyLevel = parseQuota({ data: { limits: fixture.data.limits, level: "" } });
    expect(emptyLevel.level).toBeUndefined();
  });
});

describe("formatCountdown", () => {
  it("formats hours + minutes under 48h", () => {
    expect(formatCountdown(NOW + 133 * MIN, NOW)).toBe("2h 13m");
  });

  it("formats days + hours over 48h", () => {
    expect(formatCountdown(NOW + 76 * 60 * MIN, NOW)).toBe("3d 4h");
  });

  it("formats minutes under 1h", () => {
    expect(formatCountdown(NOW + 30 * MIN, NOW)).toBe("30m");
  });

  it("clamps past/negative to 0m", () => {
    expect(formatCountdown(NOW - 5 * MIN, NOW)).toBe("0m");
    expect(formatCountdown(NOW, NOW)).toBe("0m");
  });

  it("returns empty string for non-finite input", () => {
    expect(formatCountdown(Number.NaN)).toBe("");
    expect(formatCountdown(Number.POSITIVE_INFINITY)).toBe("");
  });
});

describe("resolveKey", () => {
  it("options.apiKey wins over env", () => {
    expect(resolveKey({ apiKey: "  opt-key  " }, { ZAI_API_KEY: "env-key" })).toBe("opt-key");
  });

  it("falls back to env.ZAI_API_KEY", () => {
    expect(resolveKey(undefined, { ZAI_API_KEY: "env-key" })).toBe("env-key");
    expect(resolveKey({}, { ZAI_API_KEY: " env-key " })).toBe("env-key");
  });

  it("falls back to env.ZHIPU_API_KEY alone", () => {
    expect(resolveKey(undefined, { ZHIPU_API_KEY: "zhipu-key" })).toBe("zhipu-key");
    expect(resolveKey(undefined, { ZHIPU_API_KEY: "  zhipu-key  " })).toBe("zhipu-key");
  });

  it("env.ZAI_API_KEY wins over env.ZHIPU_API_KEY", () => {
    expect(
      resolveKey(undefined, { ZAI_API_KEY: "zai-key", ZHIPU_API_KEY: "zhipu-key" }),
    ).toBe("zai-key");
  });

  it("options.apiKey wins over both env vars", () => {
    expect(
      resolveKey({ apiKey: "opt-key" }, { ZAI_API_KEY: "zai-key", ZHIPU_API_KEY: "zhipu-key" }),
    ).toBe("opt-key");
  });

  it("returns undefined when absent or empty", () => {
    expect(resolveKey(undefined, {})).toBeUndefined();
    expect(resolveKey(undefined, undefined)).toBeUndefined();
    expect(resolveKey({}, { ZAI_API_KEY: "" })).toBeUndefined();
    expect(resolveKey({ apiKey: "   " }, { ZAI_API_KEY: undefined })).toBeUndefined();
  });
});

interface MockReply {
  status: number;
  body: string;
  contentType?: string;
}

async function serve(reply: () => MockReply) {
  const seenAuth: { value: string | null } = { value: null };
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    seenAuth.value = req.headers.authorization ?? null;
    const { status, body, contentType } = reply();
    res.writeHead(status, { "content-type": contentType ?? "text/plain" });
    res.end(body);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
    server.listen(0);
  });
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  return {
    port,
    seenAuth,
    stop: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

describe("fetchQuota", () => {
  it("sends bearer auth and returns parsed JSON", async () => {
    const server = await serve(() => ({
      status: 200,
      body: JSON.stringify({ ok: true }),
      contentType: "application/json",
    }));
    try {
      const payload = (await fetchQuota(`http://localhost:${server.port}`, "sekrit")) as {
        ok: boolean;
      };
      expect(payload.ok).toBe(true);
      expect(server.seenAuth.value).toBe("Bearer sekrit");
    } finally {
      await server.stop();
    }
  });

  it("rejects on HTTP 500", async () => {
    const server = await serve(() => ({ status: 500, body: "boom" }));
    try {
      await expect(fetchQuota(`http://localhost:${server.port}`, "k")).rejects.toThrow();
    } finally {
      await server.stop();
    }
  });

  it("rejects on invalid JSON", async () => {
    const server = await serve(() => ({ status: 200, body: "not json" }));
    try {
      await expect(fetchQuota(`http://localhost:${server.port}`, "k")).rejects.toThrow();
    } finally {
      await server.stop();
    }
  });
});

const window5h: QuotaWindow = {
  percentage: 6,
  nextResetTime: NOW + 52 * MIN,
};

const windowWeek: QuotaWindow = {
  percentage: 85,
  nextResetTime: NOW + (4 * 24 + 23) * 60 * MIN,
};

const filledCount = (percent: number): number =>
  buildBarCells(percent).filter((c) => c === "▪").length;

const glyphsOf = (row: string): string => (row.match(/[▪▫]/g) ?? []).join("");

const ROW_SHAPE = /^(5h|week)\s{2,}\d{1,3}% [▪▫]{7}( ↻ \S.*)?$/;

describe("buildBarCells", () => {
  it("always returns exactly 7 cells", () => {
    for (const percent of [-5, 0, 1, 6, 50, 71, 72, 85, 99, 100, 150, Number.NaN]) {
      expect(buildBarCells(percent)).toHaveLength(7);
    }
  });

  it("rounds to nearest: 50→4, 99→7, 0→0, 71→5, 72→5, 100→7", () => {
    expect(filledCount(50)).toBe(4);
    expect(filledCount(99)).toBe(7);
    expect(filledCount(0)).toBe(0);
    expect(filledCount(71)).toBe(5);
    expect(filledCount(72)).toBe(5);
    expect(filledCount(100)).toBe(7);
  });

  it("clamps out-of-range percents: -5→0, 150→7", () => {
    expect(filledCount(-5)).toBe(0);
    expect(filledCount(150)).toBe(7);
  });

  it("treats non-finite percents (NaN, ±Infinity) as 0 filled", () => {
    expect(filledCount(Number.NaN)).toBe(0);
    expect(filledCount(Number.POSITIVE_INFINITY)).toBe(0);
    expect(filledCount(Number.NEGATIVE_INFINITY)).toBe(0);
    expect(buildBarCells(Number.NaN).every((c) => c === "▫")).toBe(true);
  });

  it("uses ▪ for filled, ▫ for empty, ordered filled-first", () => {
    const cells = buildBarCells(50);
    expect(cells.every((c) => c === "▪" || c === "▫")).toBe(true);
    expect(cells.join("")).toBe("▪▪▪▪▫▫▫");
    const firstEmpty = cells.indexOf("▫");
    expect(cells.slice(0, firstEmpty).every((c) => c === "▪")).toBe(true);
    expect(cells.slice(firstEmpty).every((c) => c === "▫")).toBe(true);
  });
});

const rowText = (label: "5h" | "week", window: QuotaWindow, now: number): string =>
  quotaRowSpans(label, window, now)
    .map((span) => span.text)
    .join("");

describe("quotaRowSpans", () => {
  it("renders the 5h fixture: '5h     6% ▫▫▫▫▫▫▫ ↻ 52m'", () => {
    expect(rowText("5h", window5h, NOW)).toBe("5h     6% ▫▫▫▫▫▫▫ ↻ 52m");
  });

  it("renders the week fixture: 'week  85% ▪▪▪▪▪▪▫ ↻ 4d 23h' with 6 filled / 1 empty", () => {
    const row = rowText("week", windowWeek, NOW);
    expect(row).toBe("week  85% ▪▪▪▪▪▪▫ ↻ 4d 23h");
    expect(glyphsOf(row).split("▪")).toHaveLength(7);
    expect(row).toHaveLength(26);
  });

  it("right-aligns the percent in a 4-char column", () => {
    const percentColumn = (percentage: number) =>
      rowText("5h", { percentage }, NOW).slice(5, 9);
    expect(percentColumn(0)).toBe("  0%");
    expect(percentColumn(6)).toBe("  6%");
    expect(percentColumn(85)).toBe(" 85%");
    expect(percentColumn(100)).toBe("100%");
  });

  it("keeps the bar at 7 glyphs and the row ≤ 25 chars across percentages", () => {
    for (const percentage of [0, 6, 50, 85, 99, 100]) {
      const label = percentage === 100 ? "5h" : "week";
      const row = rowText(label, { percentage, nextResetTime: NOW + 52 * MIN }, NOW);
      expect(glyphsOf(row)).toHaveLength(7);
      expect(row.length).toBeLessThanOrEqual(25);
      expect(row).toMatch(ROW_SHAPE);
    }
    expect(rowText("5h", { percentage: 100, nextResetTime: NOW + 52 * MIN }, NOW)).toBe(
      "5h   100% ▪▪▪▪▪▪▪ ↻ 52m",
    );
    expect(rowText("week", { percentage: 100, nextResetTime: NOW + 52 * MIN }, NOW)).toBe(
      "week 100% ▪▪▪▪▪▪▪ ↻ 52m",
    );
  });

  it("omits the ↻ suffix entirely when nextResetTime is undefined", () => {
    const row = rowText("week", { percentage: 42 }, NOW);
    expect(row).toBe("week  42% ▪▪▪▫▫▫▫");
    expect(row.includes("↻")).toBe(false);
    expect(row.endsWith("▫")).toBe(true);
    expect(row).toMatch(ROW_SHAPE);
  });

  it("never renders the word 'resets' in any row", () => {
    for (const percentage of [0, 6, 50, 85, 99, 100]) {
      const withReset = rowText("5h", { percentage, nextResetTime: NOW + 133 * MIN }, NOW);
      const withoutReset = rowText("5h", { percentage }, NOW);
      expect(withReset).not.toContain("resets");
      expect(withoutReset).not.toContain("resets");
    }
  });

  it("keeps src/ and glm-quota.tsx free of the word 'resets'", async () => {
    for (const path of ["src/quota.ts", "glm-quota.tsx"]) {
      const source = await readFile(new URL(`../${path}`, import.meta.url), "utf8");
      expect(source.includes("resets")).toBe(false);
    }
  });
});

describe("quotaRowSpans color tokens", () => {
  it("maps the title to theme.text with bold", () => {
    expect(titleSpans()).toEqual([{ text: "Z.ai quota", fg: "text", bold: true }]);
  });

  it("renders the label prefix in textMuted and the percent in text", () => {
    const spans = quotaRowSpans("week", windowWeek, NOW);
    expect(spans[0]).toEqual({ text: "week ", fg: "textMuted" });
    expect(spans[1]).toEqual({ text: " 85%", fg: "text" });
    expect(spans[2]).toEqual({ text: " ", fg: "text" });
  });

  it("maps filled ▪ spans to primary and empty ▫ spans to textMuted", () => {
    const spans = quotaRowSpans("week", windowWeek, NOW);
    expect(spans).toHaveLength(11);
    const glyphs = spans.slice(3, 10);
    expect(glyphs.map((s) => s.text).join("")).toBe("▪▪▪▪▪▪▫");
    expect(glyphs.filter((s) => s.fg === "primary")).toHaveLength(6);
    expect(glyphs.filter((s) => s.fg === "textMuted")).toHaveLength(1);
    for (const span of glyphs) {
      expect(span.fg).toBe(span.text === "▪" ? "primary" : "textMuted");
    }
  });

  it("renders the ↻ suffix in textMuted", () => {
    const spans = quotaRowSpans("5h", window5h, NOW);
    expect(spans).toHaveLength(11);
    expect(spans[10]).toEqual({ text: " ↻ 52m", fg: "textMuted" });
  });

  it("omits the suffix span when nextResetTime is undefined", () => {
    const spans = quotaRowSpans("5h", { percentage: 6 }, NOW);
    expect(spans).toHaveLength(10);
    expect(spans.some((s) => s.text.includes("↻"))).toBe(false);
  });
});

const toolsFixture: QuotaWindow = {
  percentage: 58,
  nextResetTime: NOW + (3 * 24 + 4) * 60 * MIN,
};

const toolsRowText = (tools: QuotaWindow, now: number): string =>
  quotaRowSpans("tools", tools, now)
    .map((span) => span.text)
    .join("");

describe("toolsRowSpans", () => {
  it("renders the tools fixture: 'tools 58% ▪▪▪▪▫▫▫ ↻ 3d 4h'", () => {
    expect(toolsRowText(toolsFixture, NOW)).toBe("tools 58% ▪▪▪▪▫▫▫ ↻ 3d 4h");
  });

  it("omits the ↻ suffix when nextResetTime is undefined", () => {
    expect(toolsRowText({ ...toolsFixture, nextResetTime: undefined }, NOW)).toBe(
      "tools 58% ▪▪▪▪▫▫▫",
    );
  });

  it("renders the bar from percentage: 0→empty, 100→full", () => {
    expect(toolsRowText({ ...toolsFixture, percentage: 0 }, NOW)).toContain("▫▫▫▫▫▫▫");
    expect(toolsRowText({ ...toolsFixture, percentage: 100 }, NOW)).toContain("▪▪▪▪▪▪▪");
  });

  it("keeps the label in a 5-char column and the percent right-aligned in 4", () => {
    const row = toolsRowText({ ...toolsFixture, percentage: 5 }, NOW);
    expect(row.startsWith("tools  5% ")).toBe(true);
  });

  it("maps the label to textMuted, the percent to text, bar to primary/textMuted", () => {
    const spans = quotaRowSpans("tools", toolsFixture, NOW);
    expect(spans[0]).toEqual({ text: "tools", fg: "textMuted" });
    expect(spans[1]).toEqual({ text: " 58%", fg: "text" });
    const glyphs = spans.slice(3, 10);
    for (const span of glyphs) {
      expect(span.fg).toBe(span.text === "▪" ? "primary" : "textMuted");
    }
    expect(spans[10]).toEqual({ text: " ↻ 3d 4h", fg: "textMuted" });
  });
});

describe("planSpans", () => {
  it("renders 'Plan: lite' in textMuted", () => {
    expect(planSpans("lite")).toEqual([{ text: "Plan: lite", fg: "textMuted" }]);
  });

  it("renders any plan string verbatim", () => {
    expect(planSpans("pro")[0]?.text).toBe("Plan: pro");
  });
});

type FakeClient = Pick<OpenCodeClient, "provider" | "credential">;

const keyEntry = (integrationID: string, key: string, active = true): CredentialEntry => ({
  id: `cred-${key}`,
  integrationID,
  label: "fake credential",
  active,
  value: { type: "key", key },
});

const oauthEntry = (integrationID: string, active = true): CredentialEntry => ({
  id: `cred-${integrationID}-oauth`,
  integrationID,
  label: "fake credential",
  active,
  value: {
    type: "oauth",
    methodID: "fake-method",
    refresh: "fake-refresh",
    access: "fake-access",
    expires: 0,
  },
});

const externalEntry = (integrationID: string, active = true): CredentialEntry => ({
  id: `cred-${integrationID}-external`,
  integrationID,
  label: "fake credential",
  active,
  value: { type: "external", methodID: "fake-method" },
});

const fakeClient = (
  opts: {
    integrationID?: string;
    providerRejects?: boolean;
    listRejects?: boolean;
    entries?: CredentialEntry[];
  } = {},
): { calls: { provider: number; list: number }; client: FakeClient } => {
  const calls = { provider: 0, list: 0 };
  const client = {
    provider: {
      get: async () => {
        calls.provider++;
        if (opts.providerRejects) throw new Error("fake provider.get failure");
        return { location: {}, data: { integrationID: opts.integrationID } };
      },
    },
    credential: {
      list: async () => {
        calls.list++;
        if (opts.listRejects) throw new Error("fake credential.list failure");
        return opts.entries ?? [];
      },
    },
  };
  return { calls, client: client as unknown as FakeClient };
};

// throws synchronously if anything invokes the client at all
const throwingClient = (): FakeClient =>
  ({
    provider: {
      get: () => {
        throw new Error("fake provider.get must not be called");
      },
    },
    credential: {
      list: () => {
        throw new Error("fake credential.list must not be called");
      },
    },
  }) as unknown as FakeClient;

describe("storedKeyOf", () => {
  it("S1-1: returns the active key credential matching integrationID exactly", () => {
    const entries = [
      keyEntry("other-integration", "unrelated-key-1"),
      keyEntry("zai-coding-plan", "stored-key-exact-1"),
    ];
    expect(storedKeyOf(entries, "zai-coding-plan")).toBe("stored-key-exact-1");
  });

  it("S1-1: skips inactive entries even when integrationID matches exactly", () => {
    const entries = [
      keyEntry("zai-coding-plan", "inactive-key-1", false),
      keyEntry("zai-coding-plan", "active-key-2"),
    ];
    expect(storedKeyOf(entries, "zai-coding-plan")).toBe("active-key-2");
  });

  it("S1-1: skips oauth/external-typed entries even when integrationID matches", () => {
    const entries = [
      oauthEntry("zai-coding-plan"),
      externalEntry("zai-coding-plan"),
      keyEntry("zai-coding-plan", "typed-key-1"),
    ];
    expect(storedKeyOf(entries, "zai-coding-plan")).toBe("typed-key-1");
  });

  it("S1-1: returns undefined when no entry matches the integrationID", () => {
    const entries = [keyEntry("unrelated", "unrelated-key-1"), oauthEntry("unrelated-2")];
    expect(storedKeyOf(entries, "zai-coding-plan")).toBeUndefined();
  });

  it("S1-2: falls back to a case-insensitive zai substring when no exact match", () => {
    const entries = [
      keyEntry("unrelated-integration", "unrelated-key-1"),
      keyEntry("ZAI-Coding-Plan", "mixed-case-key-1"),
    ];
    expect(storedKeyOf(entries, "zai-coding-plan")).toBe("mixed-case-key-1");
    expect(storedKeyOf(entries, undefined)).toBe("mixed-case-key-1");
  });

  it("S1-2: substring fallback matches ids that merely contain zai", () => {
    const entries = [keyEntry("some-zai-integration", "substring-key-1")];
    expect(storedKeyOf(entries, "zai-coding-plan")).toBe("substring-key-1");
    expect(storedKeyOf(entries, undefined)).toBe("substring-key-1");
  });

  it("S1-2: multiple zai-ish active credentials resolve to the first in list order", () => {
    const entries = [
      keyEntry("unrelated", "unrelated-key-1"),
      keyEntry("ZAI-PROD", "first-zai-key-2"),
      keyEntry("zai-dev", "second-zai-key-3"),
    ];
    expect(storedKeyOf(entries, undefined)).toBe("first-zai-key-2");
    expect(storedKeyOf(entries, "zai-coding-plan")).toBe("first-zai-key-2");
  });

  it("S1-2: inactive zai-ish entries are skipped in the fallback", () => {
    const entries = [
      keyEntry("ZAI-PROD", "inactive-key-1", false),
      keyEntry("zai-dev", "active-key-2"),
    ];
    expect(storedKeyOf(entries, undefined)).toBe("active-key-2");
  });

  it("returns undefined when no active key entry is zai-ish", () => {
    const entries = [keyEntry("unrelated", "unrelated-key-1"), oauthEntry("also-unrelated")];
    expect(storedKeyOf(entries, undefined)).toBeUndefined();
    expect(storedKeyOf([], "zai-coding-plan")).toBeUndefined();
  });
});

describe("resolveStoredKey", () => {
  it("S1-1: resolves via provider.get integrationID exact match with exactly 2 client calls", async () => {
    const { calls, client } = fakeClient({
      integrationID: "zai-coding-plan",
      entries: [
        keyEntry("unrelated", "unrelated-key-1"),
        keyEntry("zai-coding-plan", "stored-key-exact-1"),
      ],
    });
    await expect(resolveStoredKey(client)).resolves.toBe("stored-key-exact-1");
    expect(calls).toEqual({ provider: 1, list: 1 });
  });

  it("S1-2: falls back to substring when provider.get rejects", async () => {
    const { client } = fakeClient({
      providerRejects: true,
      entries: [keyEntry("ZAI-Coding-Plan", "fallback-key-1")],
    });
    await expect(resolveStoredKey(client)).resolves.toBe("fallback-key-1");
  });

  it("S1-2: falls back to substring when provider.get yields no integrationID", async () => {
    const { client } = fakeClient({
      entries: [keyEntry("some-zai-integration", "fallback-key-2")],
    });
    await expect(resolveStoredKey(client)).resolves.toBe("fallback-key-2");
  });

  it("prefers the exact integrationID match over zai-substring entries", async () => {
    const { client } = fakeClient({
      integrationID: "zai-coding-plan",
      entries: [
        keyEntry("zai-other", "substring-key-1"),
        keyEntry("zai-coding-plan", "exact-key-2"),
      ],
    });
    await expect(resolveStoredKey(client)).resolves.toBe("exact-key-2");
  });

  it("S3-1: empty credential list resolves to undefined", async () => {
    const { client } = fakeClient({ integrationID: "zai-coding-plan", entries: [] });
    await expect(resolveStoredKey(client)).resolves.toBeUndefined();
  });

  it("S3-1: only wrong-typed credentials resolve to undefined", async () => {
    const { client } = fakeClient({
      integrationID: "zai-coding-plan",
      entries: [oauthEntry("zai-coding-plan"), externalEntry("zai-coding-plan")],
    });
    await expect(resolveStoredKey(client)).resolves.toBeUndefined();
  });

  it("S3-1: credential.list rejecting resolves to undefined without throwing", async () => {
    const { client } = fakeClient({ integrationID: "zai-coding-plan", listRejects: true });
    await expect(resolveStoredKey(client)).resolves.toBeUndefined();
  });

  it("S3-1: provider.get and credential.list both rejecting resolves to undefined", async () => {
    const { client } = fakeClient({ providerRejects: true, listRejects: true });
    await expect(resolveStoredKey(client)).resolves.toBeUndefined();
  });
});

describe("resolveApiKey chain", () => {
  it("S2-1: non-blank options.apiKey wins, trimmed, with zero client calls", async () => {
    const { calls, client } = fakeClient({
      integrationID: "zai-coding-plan",
      entries: [keyEntry("zai-coding-plan", "stored-key-1")],
    });
    await expect(
      resolveApiKey({ apiKey: "  opt-key-1  " }, client, { ZAI_API_KEY: "env-key-1" }),
    ).resolves.toBe("opt-key-1");
    expect(calls).toEqual({ provider: 0, list: 0 });
  });

  it("S2-1: non-blank options key wins even when the client would throw on any call", async () => {
    await expect(
      resolveApiKey({ apiKey: "opt-key-2" }, throwingClient(), { ZAI_API_KEY: "env-key-2" }),
    ).resolves.toBe("opt-key-2");
  });

  it("S2-1: blank/whitespace/absent options.apiKey does not short-circuit", async () => {
    const { client } = fakeClient({
      integrationID: "zai-coding-plan",
      entries: [keyEntry("zai-coding-plan", "stored-key-3")],
    });
    await expect(resolveApiKey({ apiKey: "   " }, client, {})).resolves.toBe("stored-key-3");
    await expect(resolveApiKey({ apiKey: "" }, client, {})).resolves.toBe("stored-key-3");
    await expect(resolveApiKey({}, client, {})).resolves.toBe("stored-key-3");
  });

  it("S3-1: no options and no stored key falls through to env ZAI_API_KEY", async () => {
    const { client } = fakeClient({ integrationID: "zai-coding-plan", entries: [] });
    await expect(resolveApiKey({}, client, { ZAI_API_KEY: "env-zai-key-1" })).resolves.toBe(
      "env-zai-key-1",
    );
  });

  it("S3-1: env ZHIPU_API_KEY used when ZAI_API_KEY is absent", async () => {
    const { client } = fakeClient({
      providerRejects: true,
      entries: [keyEntry("unrelated", "unrelated-key-1")],
    });
    await expect(resolveApiKey({}, client, { ZHIPU_API_KEY: "env-zhipu-key-1" })).resolves.toBe(
      "env-zhipu-key-1",
    );
  });

  it("S3-1: all sources empty resolves to undefined", async () => {
    const { client } = fakeClient({ providerRejects: true, entries: [] });
    await expect(resolveApiKey({}, client, {})).resolves.toBeUndefined();
  });

  it("SC-003: options beat stored beat env when all are present", async () => {
    const withOptions = fakeClient({
      integrationID: "zai-coding-plan",
      entries: [keyEntry("zai-coding-plan", "stored-key-1")],
    });
    await expect(
      resolveApiKey(
        { apiKey: "opt-key-1" },
        withOptions.client,
        { ZAI_API_KEY: "env-key-1", ZHIPU_API_KEY: "env-key-2" },
      ),
    ).resolves.toBe("opt-key-1");

    const noOptions = fakeClient({
      integrationID: "zai-coding-plan",
      entries: [keyEntry("zai-coding-plan", "stored-key-2")],
    });
    await expect(
      resolveApiKey({}, noOptions.client, { ZAI_API_KEY: "env-key-3", ZHIPU_API_KEY: "env-key-4" }),
    ).resolves.toBe("stored-key-2");

    const storedAbsent = fakeClient({ providerRejects: true, entries: [] });
    await expect(resolveApiKey({}, storedAbsent.client, { ZAI_API_KEY: "env-key-5" })).resolves.toBe(
      "env-key-5",
    );
  });
});
