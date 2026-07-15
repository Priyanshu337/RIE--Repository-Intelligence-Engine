/**
 * Canonical instruction core (AssistantIntegrations.md §Template content):
 * one source of truth rendered into every platform surface — prefer graph
 * queries over grepping, trust hook-driven freshness, stay token-lean.
 */

export const CANONICAL_CORE = `## RIE — Repository Intelligence Engine

This repository has a queryable knowledge graph (\`.rie/graph.db\`). Prefer
querying it over grepping or reading whole files:

- \`rie query 'callers of <symbol> depth 2'\` — who calls this?
- \`rie query 'importers of <module-path>'\` — who depends on this file?
- \`rie query 'search <text>'\` / \`rie query 'symbols where kind=class'\`
- \`rie context --for "<question>"\` — a ranked, structure-first context bundle
- \`rie report\` — hubs, module clusters, entry points at a glance

The graph updates incrementally on every scan (fast). If results look stale,
run \`rie scan\`. When connected over MCP, use the \`query_graph\`, \`get_node\`,
\`get_neighbors\`, \`shortest_path\`, \`graph_stats\`, and \`top_hubs\` tools instead
of shell commands.`;

export function renderTemplate(templateId: string): string {
  switch (templateId) {
    case "core":
      return `${CANONICAL_CORE}\n`;
    case "skill":
      return `---
name: rie
description: Query this repository's knowledge graph (callers, importers, context bundles) instead of grepping files.
---

${CANONICAL_CORE}
`;
    case "cursor-rule":
      return `---
alwaysApply: true
---

${CANONICAL_CORE}
`;
    case "codex-mcp-toml":
      return `[mcp_servers.rie]
command = "rie"
args = ["serve", "--mcp"]`;
    case "workflow":
      return `# /rie — answer a codebase question from the knowledge graph

1. Run \`rie query 'search <terms from the question>'\` to find seed symbols.
2. Run \`rie context --for "<the question>"\` and read the bundle.
3. Follow up with \`rie query 'callers of <symbol> depth 2'\` where needed.

${CANONICAL_CORE}
`;
    default:
      throw new Error(`unknown templateId "${templateId}"`);
  }
}

/** the structured-merge MCP registration entry (mcp/v1) */
export const MCP_SERVER_ENTRY = {
  command: "rie",
  args: ["serve", "--mcp"],
};

/**
 * The always-on retention mechanic (ADR-012, AssistantIntegrations.md §Hooks):
 * a PreToolUse nudge steering the assistant to graph queries before file
 * greps. `rie hook pre-tool-use` names the exact query for the pattern being
 * grepped (field report I13); when the rie binary is missing the `||` falls
 * back to the static echo — either way exit 0, never blocking the tool call.
 */
export const CLAUDE_HOOK_ENTRY = {
  matcher: "Grep",
  hooks: [
    {
      type: "command",
      command: `rie hook pre-tool-use 2>/dev/null || echo '{"hookSpecificOutput":{"hookEventName":"PreToolUse","additionalContext":"This repository has a RIE knowledge graph. Prefer rie query / rie context (or the MCP query_graph tool) over Grep for code navigation."}}'`,
    },
  ],
};

/** how a structured-merge surface patches its settings file, per template */
export interface MergeSpec {
  /** object path to the RIE-namespaced entry */
  path: string[];
  value: unknown;
  /** true = the leaf is an array; install appends-if-absent, uninstall removes deep-equal members */
  array?: boolean;
}

export function mergeSpecFor(templateId: string): MergeSpec {
  switch (templateId) {
    case "mcp-registration":
      return { path: ["mcpServers", "rie"], value: MCP_SERVER_ENTRY };
    case "claude-hook":
      return { path: ["hooks", "PreToolUse"], value: CLAUDE_HOOK_ENTRY, array: true };
    default:
      throw new Error(`no merge spec for templateId "${templateId}"`);
  }
}
