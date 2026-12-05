# zai-quota-plugin

OpenCode TUI plugin that shows Z.ai Coding Plan quota in the session sidebar —
5-hour and weekly token limits with usage bars and reset countdown.

## Install

Add the repo to `plugin` in `~/.config/opencode/tui.json`:

```json
{
  "plugin": [
    "zai-quota-plugin@nuevedejunio/zai-quota-plugin"
  ]
}
```

Restart OpenCode. The plugin is cloned and installed automatically on first
start; after plugin updates, remove `~/.cache/opencode/packages` and restart
to reinstall.

## Configuration

Key resolution: plugin `options.apiKey`, else env `ZAI_API_KEY`, else
`ZHIPU_API_KEY` — the same var OpenCode's Zhipu provider uses, so it usually
works with zero config.

| Option | Default | Description |
| --- | --- | --- |
| `apiKey` | `ZAI_API_KEY`, then `ZHIPU_API_KEY` env | Bearer token for the quota API |
| `baseUrl` | `https://api.z.ai` | Upstream base URL |
| `refreshMinutes` | `5` | Poll interval, clamped to a minimum of `1` |

## Development

```bash
bun install
bun test
bunx tsc --noEmit
```
