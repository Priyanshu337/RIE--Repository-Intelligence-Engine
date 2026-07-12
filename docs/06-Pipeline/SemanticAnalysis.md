# Stages ⑥–⑦ — Semantic Analysis & Cross-file Linking

> **Implementation note (2026-07):** the shipped contract collapses this sketch — `FileFacts` carries `calls`/`heritage`/`references` facts and ALL resolution happens in the whole-repo linker (no per-file `localEdges`/`unresolved` split); unresolvable references become RunReport diagnostics, never edges (`09-Implementation/AlignmentAudit-2026-07.md` D1/D5).

**Input:** `NormalizedAST` per file. **Output:** `FileFacts` per file (⑥), then `ResolvedEdges` across files (⑦). **Purpose:** turn syntax into *meaning* — symbols, their references, imports/exports, and resolved relationships.

This is the middle-end: where structure becomes semantics. It runs in two parts — a **per-file** pass (parallel) and a **whole-repo linking** pass (the one global join).

## Stage ⑥ — Per-file semantic analysis

For each file's normalized AST, extract:

```ts
interface FileFacts {
  fileId: string;
  symbols: SymbolFact[];       // declarations with qualifiedName, kind, span, visibility, exported
  imports: ImportFact[];       // { specifier, importKind, importedNames }
  exports: ExportFact[];       // { name, symbolRef, reExportFrom? }
  localEdges: EdgeFact[];      // intra-file CALLS/REFERENCES/EXTENDS/... resolved within the file
  unresolved: RefFact[];       // references not resolvable within this file (candidates for linking)
  docs: DocFact[];
}
```

### What happens per file

1. **Symbol table construction** — walk the scope tree; register every `Declaration` as a `SymbolFact` with a deterministic `qualifiedName` and stable ID key (`04-Domain/RepositoryEntities.md`).
2. **Local resolution** — resolve each `Reference`/`Call` against in-scope declarations (lexical scoping). Resolved uses become `localEdges` (e.g. a function calling another function in the same file).
3. **Import/export extraction** — record what the module imports and exports (the module's public surface and its external needs).
4. **Defer the rest** — references that resolve to imported names or are otherwise cross-file go into `unresolved` for stage ⑦.

This pass is **pure and per-file**, so it parallelizes across worker threads and caches by content hash (`13-Operations/ConcurrencyAndJobs.md`, `Caching.md`).

```mermaid
flowchart LR
    ast[NormalizedAST] --> st[Build symbol table<br/>+ scope resolution]
    st --> local[Resolve intra-file refs → localEdges]
    st --> ie[Extract imports/exports]
    local --> ff[FileFacts]
    ie --> ff
    st --> unres[Collect cross-file references]
    unres --> ff
```

## Stage ⑦ — Cross-file linking

The only whole-repo step. It resolves what per-file analysis couldn't: imports to their target modules/symbols, and cross-file references/calls to their declarations.

### Algorithm

```mermaid
flowchart TB
    facts[All FileFacts] --> exp[Build global export/symbol index<br/> moduleId → exported symbols]
    facts --> mod[Resolve import specifiers → target modules/packages]
    mod --> impedges[IMPORTS edges: Module→Module | Module→Package]
    exp --> ref[Resolve cross-file references/calls<br/>against imported + global symbols]
    ref --> refedges[CALLS / REFERENCES edges src→dst symbol]
    impedges --> out[ResolvedEdges]
    refedges --> out
```

1. **Global symbol index** — from all `FileFacts.exports`, build `moduleId → { exportedName → symbolId }`. This is the linking table.
2. **Import resolution** — resolve each `ImportFact.specifier` to a target: an internal Module (relative/aliased path, using `tsconfig` paths etc. from manifests) or an external `Package`. Emit `IMPORTS` edges with `resolved` flags.
3. **Reference resolution** — for each `unresolved` reference, resolve against (a) the module's imported names → target symbol, then (b) global candidates. Emit `CALLS`/`REFERENCES` edges.
4. **Hierarchy resolution** — resolve `EXTENDS`/`IMPLEMENTS` targets across files similarly.

### Resolution quality & honesty (P3, P8)

- Every derived edge carries `resolved` and optional `confidence` (`05-KnowledgeGraph/EdgeTypes.md`).
- **No fabrication:** if a reference can't be resolved (dynamic dispatch, unknown re-export, unsupported construct), it's recorded as `resolved:false` with a Diagnostic — never invented, never dropped.
- **Deterministic tie-breaking** for ambiguity: nearest scope → same-module → declaration order; ambiguity flagged with `confidence < 1`.

### Import resolution detail

Import specifier → target uses, in order: relative path resolution → `tsconfig` path aliases → workspace package resolution → external package (from manifests) → unresolved. This mirrors how the language's own resolver behaves, statically. Language adapters can supply resolver hints; the core provides the general algorithm.

Alias tables are resolved **per importing file**: the nearest-ancestor `tsconfig.json` governs everything below its directory wholesale (TS project semantics — a governing config with no aliases means *no* aliases; there is no fallthrough to a higher config except through `extends`). `extends` chains are followed (string or array, relative targets only, cycle-safe, depth-capped 16; targets may live outside the scan root and are read tolerantly). Merge is per-field — a child's `paths` replaces the parent's wholesale, `baseUrl` is a scalar override — and a config's `paths` resolve against the chain's effective `baseUrl` (resolved relative to the config that declared it) or, absent one, the directory of the config declaring `paths` (TS 4.1+ behavior). Deliberate simplifications: no bare-package/absolute/directory `extends`, no project references. The resolved index's hash joins the facts-cache versionKey (`13-Operations/Caching.md`), so alias-only edits — including out-of-root `extends` targets — correctly invalidate incremental scans.

## Depth of semantics (scope for V1)

RIE targets **good-enough structural semantics**, not a type checker (`04-Domain/DomainModel.md`, NonGoals):

| We do | We don't (V1) |
|---|---|
| Declarations, scopes, imports/exports | Full type inference / flow analysis |
| Direct calls & references | Precise dynamic dispatch resolution |
| Import/dependency resolution | Macro/codegen expansion |
| Class hierarchy (extends/implements) | Cross-language semantic bridging (beyond edges) |

Deeper per-language semantics can be added incrementally in language adapters (V2+) without changing the pipeline shape.

## Determinism & incrementality

- Stage ⑥ is pure/per-file → cached; unchanged files reuse `FileFacts`.
- Stage ⑦ re-runs only for the **affected set** on incremental updates (changed files + dependents), using the current global index (`05-KnowledgeGraph/IncrementalUpdates.md`).
- The global index is built from cached `FileFacts`, so linking is cheap relative to parsing.

## Performance

- The expensive resource is reference resolution volume (CALLS/REFERENCES). Linking operates on compact `FileFacts`, not ASTs/source, keeping the global join lean.
- The global symbol index is the memory hotspot; it holds exports (not all symbols) where possible.
- Budgets/benchmarks: `13-Operations/Performance.md`.

## Reviewer checklist

1. Per-file analysis is pure and parallelizable; linking is the only global step.
2. Every cross-file edge has honest `resolved`/`confidence`; nothing fabricated.
3. Ambiguity resolution is deterministic and documented.
4. Import resolution uses manifest/config path info.
5. Incremental linking uses the affected set + current global index.

**Next stage:** `GraphBuilder.md`.
