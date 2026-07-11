/**
 * Assistant-platform integration contracts (`integration-templates/v1`,
 * ADR-013, docs/08-CLI/AssistantIntegrations.md). Defined at M3 per
 * Milestones.md so M4's installers are data-driven: adding a platform is
 * adding a descriptor + template files, never installer code.
 */

export const INTEGRATION_TEMPLATES_VERSION = "integration-templates/v1";

export type InstallScope = "project" | "global";

/** How the installer may touch a target file (AssistantIntegrations.md §Ownership modes). */
export type OwnershipMode = "rie-file" | "marker-block" | "structured-merge";

export interface PlatformFile {
  /** which canonical template renders here */
  templateId: string;
  /** target path per supported scope (project paths repo-relative, global paths ~-relative) */
  target: Partial<Record<InstallScope, string>>;
  ownership: OwnershipMode;
}

/** platform-side PreToolUse/BeforeTool nudge — advisory and fail-open */
export interface AssistantHookSpec {
  kind: string;
  /** structured-merge target carrying the hook entry */
  settingsFile: PlatformFile;
}

export interface McpRegistrationSpec {
  /** structured-merge target registering `rie serve --mcp`; absent = print-only */
  settingsFile?: PlatformFile;
}

export interface VerifyProbe {
  /** file that must exist post-install (scope-resolved) */
  file: string;
  /** substring the file must contain (marker id / template version) */
  contains?: string;
}

export interface PlatformDescriptor {
  /** kebab-case id: "claude-code", "gemini-cli" */
  id: string;
  displayName: string;
  /** ADR-013 tier model: 1 = V1-blocking + CI e2e, 2 = template-only */
  tier: 1 | 2;
  scopes: InstallScope[];
  files: PlatformFile[];
  hooks?: AssistantHookSpec;
  mcp?: McpRegistrationSpec;
  verify: VerifyProbe[];
  /** drift stamp: "Claude Code 2.x (2026-07)" */
  verifiedAgainst: string;
}
