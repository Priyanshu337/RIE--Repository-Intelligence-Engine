# CLI Error Handling

How RIE reports problems to users. This is the **user-facing** view; the cross-cutting diagnostics model (types, codes, severities used engine-wide) is `12-Engineering-Standards/ErrorHandling.md`. The guiding principle is fail-soft (P8) with actionable, coded messages (P12) — never a bare stack trace.

## Two categories of problem

| Category | Meaning | Effect on run |
|---|---|---|
| **Diagnostics** | Problems *in the analyzed repo or config* (parse error, unresolved import, unknown language, deprecated config key). | Collected; run continues (fail-soft). |
| **Failures** | Problems *in RIE or its environment* (can't open store, invalid config, plugin crash, OOM). | May stop the command; reported cleanly. |

## Diagnostics

Structured, coded, actionable (`Diagnostic` from `@priyanshu-dev0104/rie-contracts`):

```ts
interface Diagnostic {
  code: string;              // "RIE1302"
  severity: "error" | "warning" | "info";
  message: string;          // human-readable, actionable
  file?: string;            // repo-relative
  span?: Span;              // 1-based location
  hint?: string;           // how to fix
  docsUrl?: string;        // link to explanation
}
```

Example (human mode):

```
⚠ RIE1302  Unresolved import "@/utils/legacy" in src/app.ts:12:8
   The path alias "@/*" isn't configured. Add it to tsconfig paths or rie.config.
   → https://rie.dev/diagnostics/RIE1302
```

Diagnostics are aggregated in the RunReport; human-mode stderr output is **grouped per code** — up to 3 example lines, then `… and N more — rerun with --debug for the full list`. On incremental scans, diagnostics attributable to files that were *not* re-analyzed this run collapse into one summary line (`N diagnostic(s) from unchanged files suppressed (…) — rerun with --debug for the full list`, driven by `RunReport.files.reanalyzed`); diagnostics without a `file` are never suppressed. `--debug` prints every line verbatim. **Invariant:** presentation never filters `RunReport.diagnostics` — `--json` output and `--fail-on` gating see the complete set, identical between cold and warm scans of the same state.

## Diagnostic code ranges

| Range | Area |
|---|---|
| `RIE10xx` | Discovery / filesystem |
| `RIE11xx` | Classification |
| `RIE12xx` | Language detection |
| `RIE13xx` | Parsing |
| `RIE14xx` | Semantic analysis / linking |
| `RIE15xx` | Graph build / store |
| `RIE2xxx` | Configuration |
| `RIE3xxx` | Plugins |
| `RIE4xxx` | Distribution / assistant integration (install, uninstall, hooks, MCP serve — `AssistantIntegrations.md`) |
| `RIE9xxx` | Internal / unexpected |

Codes are **stable** (documented, greppable, linkable) — part of the DX contract (`12-Engineering-Standards/ErrorHandling.md`).

## Failures

- Caught at the orchestrator boundary and rendered as a clean, coded message with a hint — never a raw Node stack trace (unless `--debug`, which appends the stack for bug reports).
- The store is transactional: a failure mid-write rolls back; the graph stays at its last consistent state (`08-CLI/Lifecycle.md`).
- Plugin failures are isolated: caught, recorded as an `RIE3xxx` diagnostic, other plugins still run (`07-Plugins/PluginArchitecture.md`).

## Exit codes

| Code | Meaning |
|---|---|
| `0` | Success (no errors; warnings allowed by default). |
| `1` | Runtime failure (couldn't complete the command). |
| `2` | Usage / configuration error (bad flags or invalid config). |
| `3` | Completed but with `error`-severity diagnostics (opt-in via `--fail-on error`/`warning`). |

`--fail-on <severity>` lets CI decide whether warnings/errors should fail the build (`Commands.md`).

## Fail-soft in action

A repo with a syntax error, an unknown language, and a missing alias still produces a graph:

```
✔ Scanned 1,204 files → 84,120 nodes, 210,455 edges (2.3s, incremental)
⚠ 3 warnings:
  RIE1302 Unresolved import (src/app.ts:12)
  RIE1301 Partial parse: 1 syntax error (src/wip.ts:88)
  RIE1201 Unknown language: .rescript (2 files skipped)
Exit 0
```

The graph is the best-effort structure; problems are visible but non-fatal (P8).

## Output streams

- **Diagnostics & logs → stderr**; **results → stdout**. So `rie context > bundle.md` stays clean and diagnostics remain visible in the terminal.
- In `--json` mode, diagnostics are part of the JSON RunReport on stdout *and* summarized on stderr.

## Actionability standard (DX contract)

Every user-facing message must have: a **stable code**, a **plain-language description**, and — where a fix exists — a **hint** and/or **docs link**. "100% of user-facing errors are coded + actionable" is a tracked DX metric (`00-Overview/SuccessMetrics.md`).

## Reviewer checklist

1. Repo/config problems are diagnostics (non-fatal), not thrown failures.
2. Every user-facing message has a stable code + hint; no raw stack traces without `--debug`.
3. Exit codes match the table; `--fail-on` works for CI.
4. Diagnostics on stderr, results on stdout.
5. A messy repo still yields a graph and exit `0` (unless `--fail-on`).
