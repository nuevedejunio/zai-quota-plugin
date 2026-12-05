import { describe, expect, it } from "bun:test";
import { fetchQuota, formatCountdown, parseQuota, resolveKey } from "../src/quota";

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
