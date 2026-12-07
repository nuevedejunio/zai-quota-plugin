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

Add it to `plugins` in `~/.config/opencode/cli.json`:

```json
{
  "plugins": [
    "zai-quota-plugin@2.0.0"
  ]
}
```

## Compatibility

This version targets OpenCode v2 only. v1 plugin builds do not run in
OpenCode v2 and vice versa (per the official
[migrate-v1 docs](https://opencode.ai/docs/build/plugins/migrate-v1/)), so
users on OpenCode 1.x must stay on plugin 1.x.

## Configuration

Key resolution: plugin `options.apiKey`, else env `ZAI_API_KEY`, else
`ZHIPU_API_KEY` — the same var OpenCode's Zhipu provider uses, so it usually
works with zero config.

| Option | Default | Description |
| --- | --- | --- |
| `apiKey` | `ZAI_API_KEY`, then `ZHIPU_API_KEY` env | Bearer token for the quota API |
| `baseUrl` | `https://api.z.ai` | Upstream base URL |
| `refreshMinutes` | `5` | Poll interval, clamped to a minimum of `1` |

Pass options in the object form:

```json
{
  "plugins": [
    {
      "package": "zai-quota-plugin",
      "options": {
        "refreshMinutes": 10
      }
    }
  ]
}
```

## Development

```bash
bun install
bun test
bunx tsc --noEmit
```

## Publishing

```bash
npm version patch
npm login
npm publish
```

## License

[MIT](LICENSE)
