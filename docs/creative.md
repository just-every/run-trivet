# Creative and destination evidence

`runCreative(input: unknown): unknown` accepts parsed JSON. It returns `{ok:true, operation, ...}` for a valid job, including jobs with findings or open dependencies. A malformed job returns `{ok:false, error}` with the failing field. Integrate it behind the existing policy and Pause checks. Assemble observations from authorised tool reads scoped to the company and the exact ad, page, asset or placement. Tool names and record references identify the provenance supplied by the caller. The function performs no network requests, writes or notifications.

Use UTC timestamps with seconds and optional milliseconds. Record references should lead to the authorised tool's original read or capture. A binding ID identifies an immutable creative/page pair. Retain the returned binding under that ID and use a new ID for a later pair, even if only the page changed.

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
