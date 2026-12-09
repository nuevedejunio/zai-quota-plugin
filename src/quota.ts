export interface QuotaWindow {
  percentage: number;
  nextResetTime?: number;
}

export type ParsedQuota = {
  "5h"?: QuotaWindow;
  week?: QuotaWindow;
  tools?: QuotaWindow;
  level?: string;
};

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
  const data =
    typeof payload === "object" && payload !== null
      ? (payload as { data?: { limits?: unknown; level?: unknown } }).data
      : undefined;
  if (typeof data !== "object" || data === null) return {};

  const out: ParsedQuota = {};
  if (typeof data.level === "string" && data.level.length > 0) {
    out.level = data.level;
  }

  const limits = data.limits;
  if (!Array.isArray(limits)) return out;

  for (const item of limits) {
    if (typeof item !== "object" || item === null) continue;
    const record = item as Record<string, unknown>;
    if (record.type === "TOKENS_LIMIT") {
      const label = typeof record.unit === "number" ? UNIT_TO_LABEL[record.unit] : undefined;
      if (!label) continue;
      const window = parseWindow(record);
      if (!window) continue;
      out[label] = window;
      continue;
    }
    if (record.type === "TIME_LIMIT" && out.tools === undefined) {
      const window = parseWindow(record);
      if (window) out.tools = window;
    }
  }
  return out;
}

function parseWindow(record: Record<string, unknown>): QuotaWindow | undefined {
  if (typeof record.percentage !== "number" || !Number.isFinite(record.percentage)) return undefined;
  const window: QuotaWindow = { percentage: record.percentage };
  if (typeof record.nextResetTime === "number" && Number.isFinite(record.nextResetTime)) {
    window.nextResetTime = record.nextResetTime;
  }
  return window;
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

export type BarCell = "▪" | "▫";

export function buildBarCells(percent: number): BarCell[] {
  const rounded = Math.round((percent / 100) * 7);
  const filled = Number.isFinite(rounded) ? Math.min(7, Math.max(0, rounded)) : 0;
  const cells: BarCell[] = [];
  for (let i = 0; i < 7; i++) {
    cells.push(i < filled ? "▪" : "▫");
  }
  return cells;
}
