/** @jsxImportSource @opentui/solid */
import { Plugin } from "@opencode/plugin/tui"
import type { ResolvedTheme } from "@opencode/theme/tui"
import type { RGBA } from "@opentui/core"
import { createSignal } from "solid-js"
import {
  buildBarCells,
  fetchQuota,
  formatCountdown,
  parseQuota,
  resolveKey,
} from "./src/quota"
import type { ParsedQuota, QuotaWindow } from "./src/quota"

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
    { text: label.padEnd(5), fg: "textMuted" },
    { text: `${window.percentage}%`.padStart(4), fg: "text" },
    { text: " ", fg: "text" },
  ]
  for (const cell of buildBarCells(window.percentage)) {
    spans.push({ text: cell, fg: cell === "▪" ? "primary" : "textMuted" })
  }
  if (window.nextResetTime !== undefined) {
    spans.push({ text: ` ↻ ${formatCountdown(window.nextResetTime, now)}`, fg: "textMuted" })
  }
  return spans
}

function quotaBarLine(
  label: "5h" | "week",
  window: QuotaWindow,
  theme: ResolvedTheme | undefined,
) {
  const colors: Record<QuotaSpanToken, RGBA | undefined> = {
    text: theme?.text.base,
    textMuted: theme?.text.muted,
    primary: theme?.hue.interactive[200],
  }
  return (
    <text>
      {quotaRowSpans(label, window).map((span) => {
        // span style fg is the safe fallback; the direct fg prop is the documented alternative
        const spanStyle = { fg: colors[span.fg] } as never
        return <span style={spanStyle}>{span.text}</span>
      })}
    </text>
  )
}

export default Plugin.define({
  id: "glm-quota",
  setup(context) {
    const settings = (context.options ?? {}) as PluginOptions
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

    const theme = context.theme
    const muted = theme.text.muted
    const unregister = context.ui.slot({
      append: "sidebar.content",
      render: () => {
        const state = quota()
        return (
          <box flexDirection="column">
            <text fg={theme.text.base}>
              <b>Z.ai quota</b>
            </text>
            {state?.["5h"] && quotaBarLine("5h", state["5h"], theme)}
            {state?.["week"] && quotaBarLine("week", state["week"], theme)}
            {!state && error() && <text fg={muted}>{error()}</text>}
          </box>
        )
      },
    })

    return () => {
      clearInterval(timer)
      unregister()
    }
  },
})
