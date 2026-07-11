# Pain Points

The specific frictions RIE targets, each tied to a persona (`UserPersonas.md`) and the RIE capability that addresses it. This is the "job to be done" list that keeps the product honest.

## Pain → RIE response

| # | Pain point | Who feels it | RIE response |
|---|---|---|---|
| PP-1 | **Feeding AI lossy, bloated context** (whole-repo dumps waste tokens, miss structure) | Alex, Jordan | Structure-aware, budgeted context bundles (`07-Plugins/AIContextPlugin.md`) |
| PP-2 | **Re-explaining the codebase every session** | Alex | Persistent graph + on-demand context; nothing re-derived |
| PP-3 | **Days lost spelunking an unfamiliar/large repo** | Sam | One scan → queryable structure; V2 docs/diagrams |
| PP-4 | **Docs & diagrams drift out of date** | Dana | Regenerated from the graph, always current (V2) |
| PP-5 | **Every tool re-implements parsing/analysis** | Riley | Reusable graph + plugin API (<50 LOC plugin) |
| PP-6 | **Risky changes; hidden coupling** | Dana | Impact analysis, dependency insight (V3) |
| PP-7 | **No shared, fresh, org-wide understanding** | Morgan | Hosted, push-fresh, multi-tenant graph (V5) |
| PP-8 | **Slow/repeated full analysis on big repos** | all | Incremental, content-addressed updates (`05-KnowledgeGraph/IncrementalUpdates.md`) |
| PP-9 | **Unsafe/opaque tooling on untrusted code** | all | Static-only (never executes code), deterministic, inspectable (`13-Operations/Security.md`) |
| PP-10 | **Setup friction** (servers, config, accounts) | all | Local, zero-config, offline, one command (`00-Overview/Goals.md` DX) |

## The acute pain (V1 focus)

**PP-1 + PP-2** — AI context quality — is the sharpest, most current pain and RIE's wedge. Developers *today* paste repos into models and get mediocre results because the context is unstructured. RIE's first, best answer is a bundle that gives the model the *map* (symbols + relationships + relevant excerpts), not the *blob*. If RIE nails this, adoption follows (the "used every week" thesis, `00-Overview/SuccessMetrics.md`).

## Pain intensity vs RIE differentiation

```mermaid
quadrantChart
    title Where to focus
    x-axis "Low differentiation" --> "High differentiation"
    y-axis "Mild pain" --> "Acute pain"
    quadrant-1 "Lead with these"
    quadrant-2 "Nice to have"
    quadrant-3 "Ignore"
    quadrant-4 "Table stakes"
    "PP-1 AI context": [0.9, 0.92]
    "PP-3 onboarding": [0.7, 0.7]
    "PP-4 stale docs": [0.75, 0.6]
    "PP-5 reuse/plugins": [0.85, 0.55]
    "PP-8 incremental": [0.6, 0.65]
    "PP-10 zero setup": [0.4, 0.7]
```

Top-right (acute + differentiated) = **PP-1 AI context** → the V1 spearhead. PP-10 (zero setup) is high-pain but low-differentiation (table stakes) — we must do it, but it doesn't win on its own.

## Anti-pains (frictions RIE must not introduce)

- Don't replace "paste a repo" simplicity with heavy setup — keep the one-command promise (PP-10).
- Don't produce bloated context (bigger ≠ better) — relevance-per-token is the metric (anti-metric in `00-Overview/SuccessMetrics.md`).
- Don't make plugin authoring hard — a painful API kills the ecosystem (DX-4).
- Don't be non-deterministic — unpredictable output erodes trust (P3).

## Validation plan

These pains are hypotheses to validate: the AI-context win-rate eval (PP-1), onboarding time trials (PP-3), plugin-author feedback (PP-5), and adoption/retention telemetry (all) — see `00-Overview/SuccessMetrics.md` and `MarketResearch.md`.
