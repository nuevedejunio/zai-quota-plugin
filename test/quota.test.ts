import { describe, expect, it } from "bun:test";
import {
  blendRatio,
  blendShade,
  buildBarCells,
  EMPTY_RATIO,
  fetchQuota,
  FILL_RATIO,
  formatCountdown,
  parseQuota,
  resolveBarColors,
  resolveKey,
} from "../src/quota";
import type { BarCell, RgbaLike } from "../src/quota";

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

const rgbaLike = (r: number, g: number, b: number, a = 255): RgbaLike => ({
  toInts: () => [r, g, b, a],
});

const filledRegion = (cells: ReturnType<typeof buildBarCells>): number =>
  cells.filter((c) => c.kind === "filled" || c.kind === "filledLabel").length;

describe("buildBarCells", () => {
  it("31% → exactly 10 cells: 3 filled, 7 empty, label '31%' in cols 0–2", () => {
    const cells = buildBarCells(31);
    expect(cells).toHaveLength(10);
    expect(filledRegion(cells)).toBe(3);
    expect(cells.filter((c) => c.kind === "empty")).toHaveLength(7);
    expect(cells.slice(0, 3).map((c) => c.char).join("")).toBe("31%");
    expect(cells.slice(0, 3).every((c) => c.kind === "filledLabel")).toBe(true);
    expect(cells.slice(3).every((c) => c.char === "█")).toBe(true);
  });

  it("31% → label cells are filledLabel, block cells are empty", () => {
    const cells = buildBarCells(31);
    expect(cells.slice(0, 3).every((c) => c.kind === "filledLabel")).toBe(true);
    expect(cells.slice(3).every((c) => c.kind === "empty")).toBe(true);
  });

  it("0% → 0 filled, label '0%' on empty-shade cells", () => {
    const cells = buildBarCells(0);
    expect(cells).toHaveLength(10);
    expect(filledRegion(cells)).toBe(0);
    expect(cells.slice(0, 2).map((c) => c.char).join("")).toBe("0%");
    expect(cells.slice(0, 2).every((c) => c.kind === "emptyLabel")).toBe(true);
  });

  it("100% → 10 filled, label '100%' spans 4 cells", () => {
    const cells = buildBarCells(100);
    expect(cells).toHaveLength(10);
    expect(filledRegion(cells)).toBe(10);
    expect(cells.slice(0, 4).map((c) => c.char).join("")).toBe("100%");
    expect(cells.slice(0, 4).every((c) => c.kind === "filledLabel")).toBe(true);
  });

  it("5% → 0 filled, label cells take empty shade (label wider than fill)", () => {
    const cells = buildBarCells(5);
    expect(filledRegion(cells)).toBe(0);
    expect(cells.slice(0, 2).map((c) => c.char).join("")).toBe("5%");
    expect(cells.slice(0, 2).every((c) => c.kind === "emptyLabel")).toBe(true);
    expect(blendRatio(cells[0]!)).toBe(EMPTY_RATIO);
  });

  it("bucket boundaries: 30 → 3, 39.9 → 3, 40 → 4", () => {
    expect(filledRegion(buildBarCells(30))).toBe(3);
    expect(filledRegion(buildBarCells(39.9))).toBe(3);
    expect(filledRegion(buildBarCells(40))).toBe(4);
    expect(buildBarCells(39.9).map((c) => c.char).join("")).toBe("39.9%█████");
  });

  it("clamps out-of-range percents without crashing", () => {
    expect(filledRegion(buildBarCells(-5))).toBe(0);
    expect(filledRegion(buildBarCells(150))).toBe(10);
    expect(buildBarCells(Number.NaN).every((c) => c.kind === "empty" || c.kind === "emptyLabel")).toBe(
      true,
    );
    expect(buildBarCells(Number.NaN)).toHaveLength(10);
  });
});

describe("blendRatio", () => {
  it("orders filled > empty (0.6 / 0.25)", () => {
    expect(blendRatio({ char: "█", kind: "filled" })).toBe(FILL_RATIO);
    expect(blendRatio({ char: "█", kind: "empty" })).toBe(EMPTY_RATIO);
    expect(blendRatio({ char: "3", kind: "filledLabel" })).toBe(FILL_RATIO);
    expect(blendRatio({ char: "5", kind: "emptyLabel" })).toBe(EMPTY_RATIO);
    expect(FILL_RATIO).toBe(0.6);
    expect(EMPTY_RATIO).toBe(0.25);
    expect(FILL_RATIO).toBeGreaterThan(EMPTY_RATIO);
  });

  it("label ratio follows the replaced block kind", () => {
    const full = buildBarCells(31);
    expect(blendRatio(full[0]!)).toBe(FILL_RATIO);
    expect(blendRatio(full[2]!)).toBe(FILL_RATIO);
    expect(blendRatio(full[3]!)).toBe(EMPTY_RATIO);
    const thin = buildBarCells(5);
    expect(blendRatio(thin[0]!)).toBe(EMPTY_RATIO);
    expect(blendRatio(thin[1]!)).toBe(EMPTY_RATIO);
  });
});

describe("resolveBarColors", () => {
  const theme = {
    primary: rgbaLike(10, 20, 30),
    text: rgbaLike(200, 200, 200),
    textMuted: rgbaLike(100, 100, 100),
    backgroundPanel: rgbaLike(20, 20, 20),
  };

  it("uses primary and backgroundPanel when present", () => {
    const colors = resolveBarColors(theme);
    expect(colors.primary?.toInts()).toEqual([10, 20, 30, 255]);
    expect(colors.panel.toInts()).toEqual([20, 20, 20, 255]);
  });

  it("supports plain {r,g,b} theme objects", () => {
    const colors = resolveBarColors({ primary: { r: 1, g: 2, b: 3 } });
    expect(colors.primary?.toInts()).toEqual([1, 2, 3, 255]);
  });

  it("falls back primary→text→textMuted when primary is missing", () => {
    const viaText = resolveBarColors({ text: theme.text, textMuted: theme.textMuted });
    expect(viaText.primary?.toInts()).toEqual([200, 200, 200, 255]);
    const viaTextMuted = resolveBarColors({ textMuted: theme.textMuted });
    expect(viaTextMuted.primary?.toInts()).toEqual([100, 100, 100, 255]);
  });

  it("falls back to a black panel when backgroundPanel is missing", () => {
    const colors = resolveBarColors({ primary: theme.primary });
    expect(colors.panel.toInts()).toEqual([0, 0, 0, 255]);
  });

  it("returns undefined primary and black panel for garbage theme values", () => {
    const colors = resolveBarColors({ primary: "#ff0000", text: 42, textMuted: null });
    expect(colors.primary).toBeUndefined();
    expect(colors.panel.toInts()).toEqual([0, 0, 0, 255]);
    const nothing = resolveBarColors(undefined);
    expect(nothing.primary).toBeUndefined();
    expect(nothing.panel.toInts()).toEqual([0, 0, 0, 255]);
  });
});

const PANEL = rgbaLike(20, 20, 20);
const PRIMARY = rgbaLike(236, 91, 43);

const channels = (hex: string): [number, number, number] => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
];

const cellHex = (cell: BarCell, colors = resolveBarColors({ primary: PRIMARY, backgroundPanel: PANEL })) =>
  blendShade(colors.primary, colors.panel, blendRatio(cell));

describe("blendShade", () => {
  it("emits opaque #RRGGBB with per-channel round(ratio·base + (1−ratio)·panel)", () => {
    expect(blendShade(rgbaLike(255, 0, 0), rgbaLike(0, 0, 0), 0.6)).toBe("#990000");
    expect(blendShade(rgbaLike(0, 17, 255), rgbaLike(0, 0, 0), 0.25)).toBe("#000440");
  });

  it("rounds half-up and clamps the ratio", () => {
    expect(blendShade(rgbaLike(255, 255, 255), rgbaLike(0, 0, 0), 0.5)).toBe("#808080");
    expect(blendShade(rgbaLike(255, 255, 255), rgbaLike(0, 0, 0), 2)).toBe("#ffffff");
    expect(blendShade(rgbaLike(255, 255, 255), rgbaLike(0, 0, 0), -1)).toBe("#000000");
  });

  it("blends the spec example over the panel, never emitting alpha bytes", () => {
    const filled = blendShade(PRIMARY, PANEL, FILL_RATIO);
    const empty = blendShade(PRIMARY, PANEL, EMPTY_RATIO);
    expect(channels(filled)).toEqual([150, 63, 34]);
    expect(channels(empty)).toEqual([74, 38, 26]);
    for (const hex of [filled, empty, blendShade(PRIMARY, undefined, 1)]) {
      expect(hex).toMatch(/^#[0-9a-f]{6}$/);
      expect(hex).toHaveLength(7);
    }
  });

  it("keeps saturation ordering primary > filled blend > empty blend per channel", () => {
    const filled = channels(blendShade(PRIMARY, PANEL, FILL_RATIO));
    const empty = channels(blendShade(PRIMARY, PANEL, EMPTY_RATIO));
    const primary = channels(blendShade(PRIMARY, PANEL, 1));
    primary.forEach((channel, i) => {
      expect(channel).toBeGreaterThan(filled[i]!);
      expect(filled[i]!).toBeGreaterThan(empty[i]!);
    });
  });

  it("label-cell hex === replaced-block hex (47% filled case, label fg pure primary)", () => {
    const colors = resolveBarColors({ primary: PRIMARY, backgroundPanel: PANEL });
    const cells = buildBarCells(47);
    const filledHex = cellHex(cells[3]!, colors);
    expect(cells.slice(0, 4).every((c) => cellHex(c, colors) === filledHex)).toBe(true);
    expect(blendShade(colors.primary, undefined, 1)).toBe("#ec5b2b");
    expect(blendShade(colors.primary, undefined, 1)).not.toBe(filledHex);
  });

  it("label-cell hex === empty hex when label spans the empty region (5%, 1%)", () => {
    for (const percent of [5, 1]) {
      const cells = buildBarCells(percent);
      const emptyHex = cellHex(cells[2]!);
      expect(cells.slice(0, 2).every((c) => cellHex(c) === emptyHex)).toBe(true);
    }
  });

  it("returns the fallback hex when primary is missing or malformed", () => {
    expect(blendShade(undefined, PANEL, 0.6)).toBe("#666666");
    expect(blendShade({} as RgbaLike, undefined, 0.25)).toBe("#666666");
  });

  it("falls back to a black panel base when the panel is missing", () => {
    expect(blendShade(PRIMARY, undefined, FILL_RATIO)).toBe("#8e371a");
    expect(blendShade(PRIMARY, undefined, EMPTY_RATIO)).toBe("#3b170b");
  });
});
