# Stage ② — File Classification

**Input:** `FileSet`. **Output:** `ClassifiedFileSet`. **Purpose:** decide *what each file is*, so downstream stages know how to treat it (parse as source, read as manifest, skip as binary, …).

## Why a distinct stage

Not every file is source code. A repo is a mix of source, config, docs, data, generated output, vendored code, and binaries. Classification routes each file correctly and keeps the parser focused on real source — improving both accuracy and performance.

## The `kind` taxonomy

```ts
type FileKind =
  | "source"      // parseable code in a supported/known language
  | "config"      // manifests & config: package.json, tsconfig, yaml, toml, .env(.example)
  | "doc"         // markdown, rst, txt docs
  | "data"        // json/csv/xml data (not config)
  | "generated"   // machine-generated (e.g. *.pb.ts, dist maps) — analyze cautiously or skip
  | "vendor"      // third-party code checked into the repo
  | "binary"      // non-text
  | "unknown";    // undetermined
```

`kind` becomes a `File` node property (`05-KnowledgeGraph/NodeTypes.md`).

## Classification signals (combined, precedence high→low)

```mermaid
flowchart TB
    f[File] --> b{binary?<br/>content sniff}
    b -->|yes| binK[kind = binary]
    b -->|no| special{known special name?<br/>package.json, tsconfig, Dockerfile...}
    special -->|yes| cfgK[kind = config / manifest]
    special -->|no| path{path signals?<br/>vendor/, third_party/, generated/, *.min.*}
    path -->|vendor| venK[kind = vendor]
    path -->|generated| genK[kind = generated]
    path -->|none| ext{extension → category}
    ext -->|code ext| srcK[kind = source]
    ext -->|md/rst/txt| docK[kind = doc]
    ext -->|json/csv/xml| dataK[kind = data]
    ext -->|unknown| unk[kind = unknown]
```

1. **Content sniff** — detect binary via null-byte / non-UTF8 heuristics (never trust extension alone).
2. **Special filenames** — `package.json`, `tsconfig.json`, `Dockerfile`, `.env*`, lockfiles → `config` (manifests feed dependency extraction).
3. **Path signals** — `vendor/`, `third_party/`, `node_modules/` (if not ignored), `*.min.js`, `*.generated.*`, source maps → `vendor`/`generated`.
4. **Extension mapping** — a curated extension→category table for the remainder.
5. **Fallback** — `unknown` (recorded, not parsed as source).

## Interaction with language detection

Classification decides *whether* a file is source; **Language Detection** (next stage) decides *which language* a `source` file is. Splitting them keeps each simple and lets `config`/`data` files still be structurally read (e.g. `package.json` parsed as JSON for dependency edges) without going through the language/grammar path.

## Manifests are special

Certain `config` files are **manifests** that feed the graph directly (not via Tree-sitter):

| Manifest | Yields |
|---|---|
| `package.json` | internal `Package` node, `DEPENDS_ON` edges, workspace membership |
| lockfile (`pnpm-lock.yaml`, etc.) | resolved external `Package{version}` nodes |
| `tsconfig.json` | path aliases → improves import resolution in linking |

These are handled by lightweight, format-specific manifest readers invoked from the graph builder (`GraphBuilder.md`), using the classification result to find them.

## Determinism & performance

- Classification is a **pure function of path + a bounded content prefix** (for the binary sniff) — deterministic and cheap.
- Only a small prefix of each file is read for sniffing; full content is read later only for `source` parsing.
- Results are cached per `contentHash` like every stage (`13-Operations/Caching.md`).

## Configuration surface

```jsonc
{
  "classification": {
    "treatAsSource": { "*.astro": "source" },     // override/extend
    "vendorPaths": ["vendor/**", "third_party/**"],
    "generatedPatterns": ["**/*.generated.*", "**/*.min.*"],
    "analyzeGenerated": false
  }
}
```

## Edge cases (P8)

| Case | Behavior |
|---|---|
| Text file, unknown extension | `unknown`; not parsed; recorded (may still be counted). |
| Source-looking file in `vendor/` | `vendor`; skipped from deep analysis by default (configurable). |
| Mislabeled binary (e.g. UTF-16 source) | Sniff heuristics + config override; Diagnostic if ambiguous. |
| Huge generated file | `generated` + size flag; parsing skipped by default. |

## Reviewer checklist

1. Binary detection is content-based, not extension-based.
2. Manifests are identified for dependency extraction.
3. Classification is pure and cached by content hash.
4. `vendor`/`generated` handling is configurable and defaults to conservative.

**Next stage:** `LanguageDetection.md`.
