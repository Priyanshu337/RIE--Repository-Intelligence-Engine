# AI Context Plugin

The first-party flagship plugin and RIE's V1 wedge (`00-Overview/Vision.md`). It turns the Knowledge Graph into **structure-aware context** for LLMs/agents — the capability that beats flat file-dump tools (repomix/gitingest) by giving the model a *map*, not a *blob*.

- **Plugin name:** `ai-context` · **Output schema:** `ai-context/v1` (`ADR-011`)
- **Capabilities:** `readGraph` (always), `writeOutput`, `network` (only with `--llm`, opt-in)
- **Determinism:** the *bundle* is deterministic; only optional LLM answering is not.

## The problem it solves

LLMs are context-bound. Flat dumps waste tokens on irrelevant files and destroy structure. RIE instead selects a **relevant, connected subgraph** and serializes it into a compact, structured bundle — the right files, the key symbols, the call chains, the dependencies — within a token budget.

## Inputs

```ts
interface AiContextArgs {
  for?: string;                 // natural-language intent, e.g. "how does auth work?"
  focus?: string[];            // explicit seeds: file paths / symbol names
  budget?: number;             // token budget (default from config)
  depth?: number;              // max traversal depth (default 2)
  format?: "markdown" | "xml" | "json"; // bundle serialization
  llm?: boolean;               // if set, also answer using a configured model
}
```

## How it builds context (deterministic core)

```mermaid
flowchart TB
    intent["intent / focus"] --> seed["① Seed selection<br/>graph.search + focus resolution"]
    seed --> expand["② Bounded expansion<br/>subgraph along CALLS/IMPORTS/DECLARES/REFERENCES"]
    expand --> rank["③ Rank & prune to budget<br/>proximity · pathWeight · degree (deterministic)"]
    rank --> assemble["④ Assemble bundle<br/>files + symbols + edges + summaries"]
    assemble --> serialize["⑤ Serialize (markdown/xml/json)"]
    serialize --> out[/context bundle/]
    serialize -. optional --llm .-> ask["⑥ Send to model → answer"]
```

1. **Seed selection.** Resolve `focus` to nodes; for `for`, run `graph.search()` (FTS over symbol/file names + docs) to find the best seed symbols/files. Deterministic ranking of seeds.
2. **Bounded expansion.** `graph.subgraph(seeds, { edgeTypes, maxDepth, budget })` gathers the connected neighborhood — callees/callers, imports, declarations, key references (`05-KnowledgeGraph/QueryModel.md`).
3. **Rank & prune.** When the neighborhood exceeds the token budget, rank by structural relevance (proximity to seed, path weight favoring CALLS/IMPORTS, node degree) and prune deterministically. This is where structure beats flat dumps — we keep what *matters*.
4. **Assemble.** Produce a bundle: relevant file excerpts (by span, not whole files where possible), symbol signatures + doc comments, and an explicit **relationship section** (who calls/imports what) that a flat dump can never provide.
5. **Serialize.** Emit in the requested format. XML/markdown are LLM-friendly; JSON is machine-friendly.
6. **(Optional) Answer.** With `--llm` (and `network` granted), send prompt + bundle to a user-configured model and return the answer. This step is non-deterministic and clearly labeled.

## The bundle (output shape)

```
# RIE Context: "how does auth work?"
## Overview
- 6 files, 14 symbols, 22 relationships (budget: 8k tokens)
## Key symbols
- AuthService.login(credentials): Session   [src/auth/service.ts:42]
    doc: "Authenticates a user and returns a session"
    calls → hashPassword, UserRepo.findByEmail, SessionStore.create
## Relationships (call/import graph)
- api/routes/login.ts  IMPORTS  AuthService (src/auth/service.ts)
- AuthService.login    CALLS    hashPassword (src/auth/crypto.ts)
## Source excerpts (span-scoped)
...
```

Structure-first: the model receives the *shape* of the code, then targeted source — dramatically higher relevance-per-token than concatenation.

## Why this beats flat-dump tools

| | repomix / gitingest | RIE `ai-context` |
|---|---|---|
| Selection | whole repo / globs | relevant subgraph for the intent |
| Structure | none (text blob) | explicit symbols + relationships |
| Budget use | pays tokens for noise | ranked, pruned to what matters |
| Reusability | re-dump each time | queries a persistent graph |
| Determinism | file order | deterministic ranking |

Validated direction: recent research on call-chain-aware / multi-view repository context for code generation shows structure-aware context improves task success over flat context (`01-Research/CompetitiveAnalysis.md`).

## Configuration

```jsonc
{
  "plugins": { "ai-context": {
    "defaultBudget": 8000,
    "defaultDepth": 2,
    "format": "markdown",
    "llm": { "provider": "none" }   // opt-in; e.g. set provider + model + env-based key
  }}
}
```

LLM provider config is opt-in and uses the `network` capability; keys come from env, never stored in the graph or config in plaintext (`13-Operations/Security.md`).

## Determinism & privacy

- **Deterministic bundle:** identical graph + args → identical bundle (ranking is structural, not probabilistic).
- **Offline by default:** producing the bundle needs no network; sending to a model is explicit (`--llm`).
- **Privacy:** only the *derived bundle* (selected excerpts + structure) is ever sent, and only when the user opts in — never the whole repo silently.

## Integration surfaces

- **CLI:** `rie context --for "..."` (`08-CLI/Commands.md`).
- **Agents/MCP (V1, `ADR-012`/`ADR-013`):** `rie serve --mcp` exposes read-only graph tools; assistants integrated via the multi-platform `rie install` (Claude Code, Cursor, Codex, Antigravity, … — `08-CLI/AssistantIntegrations.md`) prefer graph queries over raw file reads. HTTP surface remains future (`15-Platform-Evolution/APIDesign.md`).
- **Editor (V4):** "copy RIE context for selection" (`15-Platform-Evolution/VSCodeExtension.md`).

## Reviewer checklist

1. Bundle generation is deterministic and offline; LLM answering is opt-in and labeled non-deterministic.
2. Selection uses graph structure + budget, not whole-file concatenation.
3. Output conforms to `ai-context/v1` schema.
4. No repo content leaves the machine without explicit `--llm`.
