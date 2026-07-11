# Stage ① — Repository Discovery

**Input:** repository root + config. **Output:** `FileSet` (sorted, hashed). **Purpose:** determine *which* files exist and are in scope, deterministically.

Discovery is the pipeline's entry point. It is deceptively important: it defines the analysis boundary, must be deterministic and fast, and must respect the user's intent about what to include.

## Responsibilities

1. Walk the repository tree from the root.
2. Apply **ignore rules** (defaults + `.gitignore` + config) to prune out-of-scope paths.
3. Compute each file's **content hash** and size.
4. Emit a **deterministically ordered** `FileSet`.

## The `FileSet` artifact

```ts
interface FileEntry {
  path: string;         // repo-relative, POSIX-normalized
  absPath: string;      // scan-time only, not persisted
  size: number;         // bytes
  contentHash: string;  // e.g. BLAKE3/xxhash of bytes
  isSymlink: boolean;
}
interface FileSet { root: string; entries: FileEntry[]; } // entries sorted by path
```

## Ignore rules (precedence)

Applied in order; later rules override earlier:

1. **Built-in defaults** — always-skip noise: `.git/`, `node_modules/`, `dist/`, `build/`, `.rie/`, common lockfiles-as-binary, etc. (Lockfiles are *classified* later for dependency data, but not walked as source.)
2. **`.gitignore` / `.ignore`** — honored by default (RIE analyzes what's tracked, matching developer intent). Toggle via config.
3. **Config `include`/`exclude` globs** — explicit user control (`08-CLI/Configuration.md`).
4. **`.rieignore`** — RIE-specific overrides, highest precedence.

```mermaid
flowchart TB
    walk[Walk tree] --> d{built-in default skip?}
    d -->|yes| skip[exclude]
    d -->|no| g{gitignore match?}
    g -->|yes, not re-included| skip
    g -->|no| c{config include/exclude}
    c -->|excluded| skip
    c -->|included| rieignore{.rieignore}
    rieignore -->|ignore| skip
    rieignore -->|keep| keep[include in FileSet]
```

## `.rieignore` (v1)

A root-level, repo-relative ignore file, one pattern per line; blank lines and `#` comments are skipped. `loadRieignore(root)` (`@rie/core`) reads and parses it; `runScan` calls it and merges the resulting patterns into `discovery.exclude` before discovery runs — so every scan path (`rie scan`, `rie hook`, `openFreshStore`, the MCP watcher) honors it with no caller-specific handling. Because `exclude` is analysis-affecting and already part of the facts-cache key, editing `.rieignore` invalidates the cache correctly for free, and an incremental rescan drops newly-ignored files from the graph via the normal delta.

Exactly three line forms are supported, normalized to the same `matchesExclude` pattern shapes discovery already uses:

| Line | Normalized to | Meaning |
|---|---|---|
| `vendor/` or `vendor/**` | `vendor/**` | Exclude a subtree. |
| `*.gen.ts` or `**/*.gen.ts` | `**/*.gen.ts` | Exclude by extension/suffix. |
| `src/legacy/big.ts` | exact path | Exclude one file. |

A line that doesn't fit one of these forms — negation (`!foo`), mid-path wildcards, or other glob subtleties — is unsupported in v1. It produces a `warning` diagnostic (`RIE1003`) naming the offending line and is skipped; the scan proceeds with the remaining patterns. Full gitignore semantics (negation, mid-path wildcards, anchoring) are deferred past v1 — this section is the canonical note; see also the pointer in `discovery.ts`.

`.rieignore` patterns are **additive** with the built-in excludes (`node_modules`, `.git`, `.rie`, `.turbo`, `dist`, `coverage`, `.DS_Store`) and config `discovery.exclude` — the three sets are unioned. Nothing in `.rieignore` can un-ignore a path excluded elsewhere.

The MCP watcher (`rie serve --mcp`, `10-ArchitectureDecisionRecords/ADR-012-Distribution-and-MCP.md`) reuses this same helper to build its event filter, and never filters out events on `.rieignore` itself — an edit to the file takes effect on the watcher's next debounced rescan, same as any other change.

## Determinism requirements

- **Sorted traversal** — directory entries are read and processed in sorted (byte-wise) order; the emitted `FileSet` is sorted by `path`. No reliance on filesystem enumeration order.
- **POSIX path normalization** — backslashes → `/`, case preserved; ensures identical results on macOS/Linux/Windows.
- **No timestamps in identity** — `mtime` may be read as a *cache hint* but never affects the graph.
- **Stable hashing** — a fast, stable content hash (BLAKE3 or xxhash) over raw bytes. The same bytes always yield the same hash.

## Performance

- **Parallel walk** with a bounded concurrency pool; hashing offloaded to worker threads for large files.
- **Streaming** — entries stream to classification as discovered; the sort is a final stable pass (or an ordered merge) so downstream can begin early while output order stays deterministic.
- **Size guardrails** — files above a configurable size threshold are hashed but flagged for special handling (e.g. skip parsing very large generated files); recorded, never silently dropped.
- **Symlinks** — not followed by default (avoids cycles and escaping the repo); recorded with `isSymlink`. Configurable.

Benchmarks/budgets: `13-Operations/Performance.md`.

## Git awareness

- If the root is a git work tree, RIE can use git metadata as an optimization (e.g. `git ls-files` for the tracked set, honoring `.gitignore` natively), but never *requires* git — a plain directory works identically (P10).
- The resolved commit SHA may be recorded as provenance in the `Repository` node (optional).

## Edge cases (fail-soft, P8)

| Case | Behavior |
|---|---|
| Unreadable file (permissions) | Skip + Diagnostic `RIE1004`; run continues. |
| Broken symlink | Skip + Diagnostic. |
| Extremely large file | Hash + flag; parsing may skip it (recorded). |
| Binary file | Included in `FileSet`; classified as `binary` next stage. |
| Empty repo / no matching files | Valid empty `FileSet`; downstream produces an empty graph. |

## Configuration surface

```jsonc
{
  "discovery": {
    "respectGitignore": true,
    "include": ["**/*"],
    "exclude": ["**/*.min.js", "**/vendor/**"],
    "followSymlinks": false,
    "maxFileSizeBytes": 5242880
  }
}
```

## Reviewer checklist

1. Output is sorted and path-normalized (determinism).
2. Ignore precedence matches the documented order.
3. Hashing is stable and content-only.
4. No file error aborts the walk.
5. git is an optimization, never a requirement.

**Next stage:** `FileClassification.md`.
