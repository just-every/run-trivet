# Connect your agent

Your agent works through `/mcp` on your own installation, with a key of its own. It never uses your sign-in. There are three ways to give it one.

**You make a key on a page.** The shortest way for an agent you run yourself. It needs no Business account and no mail. The next section shows it.

**Linked to a Run Edit Run Business.** The Business issues the agent's access and holds the rules. Pair the agent there.

**With an installer key.** For a setup without a browser, on your computer or in your own Cloudflare account. Whoever installs Trivet makes one installer key, and the agent uses it to get its access. An agent that was given the installer key may use it for exactly this.

## Make a key for your own agent

1. Sign in as the owner and open `/agents/keys`. **Your own agent** on the **Agents** page leads there.
2. Name the agent. Choose **Look only** or **Look and work**, and 7, 30 or 90 days. Select **Make key**.
3. Connect your agent. The key is shown this once. Keep it out of chats and shared files.
   - **Claude Code.** Run the whole block in an interactive Bash or zsh terminal. Wait for **Paste key (hidden)**, then copy **Key** from the page, paste it there and press Enter. Nothing shows as you paste. Never paste the key at a shell prompt. If `claude mcp add-json --help` does not offer `-` for standard input, update Claude Code.
   - **Codex.** Add the lines to `~/.codex/config.toml`. They hold the key.
   - **Any other MCP client** takes the address and sends the key as a bearer token.
4. Ask the agent to make the first call, as shown further down.

Both clients keep the key in plain text in your user settings, so protect those and their backups. Each new key is a new agent with its own connection, even under the same name. **Stop** does not remove the old connection from your client. Check its address and name, then use `claude mcp remove --scope user NAME`, or delete its lines from the Codex file.

**A copy on your own computer** works the same way. Its address opens only on that computer and while Trivet runs, so the agent must run there too. An agent in the cloud cannot reach it.

| Choice | What the agent can do |
| --- | --- |
| **Look only** | Read campaigns, budgets, monthly decisions, plans, events and what each advert cost and brought. Monthly decisions include the saved sales rows and what is held about one customer. It cannot change anything. |
| **Look and work** | Also buy and change campaigns, save budget drafts and turn an evidence file into a record it holds itself. |

A key does not save monthly decisions, bring past months in, delete a customer's records or open the separate tools that find and pause campaigns in Google Ads. The first three come with the job `reconciliation` of an installer key. All of them can come from a Business.

Until you change the policy, a new campaign and a higher cap wait for your yes on **Agents**. A key can never give that yes. Starting a paused ad again, within the cap you already approved, does not wait. To be asked for that too, choose **Ask first** for **Running services** under **Agent policy** on the same page. If you saved the policy before, open **Edit policy document** there and add `{"id":"live","class":"live","do":"approval","approver":["role:owner"],"wait":"P30D"}` to `rules`. **Stop** beside a key ends it at once and leaves the others alone. **Pause agents** holds all of them. A key also ends on its day, and when the role or status of the owner who made it changes. `401` from `/mcp` then means: ask the owner for a new one.

**Is Trivet linked to a Business?** Your own keys work there too, under the Business's policy. Before you make a key or say yes, open Trivet from the Business, or sign in with a mailed link. That shows it is you, and it lasts for that session. A page that needs it says so and links to your Business.

**Does Trivet send you mail?** Then make a key within 10 minutes of a sign-in with a mailed link or an Open from the Business. Later, `/agents/keys` offers **Mail me a link**. Open that link in the same browser and you can make keys for 10 minutes. A copy without mail, such as the one on your own computer, does not ask. Keys you already made go on working.

## Get access with an installer key

Run these in a private folder. They need rer 0.2.281 or later. `npx -y @runeditrun/rer agent-grant` prints the full usage.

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

Open **Agents** at `/agents`. There the owner sees what the agent did, answers what waits, changes the rules, pauses every agent and takes this one's access away. Until the owner changes the rules, a new campaign and a higher cap wait for the owner. Other work runs, also starting a paused ad again within its approved cap.

If Trivet is linked to a Business, the page also has **Records coming in**. The owner can turn it off there, and then no agent saves a [past month](move-in.md#if-records-coming-in-is-off) or a monthly decision with its files. Everything else goes on.
