export interface QuotaWindow {
  label: "5h" | "week";
  percentage: number;
  nextResetTime?: number;
}

export interface ParsedQuota {
  fiveHour?: QuotaWindow;
  weekly?: QuotaWindow;
}

const UNIT_TO_LABEL: Record<number, "5h" | "week"> = {
  3: "5h",
  6: "week",
};

export async function fetchQuota(baseUrl: string, apiKey: string): Promise<unknown> {
  const url = `${baseUrl.replace(/\/?$/, "")}/api/monitor/usage/quota/limit`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${apiKey}` } });
  if (!res.ok) {
    throw new Error(`quota fetch failed: HTTP ${res.status}`);
  }
  const body = await res.text();
  try {
    return JSON.parse(body) as unknown;
  } catch {
    throw new Error("quota fetch failed: invalid JSON");
  }
}

export function parseQuota(payload: unknown): ParsedQuota {
  const limits =
    typeof payload === "object" && payload !== null
      ? (payload as { data?: { limits?: unknown } }).data?.limits
      : undefined;
  if (!Array.isArray(limits)) return {};

  const out: ParsedQuota = {};
  for (const item of limits) {
    if (typeof item !== "object" || item === null) continue;
    const record = item as Record<string, unknown>;
    if (record.type !== "TOKENS_LIMIT") continue;
    const label = typeof record.unit === "number" ? UNIT_TO_LABEL[record.unit] : undefined;
    if (!label) continue;
    if (typeof record.percentage !== "number" || !Number.isFinite(record.percentage)) continue;
    const window: QuotaWindow = { label, percentage: record.percentage };
    if (typeof record.nextResetTime === "number" && Number.isFinite(record.nextResetTime)) {
      window.nextResetTime = record.nextResetTime;
    }
    if (label === "5h") out.fiveHour = window;
    else out.weekly = window;
  }
  return out;
}

export function formatCountdown(msUntilReset: number, now: number = Date.now()): string {
  if (!Number.isFinite(msUntilReset) || !Number.isFinite(now)) return "";
  const totalMinutes = Math.floor((msUntilReset - now) / 60_000);
  if (totalMinutes <= 0) return "0m";
  const minutes = totalMinutes % 60;
  const totalHours = Math.floor(totalMinutes / 60);
  if (totalHours > 48) return `${Math.floor(totalHours / 24)}d ${totalHours % 24}h`;
  if (totalHours < 1) return `${minutes}m`;
  return `${totalHours}h ${minutes}m`;
}

const KEY_ENV_VARS = ["ZAI_API_KEY", "ZHIPU_API_KEY"] as const;

export function resolveKey(
  options?: { apiKey?: string },
  env?: Record<string, string | undefined>,
): string | undefined {
  const candidates = [options?.apiKey, ...KEY_ENV_VARS.map((name) => env?.[name])];
  for (const candidate of candidates) {
    const trimmed = candidate?.trim();
    if (trimmed) return trimmed;
  }
  return undefined;
}

export type BarCellKind = "label" | "filled" | "empty";

export interface BarCell {
  char: string;
  kind: BarCellKind;
  bgKind?: "filled" | "empty";
}

export interface RgbaLike {
  toInts(): [number, number, number, number];
}

export interface BarThemeColors {
  primary?: unknown;
  text?: unknown;
  textMuted?: unknown;
  backgroundPanel?: unknown;
}

export const BAR_WIDTH = 10;
export const FILL_RATIO = 0.6;
export const EMPTY_RATIO = 0.25;

const FALLBACK_HEX = "#666666";
const BLACK_PANEL: RgbaLike = { toInts: () => [0, 0, 0, 255] };

export function buildBarCells(percent: number): BarCell[] {
  const label = `${percent}%`;
  const filled = Math.min(BAR_WIDTH, Math.max(0, Math.floor(percent / 10)));
  const cells: BarCell[] = [];
  for (let i = 0; i < BAR_WIDTH; i++) {
    const bgKind: "filled" | "empty" = i < filled ? "filled" : "empty";
    const labelChar = label[i];
    if (labelChar !== undefined) {
      cells.push({ char: labelChar, kind: "label", bgKind });
    } else {
      cells.push({ char: "█", kind: bgKind });
    }
  }
  return cells;
}

export function blendRatio(cell: BarCell): number {
  const bgKind = cell.bgKind ?? cell.kind;
  return bgKind === "filled" ? FILL_RATIO : EMPTY_RATIO;
}

export function asRgbaLike(value: unknown): RgbaLike | undefined {
  if (typeof (value as RgbaLike | null)?.toInts === "function") return (value as RgbaLike);
  if (typeof value !== "object" || value === null) return undefined;
  const { r, g, b } = value as { r?: unknown; g?: unknown; b?: unknown };
  if (typeof r !== "number" || typeof g !== "number" || typeof b !== "number") return undefined;
  return { toInts: () => [r, g, b, 255] };
}

export function resolveBarColors(theme: BarThemeColors | undefined): {
  primary: RgbaLike | undefined;
  panel: RgbaLike;
} {
  const primary =
    asRgbaLike(theme?.primary) ?? asRgbaLike(theme?.text) ?? asRgbaLike(theme?.textMuted);
  const panel = asRgbaLike(theme?.backgroundPanel) ?? BLACK_PANEL;
  return { primary, panel };
}

function rgbChannels(color: RgbaLike | undefined): [number, number, number] | undefined {
  if (!color || typeof color.toInts !== "function") return undefined;
  const [r, g, b] = color.toInts();
  return [r, g, b];
}

export function blendShade(
  primaryRgb: RgbaLike | undefined,
  panelRgb: RgbaLike | undefined,
  ratio: number,
): string {
  const base = rgbChannels(primaryRgb);
  if (!base) return FALLBACK_HEX;
  const panel = rgbChannels(panelRgb) ?? [0, 0, 0];
  const clampedRatio = Math.min(1, Math.max(0, ratio));
  const byte = (value: number) =>
    Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, "0");
  const mix = (channel: number, panelChannel: number) =>
    byte(clampedRatio * channel + (1 - clampedRatio) * panelChannel);
  return `#${mix(base[0]!, panel[0]!)}${mix(base[1]!, panel[1]!)}${mix(base[2]!, panel[2]!)}`;
}
