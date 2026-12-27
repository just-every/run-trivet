# Creative and destination evidence

`runCreative(input: unknown): unknown` accepts parsed JSON. It returns `{ok:true, operation, ...}` for a valid job, including jobs with findings or open dependencies. A malformed job returns `{ok:false, error}` with the failing field. Integrate it behind the existing policy and Pause checks. Assemble observations from authorised tool reads scoped to the company and the exact ad, page, asset or placement. Tool names and record references identify the provenance supplied by the caller. The function performs no network requests, writes or notifications.

Use UTC timestamps with seconds and optional milliseconds. Record references should lead to the authorised tool's original read or capture. A binding ID identifies an immutable creative/page pair. Retain the returned binding under that ID and use a new ID for a later pair, even if only the page changed.

## Hand over text and page versions offline

Which page supported the ad’s exact words? From the checkout root with Node 22.20.0, run the first two blocks to save and replay four pairs. The third gives you later captures to check against the same ad. All records are fictional. The commands never open the address.

**Save the evidence.** Give each pair a fresh ID. Keep the original notes alongside the returned bindings. Here each saved capture has a unique page reference, so we can look up its note by that reference. Trivet retains neither between calls. Use null for an unknown page revision, status or resolved address and `destination: null` for a missing capture.

```sh
desk=$(mktemp -d "$HOME/trivet-desk.XXXXXX")
node --experimental-strip-types --input-type=module > "$desk/pairs.json" <<'NODE'
import { runCreative } from './src/trivet/creative.ts'
const url = 'https://bindery.invalid/album'
const at = clock => '2026-06-08T' + clock + ':00Z'
const target = { provider: 'offline', account: 'bindery', campaign: 'albums', ad: 'gift' }
const notes = {}
function pair(id, captured, page, note, filed = captured) {
  notes[id] = note
  const result = runCreative({ operation: 'creative.bind', binding: {
    id, at: at(filed), observed: { tool: 'copy-book', ref: 'ad-2', at: at('09:10') },
    creative: { target, revision: 'ad-2', variation: 'gift', goal: 'Sell albums', audience: 'Collectors',
      text: 'Two bookplates inside the cover', offer: 'keep proof', finalUrl: url,
      dimensions: null, tracking: {}, claims: [], assets: [] },
    destination: { evidence: { tool: 'page-book', ref: id, at: at(captured) },
      requestedUrl: url, resolvedUrl: url, status: 200, revision: page, offers: ['keep proof'] },
    rights: []
  } })
  if (!result.ok) throw Error(result.error)
  return result.binding
}
const bindings = [
  pair('a', '09:42', 'p7', 'One bookplate inside the cover. Keep proof.'),
  pair('b', '09:42', 'p8', 'Two bookplates on the endpapers. Keep proof.'),
  pair('c', '09:14', null, 'One bookplate inside the cover. Keep proof.', '09:46'),
  pair('d', '09:49', 'p9', 'Two bookplates inside the cover. Keep proof.')
]
console.log(JSON.stringify({ bindings, notes }))
NODE
printf '%s\n' "$desk"
```

**Reopen the file.** In a fresh shell return to the checkout root and set `desk` to the printed folder in quotes, for example `desk="/home/editor/June notes/trivet-desk.ABC123"`. It contains `pairs.json`. Leave `visit` unset for the original replay.

```sh
node --experimental-strip-types --input-type=module - "$desk/pairs.json" "${visit:-}" <<'NODE'
import { readFileSync } from 'node:fs'
import { runCreative } from './src/trivet/creative.ts'
const load = path => JSON.parse(readFileSync(path, 'utf8'))
const saved = load(process.argv[2])
const notes = new Map(Object.entries(saved.notes ?? {}))
const originalNote = page => notes.get(page?.evidence.ref) ?? null
const visit = process.argv[3] && load(process.argv[3])
const checkpoints = visit ? [visit.checkpoint] : ['09:47', '09:50'].map(id => ({
  id, since: '2026-06-08T09:00:00Z', asOf: '2026-06-08T' + id + ':00.000Z'
}))
for (const checkpoint of checkpoints) {
  const bindings = saved.bindings.filter(b => Date.parse(b.at) <= Date.parse(checkpoint.asOf))
  const reads = visit ? visit.reads ?? [] : bindings.filter(b => b.destination).map(b => ({
    binding: b.id, observation: b.destination, note: originalNote(b.destination)
  }))
  const result = runCreative({
    operation: 'destination.check', checkpoint, bindings, rights: [], placements: [],
    destinations: reads.map(({ binding, observation }) => ({ binding, observation }))
  })
  if (!result.ok) throw Error(result.error)
  console.log('Review', result.checkpoint.asOf)
  for (const row of result.textHistory) {
    const { creative, destination: page, at, observed } = result.bindings.find(b => b.id === row.binding)
    const check = result.checks.find(c => c.binding === row.binding)
    const checkedPage = check?.destination ?? null
    const checkedNote = checkedPage ? reads.find(r => r.binding === row.binding)?.note ?? null : null
    const { target, finalUrl, revision, text, offer } = creative
    console.log(JSON.stringify({ ...row, filed: at, target, finalUrl, revision, text, offer, observed,
      page, note: originalNote(page),
      checkpoint: result.checkpoint, checkedPage, checkedNote,
      current: check?.findings.map(f => f.code) ?? null }, null, 2))
  }
}
NODE
```

**Read across the notes.** The saved pair supplies `page`, `note`, `offerListed` and `findings`. Keep `observedAt` (copy), `capturedAt` (page) and `filed` (filing) separate. A missing original capture leaves `page` and `note` null even if you check the page later.

For the named `checkpoint`, read `checkedPage` and `checkedNote` with the codes in `current`. In this replay each row repeats its own saved capture. Its `checkedPage.evidence.at` still gives the time of that capture.

- At 09:47 read **c, a, b**. Filing **c** at 09:46 leaves its capture at 09:14. Both 09:42 rows point back to **c**. Their IDs order the display only. Both checks report `destination_read_conflict`. Keep both notes. Neither wins.
- At 09:50 **d** adds a 09:49 cover note. Both tied checks now say `destination_read_superseded`. For **d**, `previous: null` and `changed: []` mean there was no unique predecessor to compare. That leaves 09:42 unresolved and cannot prove the page stayed the same.
- All four have `offerListed: true` for “keep proof”. Read “One bookplate” against “Two bookplates” and check placement separately. Which notes support both parts of the promise? Leave that judgment to the editor. If the note is missing, mark the claim unverified.

**Check a later page.** With `desk` still set, save each visit in a new file. Leave `pairs.json` intact. Put the exact transcription beside its own observation in `reads`. The example passes only each read’s `binding` and `observation` in `destinations`. Use `note: null` if you have the capture without the words. Omit the row if you have no capture. Use `"reads": []` for a visit with none.

```sh
visit=$(mktemp "$desk/visit.XXXXXX")
cat > "$visit" <<'JSON'
{
  "checkpoint": {"id":"next-shift","since":"2026-06-08T10:00:00Z","asOf":"2026-06-08T10:15:00Z"},
  "reads": [
    {"binding":"d","note":"Two bookplates on the endpapers. Keep proof.","observation":{
      "evidence":{"tool":"page-book","ref":"album-11","at":"2026-06-08T10:08:00Z"},
      "requestedUrl":"https://bindery.invalid/album","resolvedUrl":"https://bindery.invalid/album",
      "status":200,"revision":"p11","offers":["keep proof"]
    }},
    {"binding":"a","note":null,"observation":{
      "evidence":{"tool":"page-book","ref":"album-10","at":"2026-06-08T10:04:00Z"},
      "requestedUrl":"https://bindery.invalid/album","resolvedUrl":"https://bindery.invalid/album",
      "status":200,"revision":"p10","offers":["keep proof"]
    }}
  ]
}
JSON
printf '%s\n' "$visit"
```

Run **Reopen the file** again. In a fresh shell set `desk` to the original folder and `visit` to the new **file** path, both in quotes. To return to the seven original rows, run `unset visit` and repeat **Reopen the file**.

| Pair | Saved `page` and `note` (excerpt) | `checkedPage` and `checkedNote` at 10:15 | `current` codes |
| --- | --- | --- | --- |
| **c** | 09:14, revision unknown, “One bookplate inside the cover” | Both null | `destination_unobserved` |
| **a** | 09:42, p7, “One bookplate inside the cover” | 10:04, p10, note null | `destination_read_superseded` |
| **b** | 09:42, p8, “Two bookplates on the endpapers” | Both null | `destination_unobserved` |
| **d** | 09:49, p9, “Two bookplates inside the cover” | 10:08, p11, “Two bookplates on the endpapers” | `[]` |

Both checks of **d** returned `[]` (no findings), yet the later note puts the bookplates on the endpapers. Its words match **b** exactly. Follow `checkedPage.evidence` to `page-book`, ref `album-11`, for this particular read.

Leave the words on **p10** unverified. Never fill a gap from the original or a neighbouring row. Even an unobserved page gets a check. The printer reserves `current: null` for a missing check row.

**For each handover.** Group by target and `creative.finalUrl`. Compare the exact copy and its revision with each transcription. On both pages check the requested and resolved addresses, status, offers, revision and dated source, even when the words repeat.

- **Offer evidence.** `offerListed` tells whether the dated list included the promised label. It is null if there is no usable comparison, including an empty list with incomplete page details. A missing label on a complete, successful read at the same address gives `offer_missing`. A list can answer the offer question while `destination_status_unknown` or `destination_resolution_missing` leaves the page check open. Neither finding establishes an outage.
- **Then.** `textHistory` orders text-only pairs by capture time, using the copy observation time for a missing capture. `binding` points to the complete saved pair in `bindings`. `previous` and `changed` compare it with the preceding pair for the same target and final address. Even with a predecessor, `changed` does not compare the original page prose.
- **What changed.** Compare the copy revision, variation, goal, text, promised offer, page revision and set of observed offers. A missing or newly available capture changes `destination`. Only two known, different page revisions establish a revision change. If one is missing, use the dated reference. A matching label on an earlier page cannot confirm the later words.
- **At the checkpoint.** Include all the saved pairs. Trivet cannot see a later version you omit. `checks` stays in input order. Join by binding ID. Supply at most one observation per ID in `destinations`. These observations do not add to history. A later capture for the same target and address can supersede an older check, but cannot fill a missing observation for another pair. A fresh page compared with superseded text can still reveal a missing offer. Distinct targets or addresses stay separate.
- **Next shift.** Start a new checkpoint. With `destinations: []` the history remains and all current pages are unobserved. For `destination_not_rechecked` or `destination_before_creative`, supply a capture in the new window at or after the copy observation. For a superseded read, use the later evidence. For conflicting observations at the latest instant, obtain a later unambiguous observation. Never move a timestamp forward to make a check pass. Keep each new pair under a fresh ID.

Use [correction verification](#route-and-verify-a-correction) only to check a particular change against its receipt. For a text correction, the new text observation must also fall inside the checkpoint. If `creative_readback_missing` remains open, keep the prior pair, receipt and attempted replacement for the next review. A later offer match on its own cannot establish who changed the page.

## Bind and inspect

This request preserves a served ad and its dated destination capture. The result contains the validated `binding` and historical `assessment`. Use `dimensions: null` for text-only ads and `assets: []` when no separate asset is used. For a direct upload, use the authorised company evidence source as the issuer. `destination: null` represents a missing capture. A null page revision can still be inspected through its dated record reference.

```json
{
  "operation": "creative.bind",
  "binding": {
    "id": "pair-18-a", "at": "2026-04-16T09:30:00Z",
    "creative": {
      "target": {"provider":"meta","account":"ac-91","campaign":"cmp-42","ad":"ad-18"},
      "revision": "ad-r1", "variation": "Vertical clip", "goal": "Demo bookings",
      "audience": "Facilities managers", "offer": "free-demo", "text": "Book a free workflow demo",
      "dimensions": {"width":1080,"height":1920},
      "finalUrl": "https://clearwater.example/demo?utm_campaign=april",
      "tracking": {"utm_campaign":"april"},
      "claims": [{"text":"Free demo","evidence":{"tool":"page-editor","ref":"offer-9","at":"2026-04-16T08:00:00Z"}}],
      "assets": [{"issuer":"clip-library","asset":"clip-104","revision":"cut-3"}]
    },
    "observed": {"tool":"ads-readback","ref":"ad-capture-31","at":"2026-04-16T09:05:00Z"},
    "destination": {
      "evidence": {"tool":"page-observer","ref":"capture-24","at":"2026-04-16T09:10:00Z"},
      "requestedUrl": "https://clearwater.example/demo?utm_campaign=april",
      "resolvedUrl": "https://clearwater.example/demo?utm_campaign=april",
      "status": 200, "revision": "page-11", "offers": ["free-demo"]
    },
    "rights": [{
      "issuer":"clip-library","asset":"clip-104","revision":"cut-3","grant":"grant-22",
      "scopes":["website","paid"],"expiresAt":"2026-04-30T00:00:00Z","checkpoint":null,
      "evidence":{"tool":"clip-library","ref":"grant-read-41","at":"2026-04-16T09:20:00Z"}
    }]
  }
}
```

## Check current destination, rights and placements

Send `operation: "destination.check"` with `bindings` containing the saved binding objects in scope, a `checkpoint`, `destinations`, `rights` and `placements`. The following JSON shows the evidence fields to send with `bindings: [saved.binding]` from the first operation. Supply empty arrays for evidence collections with no observations. Each current destination row carries the binding ID and the actual observation. Supply the HTTP status and final URL the authorised observer saw, or null when unavailable.

```json
{
  "operation": "destination.check",
  "checkpoint": {"id":"preflight-42","since":"2026-04-16T10:00:00Z","asOf":"2026-04-16T10:30:00Z"},
  "destinations": [{
    "binding":"pair-18-a",
    "observation":{
      "evidence":{"tool":"page-observer","ref":"capture-25","at":"2026-04-16T10:04:00Z"},
      "requestedUrl":"https://clearwater.example/demo?utm_campaign=april",
      "resolvedUrl":"https://clearwater.example/pricing","status":200,"revision":"page-12","offers":["standard-plan"]
    }
  }],
  "rights": [{
    "issuer":"clip-library","asset":"clip-104","revision":"cut-4","grant":"grant-22",
    "scopes":["website"],"expiresAt":null,"checkpoint":"preflight-42",
    "evidence":{"tool":"clip-library","ref":"grant-read-42","at":"2026-04-16T10:05:00Z"}
  }],
  "placements": [{
    "id":"placement-7","binding":"pair-18-a",
    "controller":{"mode":"managed","tool":"ads-control","custodian":"Media desk"},
    "observations":[{"state":"live","evidence":{"tool":"ads-readback","ref":"placement-read-8","at":"2026-04-16T10:10:00Z"}}]
  }]
}
```

Start a fresh checkpoint for each launch decision. Its ID and start time belong to that attempt. A paid-rights read must name the issuer and current revision and carry that checkpoint ID and a timestamp within the checkpoint. Supply one issuer read per issuer and asset, including when it reports a different revision. Use `grant: null` and `scopes: []` when the issuer confirms there is no grant. Only include `paid` when the issuing tool confirms that the grant covers the contemplated uses of the asset in the scoped bindings. Scope separate jobs when the issuer's answer differs by use. Expiry is exclusive and `expiresAt: null` represents a grant with no stated expiry.

In the example, `checks[0]` retains the actual capture and issuer read beside the ad, flags the redirect, lost tracking and changed rights, and returns `launchReady: false`. `stops[0].state` is `stop-via-tool`. For sole outside control, supply `mode: "external"` with the custodian, tool and precise `restriction`. That placement receives `request-custodian-stop`. Use `stopRequest` with the dated request or receipt and append scoped readbacks to `observations`. Use one row per exact bound use, with observations of `live`, `stopped` or `unknown`. A request remains `awaiting-readback` until independent later evidence confirms the stop. Missing or stale placement evidence can leave `awaiting-evidence`.

## Route and verify a correction

Send `operation: "creative.handoff"`, `checkpoint`, `previous` (the full saved binding), `correction` and `rights`. The following example is the `correction` object for a page edit. Use the previous `creative` object as `expected` for a destination-only correction.

```json
{
  "id": "fix-18", "at": "2026-04-16T10:30:00Z", "kind": "destination",
  "reason": "Restore the promised free demo and preserve the campaign parameter",
  "controller": {
    "mode": "external", "tool": "page-editor", "custodian": "Publishing desk",
    "restriction": "Only the publishing desk can update this page revision"
  },
  "pageRevision": "page-13"
}
```

For a creative correction, set `kind: "creative"` and provide the full expected creative including the new revision or ad, text, dimensions, destination, tracking and evidence. Keep the provider account and campaign. Omit `pageRevision` if the page will be verified by dated capture. The result routes to `apply-via-tool` or `request-custodian-correction` while the receipt is missing. The caller applies or routes the proposed change under its policy and records the tool's receipt. Pass that receipt in a later job with a fresh checkpoint, the full observed `replacement` binding and fresh `rights`.

```json
{
  "correction": "fix-18",
  "evidence": {"tool":"page-editor","ref":"publish-13","at":"2026-04-16T10:36:00Z"}
}
```

`verified` requires the expected replacement, a later independent read of the actual destination, successful destination and rights checks, and a later independent creative read for a creative correction. The result retains both bindings and the receipt. Missing or mismatching evidence stays in `open` so verification can resume from the next read.
