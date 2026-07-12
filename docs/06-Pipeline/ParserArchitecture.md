# Stage ④ — Parser Architecture

**Input:** `LanguageAssignment` + file bytes. **Output:** `ParseTree` (concrete syntax tree) per file. **Purpose:** turn source text into a syntax tree, uniformly across languages.

Parsing is the frontend's core. RIE uses **Tree-sitter** for all languages behind a single `Parser` interface. Decision & rationale: `10-ADR/ADR-006-TreeSitter-Parsing.md`.

## Why Tree-sitter

| Property | Why it matters for RIE |
|---|---|
| **Multi-language** | One integration model for every language; a language is a grammar. |
| **Error-tolerant** | Produces a usable tree even with syntax errors — essential for fail-soft (P8) and editor use. |
| **Incremental** | `tree.edit()` reparses only changed regions — foundational for watch mode (V4). |
| **Fast** | C core; parses large files quickly. |
| **Portable** | Native bindings for Node **and** WASM (`web-tree-sitter`) for editor/browser — matches our runtime roadmap. |

## The `Parser` interface

The core depends on this, not on Tree-sitter directly (so a language could, in principle, supply a non-Tree-sitter parser):

```ts
interface Parser {
  languageId: string;
  parse(bytes: Uint8Array, previous?: ParseTree, edits?: Edit[]): ParseTree;
  dispose(): void;
}

interface ParseTree {
  root: SyntaxNode;         // CST root (may contain ERROR/MISSING nodes)
  hasErrors: boolean;
  language: string;
  // opaque handle to the underlying tree for incremental edits
  __native?: unknown;
}
```

## Large files (chunked input)

node tree-sitter 0.21's native read buffer holds 32,768 UTF-16 units and truncates each read at 32,767; parsing a whole string beyond that throws `Invalid argument` or silently truncates the tree (dogfooding 2026-07-11, Issue 1 — the two shapes surfaced as RIE1302 and spurious RIE1301 respectively). The adapters therefore never pass the source string directly: each feeds `parser.parse()` a chunked `Parser.Input` callback (`parse-input.ts` in `lang-typescript` and `lang-python`, `PARSE_CHUNK_SIZE = 16_384` units, surrogate-pair-safe at chunk edges) uniformly for all file sizes. The helper is deliberately duplicated per adapter — contracts stays dependency-free and core is not an adapter dependency (`03-Architecture/ModuleBoundaries.md`).

## Runtime strategy: native vs WASM

Per `ADR-006`, RIE uses **two Tree-sitter runtimes behind one interface**, chosen by host:

```mermaid
flowchart TB
    iface[[Parser interface]]
    subgraph CLI[V1 CLI — Node]
      native["node-tree-sitter (native)<br/>fastest"]
    end
    subgraph Editor[V4 VS Code / browser]
      wasm["web-tree-sitter (WASM)<br/>portable"]
    end
    iface --> native
    iface --> wasm
```

- **CLI (V1):** native bindings — maximum throughput on cold scans.
- **VS Code/browser (V4):** `web-tree-sitter` (WASM) — no native build, runs anywhere.
- Grammars are shipped in both forms; the active runtime is selected at the composition root. Semantic analysis (stage ⑥) consumes the same normalized AST regardless of runtime.

## Grammar management

- **Registry-driven** (`LanguageDetection.md`): grammars load lazily, once per present language.
- **Versioned & pinned:** each `@rie/lang-*` pins a grammar version; grammar version participates in the parse cache key (a grammar upgrade invalidates cached trees — correctness).
- **Distribution:** grammars ship as package assets (native `.node` prebuilds and `.wasm`), resolved at install (`14-Infrastructure/PackagingAndDistribution.md`).

## Parsing workflow

```mermaid
sequenceDiagram
    autonumber
    participant Orch as Orchestrator
    participant Cache
    participant P as Parser (native/WASM)
    Orch->>Cache: parseTree for (fileHash, grammarVer)?
    alt hit
        Cache-->>Orch: cached ParseTree artifact
    else miss
        Orch->>P: parse(bytes)
        P-->>Orch: ParseTree (may have errors)
        Orch->>Cache: store (keyed by fileHash+grammarVer)
    end
```

## Incremental parsing (watch mode, V4)

For a file being actively edited, RIE keeps the previous tree and applies edits:

```ts
tree.edit({ startIndex, oldEndIndex, newEndIndex, startPosition, oldEndPosition, newEndPosition });
const newTree = parser.parse(newBytes, tree /* reuse */);
```

Tree-sitter reuses unchanged subtrees, so reparse cost is proportional to the edit, not the file. This feeds sub-file incrementality; cross-file effects still flow through the delta pipeline (`05-KnowledgeGraph/IncrementalUpdates.md`).

## Determinism

- Tree-sitter parsing is deterministic: same bytes + same grammar version → identical tree.
- The grammar version is part of the cache key and stamped in provenance, so upgrades are explicit and reproducible.

## Error handling (P8)

- **Syntax errors** produce `ERROR`/`MISSING` nodes; the tree is still traversed. Semantic analysis extracts what it can; a Diagnostic (`RIE13xx`, severity `warn`) is emitted; `File.parseStatus = "partial"`.
- **Grammar load failure** → file becomes detected-only; Diagnostic; run continues.
- **Timeout / pathological input** → bounded parse time; on exceed, skip file with Diagnostic (never hang the run).

## Performance

- **Parallelism:** parsing runs across worker threads (per-file, pure) — see `13-Operations/ConcurrencyAndJobs.md`.
- **Memory:** trees are large; they're consumed by normalization (stage ⑤) and then released — RIE does not hold every CST in memory simultaneously (streamed per-file).
- **Native > WASM:** native parsing is significantly faster; hence native in the CLI, WASM only where native isn't viable.

## Reviewer checklist

1. Core depends on the `Parser` interface, not Tree-sitter directly.
2. Grammar version is in the parse cache key.
3. Error trees are handled, never thrown past the file boundary.
4. The same normalized AST results from native and WASM runtimes.
5. Trees are streamed/released, not all held in memory.

**Next stage:** `ASTGeneration.md`.
