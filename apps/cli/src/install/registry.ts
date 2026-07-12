/**
 * The platform registry (ADR-013): every supported assistant is declarative
 * data — adding one is adding a descriptor + template ids, never engine
 * code. Target paths are normative per docs/08-CLI/AssistantIntegrations.md;
 * each descriptor carries a drift stamp.
 */
import type { PlatformDescriptor } from "@priyanshu-dev0104/rie-contracts";

export const PLATFORM_REGISTRY: PlatformDescriptor[] = [
  {
    id: "claude-code",
    displayName: "Claude Code",
    tier: 1,
    scopes: ["project", "global"],
    files: [
      {
        templateId: "skill",
        target: { project: ".claude/skills/rie/SKILL.md", global: ".claude/skills/rie/SKILL.md" },
        ownership: "rie-file",
      },
      {
        templateId: "core",
        target: { project: "CLAUDE.md", global: ".claude/CLAUDE.md" },
        ownership: "marker-block",
      },
      {
        templateId: "mcp-registration",
        target: { project: ".mcp.json" },
        ownership: "structured-merge",
      },
      {
        templateId: "claude-hook",
        target: { project: ".claude/settings.json" },
        ownership: "structured-merge",
      },
    ],
    hooks: {
      kind: "PreToolUse",
      settingsFile: {
        templateId: "claude-hook",
        target: { project: ".claude/settings.json" },
        ownership: "structured-merge",
      },
    },
    verify: [
      { file: ".claude/skills/rie/SKILL.md", contains: "rie query" },
      { file: ".claude/settings.json", contains: "PreToolUse" },
    ],
    verifiedAgainst: "Claude Code 2.x (2026-07)",
  },
  {
    id: "cursor",
    displayName: "Cursor",
    tier: 1,
    scopes: ["project"],
    files: [
      {
        templateId: "cursor-rule",
        target: { project: ".cursor/rules/rie.mdc" },
        ownership: "rie-file",
      },
      {
        templateId: "mcp-registration",
        target: { project: ".cursor/mcp.json" },
        ownership: "structured-merge",
      },
    ],
    verify: [{ file: ".cursor/rules/rie.mdc", contains: "alwaysApply" }],
    verifiedAgainst: "Cursor 1.x (2026-07)",
  },
  {
    id: "codex",
    displayName: "Codex",
    tier: 1,
    scopes: ["project", "global"],
    files: [
      { templateId: "core", target: { project: "AGENTS.md" }, ownership: "marker-block" },
      // TOML markers use #-comments (AssistantIntegrations.md §Ownership modes)
      {
        templateId: "codex-mcp-toml",
        target: { global: ".codex/config.toml" },
        ownership: "marker-block",
      },
    ],
    verify: [{ file: "AGENTS.md", contains: "platform=codex" }],
    verifiedAgainst: "Codex CLI (2026-07)",
  },
  {
    id: "antigravity",
    displayName: "Google Antigravity",
    tier: 1,
    scopes: ["project"],
    files: [
      { templateId: "core", target: { project: ".agents/rules/rie.md" }, ownership: "rie-file" },
      {
        templateId: "workflow",
        target: { project: ".agents/workflows/rie.md" },
        ownership: "rie-file",
      },
    ],
    verify: [{ file: ".agents/rules/rie.md", contains: "rie query" }],
    verifiedAgainst: "Antigravity (2026-07)",
  },
  {
    id: "agents-md",
    displayName: "Universal AGENTS.md",
    tier: 1,
    scopes: ["project"],
    files: [{ templateId: "core", target: { project: "AGENTS.md" }, ownership: "marker-block" }],
    verify: [{ file: "AGENTS.md", contains: "platform=agents-md" }],
    verifiedAgainst: "AGENTS.md convention (2026-07)",
  },
  {
    id: "mcp",
    displayName: "MCP (any client)",
    tier: 1,
    scopes: ["project"],
    files: [], // print-only: emits a registration snippet, writes nothing
    verify: [],
    verifiedAgainst: "MCP 2024-11-05",
  },
  {
    id: "gemini-cli",
    displayName: "Gemini CLI",
    tier: 2,
    scopes: ["project"],
    files: [
      { templateId: "core", target: { project: "GEMINI.md" }, ownership: "marker-block" },
      {
        templateId: "mcp-registration",
        target: { project: ".gemini/settings.json" },
        ownership: "structured-merge",
      },
    ],
    verify: [{ file: "GEMINI.md", contains: "platform=gemini-cli" }],
    verifiedAgainst: "Gemini CLI (2026-07, template-only)",
  },
  {
    id: "windsurf",
    displayName: "Windsurf",
    tier: 2,
    scopes: ["project"],
    files: [
      { templateId: "core", target: { project: ".windsurf/rules/rie.md" }, ownership: "rie-file" },
    ],
    verify: [{ file: ".windsurf/rules/rie.md", contains: "rie query" }],
    verifiedAgainst: "Windsurf (2026-07, template-only)",
  },
  {
    id: "copilot-cli",
    displayName: "GitHub Copilot",
    tier: 2,
    scopes: ["project"],
    files: [
      {
        templateId: "core",
        target: { project: ".github/copilot-instructions.md" },
        ownership: "marker-block",
      },
    ],
    verify: [{ file: ".github/copilot-instructions.md", contains: "platform=copilot-cli" }],
    verifiedAgainst: "Copilot (2026-07, template-only)",
  },
];

export function platformById(id: string): PlatformDescriptor | undefined {
  return PLATFORM_REGISTRY.find((p) => p.id === id);
}
