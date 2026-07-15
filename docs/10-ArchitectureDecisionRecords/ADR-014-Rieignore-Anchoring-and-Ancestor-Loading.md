# ADR-014 — `.rieignore` anchoring semantics and ancestor loading (v1.1)

Status: accepted (2026-07-12). Supersedes the v1 `.rieignore` semantics shipped 2026-07-11 on the same unreleased branch.

## Context

First real-world dogfooding (cortex-sandbox, `09-Implementation/DogfoodingReport-2026-07-11-cortex-sandbox.md` Issue 3) hit the same failure twice: the user created `.rieignore` containing `.next/` at the **repo root** but scanned **`apps/web`** — the file was never read (v1 loads `<scanRoot>/.rieignore` only), had zero effect, and nothing said why. Two aggravating v1 semantics: `dir/` was scan-root-anchored (so even a *loaded* root file's `.next/` would not have matched `apps/web/.next`), and there was no any-depth directory form at all (`**/.next/**` fell to RIE1003).

## Decision

1. **gitignore slash-rule anchoring.** A line containing `/` anywhere except the final character is anchored to its declaring file's directory (leading `/` anchors and is stripped); a slash-less line matches at any depth below it. This changes shipped v1 behavior: `dir/` was root-anchored (`dir/**`), bare `name` was an exact path — both are now any-depth (`**/name/**`). Trailing-slash dir-only matching is deliberately dropped: `name` and `name/` behave identically.
2. **Ancestor loading with a `.git` boundary.** Every `<dir>/.rieignore` from the scan root up to and including the nearest ancestor containing a `.git` entry (dir or file) is consulted, depth-capped at 32, nearest-first. No boundary within the cap → scan root only. Anchored ancestor patterns are rebased onto the scan root (`apps/web/x/**` → `x/**` when scanning `apps/web`); patterns outside the root are dropped silently; a subtree pattern covering the entire root is dropped with an `RIE1006` info. Any-depth forms pass through unchanged.
3. **Per-source provenance.** `RIE1003` (unsupported line) names the declaring file and line relative to the scan root (`../../.rieignore:3`). A consulted file whose parsed patterns excluded zero files gets one `RIE1005` info — exempting patterns that name a built-in default-excluded directory (they are satisfied, not broken).
4. **Matcher form `**/name/**`** (single segment, no wildcards inside) joins `matchesExclude` as a path-segment match — usable from config `discovery.exclude` as well. Config patterns otherwise stay scan-root-anchored literals; the slash-rule reinterpretation applies to `.rieignore` lines only.
5. **Watching.** `rie serve --mcp` places a non-recursive watch on each consulted ancestor directory (they are outside the recursively-watched root); fail-open, computed at startup.
6. Negation (`!`) and mid-path wildcards remain unsupported (RIE1003 warn-and-skip). The exclude model stays additive-only — nothing can un-ignore.

## Consequences

- The user's exact failure mode disappears: a root `.rieignore` with `.next/` now applies when scanning `apps/web`, and would be flagged by RIE1005/RIE1006 if it ever matched nothing.
- The graph now legitimately depends on out-of-root state (ancestor `.rieignore` content) **when a `.git` boundary exists**. Determinism property tests (TG-1 two-copies) are shielded by the no-boundary rule — temp-dir fixtures contain no `.git`; any future fixture that adds one must revisit this.
- Translated ancestor patterns flow into the effective exclude set, which is already part of the facts-cache versionKey (ADR-009) — editing any consulted file invalidates correctly with no extra machinery.
- The v1→v1.1 semantics change is strictly-more-exclusion for existing files (any-depth ⊇ root-anchored); with no un-ignore, nothing silently re-enters the graph.

## Alternatives rejected

- **Hint-only diagnostics** (no ancestor loading): surfaces the mistake but still requires one `.rieignore` per scanned directory in a monorepo.
- **Full gitignore engine** (negation, `?`/`[...]`, re-anchoring per nested file below the root): far more surface than the observed need; revisit on evidence.
- **Downward/nested `.rieignore` loading** (files below the scan root): deferred — different mental model (per-package ignores) and no dogfooding signal yet.

---

## Superseded matcher (2026-07-15, field report I5)

The v1.1 four-form pattern matcher described above is superseded: `.rieignore`
now carries **full gitignore semantics** (negation, mid-path wildcards,
dir-only trailing-slash patterns) via the `ignore` package, `.gitignore`
files are honored by default (`discovery.respectGitignore=false` to opt out),
and the default exclusion set gained `out/`, `build/`, `graphify-out/`,
`.cache/`, and `*.tsbuildinfo` — safe now that `!pattern` re-includes exist.
Ancestor loading, the `.git` boundary, and rebasing survive unchanged, but
patterns accumulate **farthest-first** so the nearest file's rules win under
gitignore's last-rule-wins. RIE1003 is reserved for degenerate lines only.
