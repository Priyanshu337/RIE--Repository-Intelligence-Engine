/**
 * The plugin contract (docs/07-Plugins/PluginArchitecture.md, ADR-010, ADR-011).
 * First-party plugins land M3+; M0 only defines the interface.
 */

import type { Diagnostic } from "../diagnostics/diagnostic.js";
import type { GraphQuery } from "../graph/graph-query.js";

/**
 * The Engine/Plugin API version stream (VersioningStrategy.md): plugins
 * declare a compatible semver range; the host refuses incompatible plugins
 * with a clear diagnostic. Pre-1.0: minors may break (documented).
 */
export const ENGINE_API_VERSION = "0.3.0";

export type Capability = "readGraph" | "writeOutput" | "readFiles" | "network" | "env";

export interface OutputDescriptor {
  /** e.g. "report/v1" (ADR-011: "<schemaId>/<majorVersion>") */
  schemaId: string;
}

export interface OutputArtifact {
  path: string;
  content: string | Buffer;
}

export interface Output {
  pluginName: string;
  schemaId: string;
  schemaVersion: string;
  /** false if produced with network/LLM */
  deterministic: boolean;
  artifacts: OutputArtifact[];
  meta?: Record<string, unknown>;
}

export interface SetupContext {
  config: Record<string, unknown>;
  diagnostics: Diagnostic[];
}

export interface RunContext {
  /** repository root the graph was built from */
  cwd: string;
  diagnostics: Diagnostic[];
  /** this plugin's `plugins.<name>` config block */
  config: Record<string, unknown>;
  /** per-invocation arguments (e.g. `rie context --for ...`) */
  args?: Record<string, unknown>;
  /**
   * repo-confined file reader — present only when the `readFiles`
   * capability was declared AND granted (ADR-010).
   */
  readFile?: (repoRelativePath: string) => Promise<string>;
}

export interface RiePlugin {
  name: string;
  /** semver range this plugin was built against, e.g. "^1.0.0" */
  apiVersion: string;
  capabilities: Capability[];
  outputs?: OutputDescriptor[];

  setup?(ctx: SetupContext): void | Promise<void>;
  analyze?(graph: GraphQuery, ctx: RunContext): void | Promise<void>;
  generate?(graph: GraphQuery, ctx: RunContext): Output | Promise<Output>;
  teardown?(ctx: RunContext): void | Promise<void>;
}
