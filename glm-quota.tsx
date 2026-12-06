/** @jsxImportSource @opentui/solid */
import type { TuiPlugin, TuiPluginModule, TuiThemeCurrent } from "@opencode-ai/plugin/tui"
import { createSignal } from "solid-js"
import {
  asRgbaLike,
  buildCompactBarCells,
  fetchQuota,
  formatCountdown,
  parseQuota,
  resolveKey,
} from "./src/quota"
import type { ParsedQuota, QuotaWindow, RgbaLike } from "./src/quota"

interface PluginOptions {
  apiKey?: string
  baseUrl?: string
  refreshMinutes?: number
}

export type QuotaSpanToken = "text" | "textMuted" | "primary"

export interface QuotaSpan {
  text: string
  fg: QuotaSpanToken
  bold?: boolean
}

export function titleSpans(): QuotaSpan[] {
  return [{ text: "Z.ai quota", fg: "text", bold: true }]
}

export function quotaRowSpans(
  label: "5h" | "week",
  window: QuotaWindow,
  now: number = Date.now(),
): QuotaSpan[] {
  const spans: QuotaSpan[] = [
    { text: label === "5h" ? "5h   " : "week ", fg: "textMuted" },
    { text: `${window.percentage}%`.padStart(4), fg: "text" },
    { text: " ", fg: "text" },
  ]
  for (const cell of buildCompactBarCells(window.percentage)) {
    spans.push({ text: cell.char, fg: cell.filled ? "primary" : "textMuted" })
  }
  if (window.nextResetTime !== undefined) {
    spans.push({ text: ` ↻ ${formatCountdown(window.nextResetTime, now)}`, fg: "textMuted" })
  }
  return spans
}

export function quotaRowText(label: "5h" | "week", window: QuotaWindow, now: number = Date.now()): string {
  return quotaRowSpans(label, window, now)
    .map((span) => span.text)
    .join("")
}

function quotaBarLine(
  label: "5h" | "week",
  window: QuotaWindow,
  theme: TuiThemeCurrent | undefined,
) {
  const colors: Record<QuotaSpanToken, RgbaLike | undefined> = {
    text: asRgbaLike(theme?.text),
    textMuted: asRgbaLike(theme?.textMuted),
    primary: asRgbaLike(theme?.primary),
  }
  return (
    <text>
      {quotaRowSpans(label, window).map((span) => {
        // text nodes apply colors only via style.fg/style.bg; direct fg/bg props are dropped
        const spanStyle = { fg: colors[span.fg] } as never
        return <span style={spanStyle}>{span.text}</span>
      })}
    </text>
  )
}

const tui: TuiPlugin = async (api, options) => {
  const settings = (options ?? {}) as PluginOptions
  const apiKey = resolveKey(settings, process.env)
  if (!apiKey) return

  const baseUrl = settings.baseUrl ?? "https://api.z.ai"
  const refreshMinutes = Math.max(
    1,
    Number.isFinite(settings.refreshMinutes) ? settings.refreshMinutes! : 5,
  )

  const [quota, setQuota] = createSignal<ParsedQuota | undefined>(undefined)
  const [error, setError] = createSignal<string | undefined>(undefined)

  const refresh = async () => {
    try {
      setQuota(parseQuota(await fetchQuota(baseUrl, apiKey)))
      setError(undefined)
    } catch {
      if (quota() === undefined) setError("offline")
    }
  }

  void refresh()
  const timer = setInterval(() => void refresh(), refreshMinutes * 60_000)
  api.lifecycle.onDispose(() => clearInterval(timer))

  api.slots.register({
    order: 60,
    slots: {
      sidebar_content: (ctx) => {
        const state = quota()
        const theme = ctx.theme.current
        const muted = theme.textMuted
        return (
          <box flexDirection="column">
            <text fg={theme.text}>
              <b>Z.ai quota</b>
            </text>
            {state?.["5h"] && quotaBarLine("5h", state["5h"], theme)}
            {state?.["week"] && quotaBarLine("week", state["week"], theme)}
            {!state && error() && <text fg={muted}>{error()}</text>}
          </box>
        )
      },
    },
  })
}

export default {
  id: "glm-quota",
  tui,
} satisfies TuiPluginModule
