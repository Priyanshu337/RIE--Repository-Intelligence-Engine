# VS Code Extension *(V4)* — the "Frontend"

RIE's first interactive frontend: the Knowledge Graph, live, inside the editor. This validates the runtime-portability bet (WASM) and the watch-mode incrementality investment. Runtime decisions: `10-ADR/ADR-005` (TS/Node), `ADR-006` (Tree-sitter WASM).

## Why this is the natural V4

RIE is already TypeScript (`ADR-005`) and already has a WASM runtime path (`ADR-006`, `ADR-007`), *precisely so* the same core runs in a VS Code extension. V4 is mostly a new **host + frontend**, not new engine.

## Architecture

```mermaid
flowchart TB
    subgraph ext[VS Code extension host]
      ui[UI: tree views, webviews, codelens, commands]
      client[Extension client]
      subgraph engine[Same @priyanshu-dev0104/rie-core]
        pipeline[pipeline]
      end
      store[(WASM SQLite GraphStore)]
      parser[web-tree-sitter WASM]
    end
    editor[VS Code] --> ui --> client --> engine
    engine --> store
    engine --> parser
    client -. file events .-> engine
```

- **Same `@priyanshu-dev0104/rie-core`**, injected with the **WASM** `GraphStore` (`wa-sqlite`) and **`web-tree-sitter`** parser — no core change (`03-Architecture/ModuleBoundaries.md`).
- Heavy work runs in a worker/extension-host thread to keep the UI responsive.

## Frontend surface (UX)

| Feature | Backed by graph query |
|---|---|
| **Graph explorer** tree view | containment + neighbors (`05-KnowledgeGraph/QueryModel.md`) |
| **"Copy RIE context" for a selection/file** | `ai-context` plugin on a seed (`07-Plugins/AIContextPlugin.md`) |
| **CodeLens: callers/callees/importers** | reverse/forward edge queries |
| **Impact preview** ("what does changing this affect?") | reverse traversal (V3 intelligence) |
| **Architecture/dependency diagrams** in a webview | `diagrams` plugin (Mermaid) |
| **Jump to related** across the graph | resolved edges + spans |

## State management (frontend state)

- **Graph state** lives in the WASM SQLite store; the UI is a **read-only view** over it (mirrors the CLI's read-only-plugins model).
- **Watch-mode incrementality:** file events → debounced incremental updates (`05-KnowledgeGraph/IncrementalUpdates.md`); the actively-edited buffer uses Tree-sitter `tree.edit()` for sub-file reparse (`06-Pipeline/ParserArchitecture.md`).
- UI state (selected node, open views) is ephemeral editor state, separate from graph state — clean separation, no duplicated source of truth.

## Performance in the editor

- Sub-second updates for local edits (incremental + `tree.edit()`); the graph is never fully rebuilt on a keystroke.
- Background full scans on open/large changes; incremental thereafter.
- WASM is slower than native but bounded work (incremental) keeps interactions snappy; large initial scans can run in the background with progress.

## Distribution

- Published to the VS Code Marketplace as a VSIX (`14-Infrastructure/PackagingAndDistribution.md`); stable + pre-release channels.
- Bundles WASM assets + grammars; no native build needed in the editor.

## Reuse & consistency

Because it runs the same deterministic core, the graph the extension shows is **identical** to what `rie scan` produces on the same repo/version — no "editor says X, CLI says Y" drift (P3).

## Reviewer checklist

1. Same `@priyanshu-dev0104/rie-core`; only WASM `GraphStore`/parser injected — no core fork.
2. UI is a read-only view over the graph; watch mode drives incremental updates.
3. Editor UI state is separate from graph state.
4. Results match the CLI for the same repo/version (determinism).
5. Ships via Marketplace with bundled WASM/grammars.
