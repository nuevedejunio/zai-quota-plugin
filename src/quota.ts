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
  const url = `${baseUrl.replace(/\/+$/, "")}/api/monitor/usage/quota/limit`;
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
