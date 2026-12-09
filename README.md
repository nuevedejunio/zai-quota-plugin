# zai-quota-plugin

[![npm](https://img.shields.io/npm/v/zai-quota-plugin)](https://www.npmjs.com/package/zai-quota-plugin)
[![npm downloads](https://img.shields.io/npm/dm/zai-quota-plugin)](https://www.npmjs.com/package/zai-quota-plugin)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

OpenCode TUI plugin that shows Z.ai Coding Plan quota in the session sidebar —
5-hour and weekly token limits with usage bars and reset countdown.

Works with any [Z.ai](https://z.ai) / Zhipu AI coding plan (GLM models) and
reads the same API key environment variable that OpenCode's Zhipu provider
uses, so it usually works with zero configuration.

## Install

Add it to `plugin` in `~/.config/opencode/tui.json`:

```json
{
  "plugin": [
    "zai-quota-plugin@1.1.0"
  ]
}
```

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
npm install
npm test
npm run typecheck
```

## Publishing

```bash
npm version patch
npm login
npm publish
```

## License

[MIT](LICENSE)
