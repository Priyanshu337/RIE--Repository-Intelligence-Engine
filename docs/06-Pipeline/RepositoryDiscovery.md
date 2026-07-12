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

1. **Built-in defaults** — always-skip noise, matched as bare directory names at any depth: `node_modules`, `.git`, `.rie`, `.turbo`, `dist`, `coverage`, plus framework build output (`.next`, `.nuxt`, `.svelte-kit`, `.output`, `.vercel`) and Python caches/virtualenvs (`__pycache__`, `.venv`, `venv`, `.pytest_cache`, `.mypy_cache`); the file `.DS_Store` is always skipped. `out` and `build` are deliberately **not** defaults — they are common real-source dir names and defaults cannot be un-ignored; exclude them per-repo via config or `.rieignore`.
2. **`.gitignore` / `.ignore`** — **planned, not yet implemented** (Phase 2 polish; `discovery.ts` header is the code-side pointer). Until it lands, use config `discovery.exclude` or `.rieignore`.
3. **Config `include`/`exclude` globs** — explicit user control (`08-CLI/Configuration.md`).
4. **`.rieignore`** — RIE-specific overrides, highest precedence.

```mermaid
flowchart TB
    walk[Walk tree] --> d{built-in default skip?}
    d -->|yes| skip[exclude]
    d -->|no| g{gitignore match? — planned, not yet implemented}
    g -->|yes, not re-included| skip
    g -->|no| c{config include/exclude}
    c -->|excluded| skip
    c -->|included| rieignore{.rieignore}
    rieignore -->|ignore| skip
    rieignore -->|keep| keep[include in FileSet]
```

## `.rieignore` (v1.1)

One pattern per line; blank lines and `#` comments are skipped. **Anchoring follows gitignore's slash rule** (ADR-014): a line containing `/` anywhere except the final character is *anchored to its declaring file's directory* (a leading `/` anchors and is stripped); a slash-less line matches at **any depth** below it.

**Ancestor loading:** `loadRieignore(root)` (`@priyanshu-dev0104/rie-core`) consults `<dir>/.rieignore` for every directory from the scan root **up to and including the nearest ancestor containing a `.git` entry** (dir or file — worktrees count), depth-capped at 32. Without a `.git` boundary, only the scan root's own file is read (no surprise `$HOME`-level ignores). Ancestor patterns are rebased onto the scan root: anchored patterns inside it are re-rooted, ones outside it are dropped, and a subtree pattern that would cover the *entire* scan root is dropped with an `RIE1006` info. `runScan` merges the translated union into `discovery.exclude` before discovery runs — so every scan path (`rie scan`, `rie hook`, `openFreshStore`, the MCP watcher) honors it with no caller-specific handling. Because `exclude` is analysis-affecting and part of the facts-cache key, editing **any consulted** `.rieignore` invalidates the cache correctly for free.

| Line | Anchoring | Normalized to | Meaning |
|---|---|---|---|
| `vendor` or `vendor/` | any depth | `**/vendor/**` | Exclude the name wherever it appears. |
| `**/vendor/**` or `**/vendor/` | any depth (explicit) | `**/vendor/**` | Same, spelled out. |
| `*.gen.ts` or `**/*.gen.ts` | any depth | `**/*.gen.ts` | Exclude by extension/suffix. |
| `/dist/` or `a/b/` or `a/b/**` | anchored | `dist/**`, `a/b/**` | Exclude a subtree under the declaring dir. |
| `/README.md` or `src/legacy/big.ts` | anchored | exact path | Exclude one file. |

Unsupported lines — negation (`!foo`), mid-path wildcards (`src/*.ts`), multi-segment any-depth (`**/a/b/**`) — produce a `warning` diagnostic (`RIE1003`) naming the declaring file and line (`../../.rieignore:3: …`) and are skipped; the scan proceeds with the remaining patterns.

**Feedback:** a consulted file whose parsed patterns excluded zero files this scan gets one `RIE1005` info naming it (`.rieignore: 2 pattern(s) excluded no files in this scan`) — unless a pattern names a directory that the built-in defaults already exclude (e.g. `.next/`), which counts as satisfied. Nested `.rieignore` files *below* the scan root are still not consulted (future work).

`.rieignore` patterns are **additive** with the built-in excludes (`node_modules`, `.git`, `.rie`, `.turbo`, `dist`, `coverage`, `.next`, `.nuxt`, `.svelte-kit`, `.output`, `.vercel`, `__pycache__`, `.venv`, `venv`, `.pytest_cache`, `.mypy_cache`, and the file `.DS_Store`) and config `discovery.exclude` — the three sets are unioned. Nothing in `.rieignore` can un-ignore a path excluded elsewhere.

The MCP watcher (`rie serve --mcp`, `10-ArchitectureDecisionRecords/ADR-012-Distribution-and-MCP.md`) reuses this same helper to build its event filter, and never filters out events on `.rieignore` itself — an edit to the file takes effect on the watcher's next debounced rescan, same as any other change. Consulted **ancestor** `.rieignore` files sit outside the recursively-watched scan root, so `serve` additionally places a non-recursive watch on each ancestor directory (fail-open; the dir set is computed at startup and rewires on restart).

Config `discovery.exclude` patterns remain **scan-root-anchored literals** in the four `matchesExclude` forms — the gitignore slash-rule reinterpretation applies to `.rieignore` lines only. The `**/name/**` any-depth segment form is available to config excludes too (`08-CLI/Configuration.md`).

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
