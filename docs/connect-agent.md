# Connect your agent

Your agent works through `/mcp` on your own installation, with a key of its own. It never uses your sign-in. There are two ways to give it one.

**Linked to a Run Edit Run Business.** The Business issues the agent's access and holds the rules. Pair the agent there.

**On its own**, on your computer or in your own Cloudflare account. Whoever installs Trivet makes one installer key, and the agent uses it to get its access. No page has a pairing button for this. An agent that was given the installer key may use it for exactly this.

## Get access with an installer key

Run these in a private folder. They need rer 0.2.278 or later. `npx -y @runeditrun/rer agent-grant` prints the full usage.

1. Make the key once. The private half goes to the file and must stay there. The command prints the public half.

```sh
npx -y @runeditrun/rer agent-grant key --out installer-key.json
```

2. Give the installation the printed line as `RER_AGENT_INSTALLER_KEYS`, then start or deploy it again. On your computer it goes in `.dev.vars` in the checkout, as `RER_AGENT_INSTALLER_KEYS='<printed line>'`. In your Cloudflare account it goes in the private `--env-file` of `rer deploy`. Skip steps 1 and 2 if the installer already did them.
3. Get the agent's access. Use the address people open Trivet at.

```sh
npx -y @runeditrun/rer agent-grant issue --origin https://ads.example.com --key installer-key.json --job campaigns \
  --scope "campaigns:read campaigns:write budgets:read budgets:write planning:read decisions:read" \
  --agent-id ads-agent --agent-name "Ads agent" --out grant.json
```

`grant.json` holds the agent's `token`. It lasts 30 days. Run step 3 again with a new `--out` for the next 30, or set `--expires-in` in seconds, up to 90 days.

| Job | Scopes it may ask for |
| --- | --- |
| `campaigns` | `campaigns:read` `campaigns:write` `budgets:read` `budgets:write` `planning:read` `decisions:read` |
| `reconciliation` | `decisions:read` `decisions:write` `planning:read` `transfer:import` |

`401 unauthenticated` from `/mcp` means that the access is missing, wrong or over. Run step 3 again. `401 grant_unauthenticated` means the installation does not have this key's public half, `--origin` is not its own address, or the clock of this computer is more than a minute off. An empty `404` means that no `RER_AGENT_INSTALLER_KEYS` is set. `403 agent_revoked` means the owner took the access away: ask the owner.

## Make the first call

Send JSON-RPC with `POST` to `/mcp`, with the headers `authorization: Bearer <token>`, `content-type: application/json` and `accept: application/json, text/event-stream`.

```json
{"jsonrpc":"2.0","id":1,"method":"tools/list"}
```

```json
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"trivet.campaign.read","arguments":{}}}
```

The second answer says whether an ad network is connected and, if not, what the owner has to supply. Then follow [One small campaign from start to finish](first-campaign.md).

## What the owner keeps

Open **Agents** at `/agents`. There the owner sees what the agent did, answers what waits, changes the rules, pauses every agent and takes this one's access away. Until the owner changes the rules, anything that commits money waits for the owner and other work runs.
