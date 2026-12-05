/** @jsxImportSource @opentui/solid */
import type { TuiPlugin, TuiPluginModule, TuiThemeCurrent } from "@opencode-ai/plugin/tui"
import { createSignal } from "solid-js"
import {
  asRgbaLike,
  blendRatio,
  blendShade,
  buildBarCells,
  fetchQuota,
  formatCountdown,
  parseQuota,
  resolveBarColors,
  resolveKey,
} from "./src/quota"
import type { ParsedQuota, QuotaWindow } from "./src/quota"

interface PluginOptions {
  apiKey?: string
  baseUrl?: string
  refreshMinutes?: number
}

function quotaBarLine(window: QuotaWindow, theme: TuiThemeCurrent | undefined) {
  const colors = resolveBarColors(theme)
  const text = asRgbaLike(theme?.text)
  const prefix = window.label === "5h" ? "5h   " : "week "
  const suffix =
    window.nextResetTime !== undefined
      ? ` · resets ${formatCountdown(window.nextResetTime)}`
      : ""
  return (
    <text fg={blendShade(text, undefined, 1)}>
      {prefix}
      {buildBarCells(window.percentage).map((cell) => {
        const bg = blendShade(colors.primary, colors.panel, blendRatio(cell))
        const fg =
          cell.kind === "filledLabel" || cell.kind === "emptyLabel"
            ? blendShade(colors.primary, undefined, 1)
            : bg
        // text nodes apply colors only via style.fg/style.bg; direct fg/bg props are dropped
        const spanStyle = { fg, bg } as never
        return <span style={spanStyle}>{cell.char}</span>
      })}
      {suffix}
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
            <text fg={muted}>Z.ai quota</text>
            {state?.fiveHour && quotaBarLine(state.fiveHour, theme)}
            {state?.weekly && quotaBarLine(state.weekly, theme)}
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
