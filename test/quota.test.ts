import { describe, expect, it } from "bun:test";
import {
  buildCompactBarCells,
  fetchQuota,
  formatCountdown,
  parseQuota,
  resolveKey,
} from "../src/quota";
import type { QuotaWindow } from "../src/quota";
import { quotaRowSpans, quotaRowText, titleSpans } from "../glm-quota";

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
  it("maps HAR fixture: 5h→24, week→39, TIME_LIMIT ignored", () => {
    const parsed = parseQuota(fixture);
    expect(parsed.fiveHour?.label).toBe("5h");
    expect(parsed.fiveHour?.percentage).toBe(24);
    expect(parsed.weekly?.label).toBe("week");
    expect(parsed.weekly?.percentage).toBe(39);
    expect(Object.keys(parsed).sort()).toEqual(["fiveHour", "weekly"]);
  });

  it("keeps finite nextResetTime values", () => {
    const parsed = parseQuota(fixture);
    expect(parsed.fiveHour?.nextResetTime).toBe(1796407271613);
    expect(parsed.weekly?.nextResetTime).toBe(1796940023999);
  });

  it("omits a missing weekly entry", () => {
    const parsed = parseQuota({ data: { limits: [fixture.data.limits[0]] } });
    expect(parsed.fiveHour?.percentage).toBe(24);
    expect(parsed.weekly).toBeUndefined();
  });

  it("drops countdown when nextResetTime is garbage", () => {
    const parsed = parseQuota({
      data: { limits: [{ type: "TOKENS_LIMIT", unit: 3, percentage: 10, nextResetTime: "soon" }] },
    });
    expect(parsed.fiveHour?.percentage).toBe(10);
    expect(parsed.fiveHour?.nextResetTime).toBeUndefined();
  });

  it("drops entries with non-finite percentage", () => {
    const parsed = parseQuota({
      data: { limits: [{ type: "TOKENS_LIMIT", unit: 3, percentage: "99" }] },
    });
    expect(parsed.fiveHour).toBeUndefined();
  });

  it("tolerates garbage payloads", () => {
    expect(parseQuota(null)).toEqual({});
    expect(parseQuota(undefined)).toEqual({});
    expect(parseQuota({})).toEqual({});
    expect(parseQuota({ data: { limits: "x" } })).toEqual({});
    expect(parseQuota({ data: { limits: [null, 3, { type: "TOKENS_LIMIT" }] } })).toEqual({});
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

describe("fetchQuota", () => {
  it("sends bearer auth and returns parsed JSON", async () => {
    const seenAuth: { value: string | null } = { value: null };
    const server = Bun.serve({
      port: 0,
      fetch: (req) => {
        seenAuth.value = req.headers.get("authorization");
        return Response.json({ ok: true });
      },
    });
    try {
      const payload = (await fetchQuota(`http://localhost:${server.port}`, "sekrit")) as {
        ok: boolean;
      };
      expect(payload.ok).toBe(true);
      expect(seenAuth.value).toBe("Bearer sekrit");
    } finally {
      server.stop(true);
    }
  });

  it("rejects on HTTP 500", async () => {
    const server = Bun.serve({
      port: 0,
      fetch: () => new Response("boom", { status: 500 }),
    });
    try {
      await expect(fetchQuota(`http://localhost:${server.port}`, "k")).rejects.toThrow();
    } finally {
      server.stop(true);
    }
  });

  it("rejects on invalid JSON", async () => {
    const server = Bun.serve({
      port: 0,
      fetch: () => new Response("not json", { status: 200 }),
    });
    try {
      await expect(fetchQuota(`http://localhost:${server.port}`, "k")).rejects.toThrow();
    } finally {
      server.stop(true);
    }
  });
});

const window5h: QuotaWindow = {
  label: "5h",
  percentage: 6,
  nextResetTime: NOW + 52 * MIN,
};

const windowWeek: QuotaWindow = {
  label: "week",
  percentage: 85,
  nextResetTime: NOW + (4 * 24 + 23) * 60 * MIN,
};

const filledCount = (percent: number): number =>
  buildCompactBarCells(percent).filter((c) => c.filled).length;

const glyphsOf = (row: string): string => (row.match(/[▪▫]/g) ?? []).join("");

const ROW_SHAPE = /^(5h|week)\s{2,}\d{1,3}% [▪▫]{7}( ↻ \S.*)?$/;

describe("buildCompactBarCells", () => {
  it("always returns exactly 7 cells", () => {
    for (const percent of [-5, 0, 1, 6, 50, 71, 72, 85, 99, 100, 150, Number.NaN]) {
      expect(buildCompactBarCells(percent)).toHaveLength(7);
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
    expect(buildCompactBarCells(Number.NaN).every((c) => c.char === "▫")).toBe(true);
  });

  it("uses ▪ for filled, ▫ for empty, ordered filled-first", () => {
    const cells = buildCompactBarCells(50);
    expect(cells.every((c) => c.char === "▪" || c.char === "▫")).toBe(true);
    expect(cells.every((c) => c.filled === (c.char === "▪"))).toBe(true);
    expect(cells.map((c) => c.char).join("")).toBe("▪▪▪▪▫▫▫");
    const firstEmpty = cells.findIndex((c) => !c.filled);
    expect(cells.slice(0, firstEmpty).every((c) => c.filled)).toBe(true);
    expect(cells.slice(firstEmpty).every((c) => !c.filled)).toBe(true);
  });
});

describe("quotaRowText", () => {
  it("renders the 5h fixture: '5h     6% ▫▫▫▫▫▫▫ ↻ 52m'", () => {
    expect(quotaRowText(window5h, NOW)).toBe("5h     6% ▫▫▫▫▫▫▫ ↻ 52m");
  });

  it("renders the week fixture: 'week  85% ▪▪▪▪▪▪▫ ↻ 4d 23h' with 6 filled / 1 empty", () => {
    const row = quotaRowText(windowWeek, NOW);
    expect(row).toBe("week  85% ▪▪▪▪▪▪▫ ↻ 4d 23h");
    expect(glyphsOf(row).split("▪")).toHaveLength(7);
    expect(row).toHaveLength(26);
  });

  it("right-aligns the percent in a 4-char column", () => {
    const percentColumn = (percentage: number) =>
      quotaRowText({ label: "5h", percentage }, NOW).slice(5, 9);
    expect(percentColumn(0)).toBe("  0%");
    expect(percentColumn(6)).toBe("  6%");
    expect(percentColumn(85)).toBe(" 85%");
    expect(percentColumn(100)).toBe("100%");
  });

  it("keeps the bar at 7 glyphs and the row ≤ 25 chars across percentages", () => {
    for (const percentage of [0, 6, 50, 85, 99, 100]) {
      const label = percentage === 100 ? "5h" : "week";
      const row = quotaRowText(
        { label, percentage, nextResetTime: NOW + 52 * MIN },
        NOW,
      );
      expect(glyphsOf(row)).toHaveLength(7);
      expect(row.length).toBeLessThanOrEqual(25);
      expect(row).toMatch(ROW_SHAPE);
    }
    expect(quotaRowText({ label: "5h", percentage: 100, nextResetTime: NOW + 52 * MIN }, NOW)).toBe(
      "5h   100% ▪▪▪▪▪▪▪ ↻ 52m",
    );
    expect(quotaRowText({ label: "week", percentage: 100, nextResetTime: NOW + 52 * MIN }, NOW)).toBe(
      "week 100% ▪▪▪▪▪▪▪ ↻ 52m",
    );
  });

  it("omits the ↻ suffix entirely when nextResetTime is undefined", () => {
    const row = quotaRowText({ label: "week", percentage: 42 }, NOW);
    expect(row).toBe("week  42% ▪▪▪▫▫▫▫");
    expect(row.includes("↻")).toBe(false);
    expect(row.endsWith("▫")).toBe(true);
    expect(row).toMatch(ROW_SHAPE);
  });

  it("never renders the word 'resets' in any row", () => {
    for (const percentage of [0, 6, 50, 85, 99, 100]) {
      const withReset = quotaRowText(
        { label: "5h", percentage, nextResetTime: NOW + 133 * MIN },
        NOW,
      );
      const withoutReset = quotaRowText({ label: "5h", percentage }, NOW);
      expect(withReset).not.toContain("resets");
      expect(withoutReset).not.toContain("resets");
    }
  });

  it("keeps src/ and glm-quota.tsx free of the word 'resets'", async () => {
    for (const path of ["src/quota.ts", "glm-quota.tsx"]) {
      const source = await Bun.file(new URL(`../${path}`, import.meta.url)).text();
      expect(source.includes("resets")).toBe(false);
    }
  });
});

describe("quotaRowSpans color tokens", () => {
  it("maps the title to theme.text with bold", () => {
    expect(titleSpans()).toEqual([{ text: "Z.ai quota", fg: "text", bold: true }]);
  });

  it("renders the label prefix in textMuted and the percent in text", () => {
    const spans = quotaRowSpans(windowWeek, NOW);
    expect(spans[0]).toEqual({ text: "week ", fg: "textMuted" });
    expect(spans[1]).toEqual({ text: " 85%", fg: "text" });
    expect(spans[2]).toEqual({ text: " ", fg: "text" });
  });

  it("maps filled ▪ spans to primary and empty ▫ spans to textMuted", () => {
    const spans = quotaRowSpans(windowWeek, NOW);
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
    const spans = quotaRowSpans(window5h, NOW);
    expect(spans).toHaveLength(11);
    expect(spans[10]).toEqual({ text: " ↻ 52m", fg: "textMuted" });
  });

  it("omits the suffix span when nextResetTime is undefined", () => {
    const spans = quotaRowSpans({ label: "5h", percentage: 6 }, NOW);
    expect(spans).toHaveLength(10);
    expect(spans.some((s) => s.text.includes("↻"))).toBe(false);
  });
});
