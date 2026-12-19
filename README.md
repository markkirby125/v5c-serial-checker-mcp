# V5C Serial Checker MCP server: V5C logbook, VIN and UK plate checks for AI assistants

[![mcptry](https://mcptry.com/badge/uk.co.v5cserialchecker/logbook-checks)](https://mcptry.com/servers/uk.co.v5cserialchecker/logbook-checks)

A free, remote [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) server that lets Claude, Cursor, VS Code and other AI assistants check UK used car paperwork. It runs the same offline checks as the free [V5C Serial Checker](https://v5cserialchecker.co.uk/): a V5C logbook serial against the stolen blank ranges published on GOV.UK, a VIN's ISO 3779 format, US 49 CFR Part 565 check digit and manufacturer code, and a UK number plate's format, age and DVLA region.

- **Endpoint:** `https://v5cserialchecker.co.uk/mcp` (Streamable HTTP, stateless)
- **Cost:** free, no API key, no sign-up (fair-use rate limit)
- **Privacy:** inputs are processed in memory and not stored or logged
- **Registry name:** `uk.co.v5cserialchecker/logbook-checks`
- **Licence:** MIT

## Quick start

No install needed: point your MCP client at the hosted endpoint.

**Claude Code**

```bash
claude mcp add --transport http v5c-serial-checker https://v5cserialchecker.co.uk/mcp
```

**Claude (web, desktop and mobile apps):** add a custom connector with the URL `https://v5cserialchecker.co.uk/mcp`.

**Cursor** (`~/.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "v5c-serial-checker": {
      "url": "https://v5cserialchecker.co.uk/mcp"
    }
  }
}
```

**VS Code** (`.vscode/mcp.json`)

```json
{
  "servers": {
    "v5c-serial-checker": {
      "type": "http",
      "url": "https://v5cserialchecker.co.uk/mcp"
    }
  }
}
```

Any other MCP client that supports the Streamable HTTP transport can use the same URL. Step-by-step instructions are on the [V5C Serial Checker MCP server setup guide](https://v5cserialchecker.co.uk/mcp-server/).

## Tools

| Tool | What it does | Inputs |
| --- | --- | --- |
| `check_v5c_serial` | Checks a V5C serial (two letters and seven digits, printed at the top of the logbook) against the stolen blank ranges BG8229501 to BG9999030 and BI2305501 to BI2800000. | `serial` |
| `decode_vin` | Validates a 17-character VIN: length and the letters I, O and Q (ISO 3779), the position-9 check digit (US 49 CFR Part 565), the manufacturer from 71 common WMI codes and the maker's ISO 3780 region. | `vin` |
| `decode_uk_plate` | Decodes current-style GB plates (for example AB18 CDE: DVLA region, six-month registration window, BS AU 145d/145e standard, future-plate alert, and comparison against `claimedYear`) as well as prefix (1983 to 2001), suffix (1963 to 1983), Q, Northern Ireland and dateless/private formats. | `plate`, `claimedYear` (optional) |

All tools are read-only and idempotent, make no network calls and return both text and `structuredContent`.

## Example prompts

- The seller's V5C serial is BG8229600. Is that logbook from a stolen batch?
- Check this VIN from the advert: 1HGCM82633A004352
- The advert says 2015 but the plate is AB68 CDE. Does that add up?

## Example

Request:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "check_v5c_serial",
    "arguments": {
      "serial": "BG8229600"
    }
  }
}
```

Shortened result:

```json
{
  "input": "BG8229600",
  "validSyntax": true,
  "inStolenBatch": true,
  "matchedRange": "BG8229501 to BG9999030",
  "verdict": "STOLEN_BLANK_BATCH_MATCH"
}
```

Try it with curl:

```bash
curl -s https://v5cserialchecker.co.uk/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc": "2.0", "id": 1, "method": "tools/list"}'
```

## Limits

A serial outside the stolen ranges does not prove a V5C is genuine. See the V5C at the registered keeper's address and match the VIN on the car with the logbook.

## Run your own copy

The server is a single Cloudflare Worker with no dependencies.

```bash
git clone https://github.com/markkirby125/v5c-serial-checker-mcp.git
cd v5c-serial-checker-mcp
npm test            # runs the tests in Node 18+
npx wrangler dev    # local server at http://localhost:8787/mcp
npx wrangler deploy # deploy to your own Cloudflare account
```

## How it works

- `src/mcp-server.js`: a small, dependency-free MCP server for the Streamable HTTP transport (initialize, ping, tools/list, tools/call; protocol versions 2024-11-05 to 2025-11-25).
- `src/tools.js`: tool definitions and input schemas.
- `src/verify-core.js`: the checks themselves, shared with [V5C Serial Checker](https://v5cserialchecker.co.uk/).
- `server.json`: the listing for the official [MCP Registry](https://registry.modelcontextprotocol.io/).

## About

Built and run by Paul Kirby, a UK sole trader in Ascot, Berkshire, as part of [V5C Serial Checker UK](https://v5cserialchecker.co.uk/). See also the guide to [fake V5C logbook checklist](https://v5cserialchecker.co.uk/fake-v5c-checklist/). Corrections and issues are welcome on GitHub.

This project is independent and is not affiliated with DVLA, GOV.UK, the ABI or any AI tool vendor. Results are guidance, not legal, financial or insurance advice.
