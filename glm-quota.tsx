/** @jsxImportSource @opentui/solid */
import type { TuiPlugin, TuiPluginModule, TuiThemeCurrent } from "@opencode-ai/plugin/tui"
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

export function planSpans(level: string): QuotaSpan[] {
  return [{ text: `Plan: ${level}`, fg: "textMuted" }]
}

export function quotaRowSpans(
  label: "5h" | "week" | "tools",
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

function spanLine(spans: QuotaSpan[], theme: TuiThemeCurrent | undefined) {
  const colors: Record<QuotaSpanToken, RGBA | undefined> = {
    text: theme?.text,
    textMuted: theme?.textMuted,
    primary: theme?.primary,
  }
  return (
    <text>
      {spans.map((span) => {
        // text nodes apply colors only via style.fg/style.bg; direct fg/bg props are dropped
        const spanStyle = { fg: colors[span.fg] } as never
        return <span style={spanStyle}>{span.text}</span>
      })}
    </text>
  )
}

function quotaBarLine(
  label: "5h" | "week" | "tools",
  window: QuotaWindow,
  theme: TuiThemeCurrent | undefined,
) {
  return spanLine(quotaRowSpans(label, window), theme)
}

function planLine(level: string, theme: TuiThemeCurrent | undefined) {
  return spanLine(planSpans(level), theme)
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
            {state?.level && planLine(state.level, theme)}
            {state?.["5h"] && quotaBarLine("5h", state["5h"], theme)}
            {state?.["week"] && quotaBarLine("week", state["week"], theme)}
            {state?.tools && quotaBarLine("tools", state.tools, theme)}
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
