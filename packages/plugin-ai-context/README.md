# @priyanshu-dev0104/rie-plugin-ai-context

The `ai-context/v1` plugin (docs/07-Plugins/AIContextPlugin.md) — RIE's V1
wedge: seed selection (focus refs + full-text intent) → bounded subgraph
expansion → deterministic rank/prune to a token budget → structure-first
bundle (overview, key symbols with signatures, relationships, span-scoped
source excerpts via the gated `readFiles` capability) → markdown/xml/json.
Offline and byte-deterministic; `--llm` answering is a gated follow-up
(`network` stays denied by default).
