/**
 * The plugin host (PluginArchitecture.md, ADR-010): verifies apiVersion
 * compatibility, grants capabilities (least privilege — network and repo
 * reads off unless explicitly granted), runs the hook lifecycle over a
 * read-only GraphQuery, isolates failures (RIE3xxx diagnostics, never an
 * aborted run), validates outputs, and writes artifacts path-confined.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, resolve, sep } from "node:path";
import {
  type Capability,
  type Diagnostic,
  ENGINE_API_VERSION,
  type GraphStore,
  type Output,
  type RiePlugin,
  type RunContext,
  validateOutput,
} from "@ri-engine/rie-contracts";
import { createGraphQuery } from "./query.js";

/** minimal semver-range matcher: "*", exact, and caret ranges (pre-1.0 aware) */
export function semverSatisfies(version: string, range: string): boolean {
  if (range === "*") return true;
  const parse = (v: string): [number, number, number] | undefined => {
    const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v.trim());
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : undefined;
  };
  const gte = (a: [number, number, number], b: [number, number, number]): boolean =>
    a[0] !== b[0] ? a[0] > b[0] : a[1] !== b[1] ? a[1] > b[1] : a[2] >= b[2];

  const v = parse(version);
  if (!v) return false;
  if (range.startsWith("^")) {
    const r = parse(range.slice(1));
    if (!r) return false;
    if (!gte(v, r)) return false;
    // caret: same major; pre-1.0 (0.x) additionally pins the minor
    if (r[0] === 0) return v[0] === 0 && v[1] === r[1];
    return v[0] === r[0];
  }
  const r = parse(range);
  return r !== undefined && v[0] === r[0] && v[1] === r[1] && v[2] === r[2];
}

const DEFAULT_GRANTS: readonly Capability[] = ["readGraph", "writeOutput"];

export interface PluginRunOptions {
  store: GraphStore;
  plugins: RiePlugin[];
  /** repository root the graph was built from */
  cwd: string;
  /** where artifacts land; omitted = outputs stay in-memory only */
  outputDir?: string;
  /** per-plugin config blocks (`plugins.<name>`) */
  config?: Record<string, Record<string, unknown>>;
  /** capabilities granted beyond the defaults (readGraph, writeOutput) */
  grants?: Capability[];
  /** per-plugin invocation arguments */
  pluginArgs?: Record<string, Record<string, unknown>>;
}

export interface PluginRunResult {
  outputs: Output[];
  results: Record<string, { ok: boolean; error?: string }>;
  diagnostics: Diagnostic[];
}

function confinedReader(root: string): (rel: string) => Promise<string> {
  const rootAbs = resolve(root);
  return async (rel: string) => {
    const target = resolve(rootAbs, rel);
    if (target !== rootAbs && !target.startsWith(rootAbs + sep)) {
      throw new Error(`readFile: "${rel}" is outside the repository root`);
    }
    return readFile(target, "utf8");
  };
}

async function writeArtifacts(outputDir: string, output: Output): Promise<void> {
  const outAbs = resolve(outputDir);
  for (const artifact of output.artifacts) {
    if (isAbsolute(artifact.path)) {
      throw new Error(`artifact path "${artifact.path}" must be relative`);
    }
    const target = resolve(outAbs, artifact.path);
    if (target !== outAbs && !target.startsWith(outAbs + sep)) {
      throw new Error(`artifact path "${artifact.path}" escapes the output directory`);
    }
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, artifact.content);
  }
}

export async function runPlugins(opts: PluginRunOptions): Promise<PluginRunResult> {
  const query = createGraphQuery(opts.store);
  const granted = new Set<Capability>([...DEFAULT_GRANTS, ...(opts.grants ?? [])]);
  const outputs: Output[] = [];
  const results: PluginRunResult["results"] = {};
  const diagnostics: Diagnostic[] = [];

  for (const plugin of opts.plugins) {
    // 1) contract compatibility (VersioningStrategy.md — refuse, never break silently)
    if (!semverSatisfies(ENGINE_API_VERSION, plugin.apiVersion)) {
      const message = `Plugin "${plugin.name}" targets API ${plugin.apiVersion}; engine is ${ENGINE_API_VERSION}`;
      diagnostics.push({
        code: "RIE3001",
        severity: "error",
        message,
        hint:
          `Set the plugin's apiVersion to a range that includes ${ENGINE_API_VERSION} (e.g. "^${ENGINE_API_VERSION}"). ` +
          "Note: this is the engine API version stream, which is independent of the npm package version — do not use the installed package's version here.",
      });
      results[plugin.name] = { ok: false, error: message };
      continue;
    }

    // 2) capability gate (ADR-010 — declared AND granted, least privilege)
    const denied = plugin.capabilities.filter((c) => !granted.has(c));
    if (denied.length > 0) {
      const message = `Plugin "${plugin.name}" requires ungranted capabilities: ${denied.join(", ")}`;
      diagnostics.push({
        code: "RIE3002",
        severity: "error",
        message,
        hint: "Grant the capability explicitly (config/flag) if you trust this plugin.",
      });
      results[plugin.name] = { ok: false, error: message };
      continue;
    }

    const pluginDiagnostics: Diagnostic[] = [];
    const config = opts.config?.[plugin.name] ?? {};
    const args = opts.pluginArgs?.[plugin.name];
    const ctx: RunContext = {
      cwd: opts.cwd,
      diagnostics: pluginDiagnostics,
      config,
      ...(args !== undefined ? { args } : {}),
      ...(plugin.capabilities.includes("readFiles") && granted.has("readFiles")
        ? { readFile: confinedReader(opts.cwd) }
        : {}),
    };

    try {
      await plugin.setup?.({ config, diagnostics: pluginDiagnostics });
      await plugin.analyze?.(query, ctx);
      const output = await plugin.generate?.(query, ctx);
      await plugin.teardown?.(ctx);

      if (output !== undefined) {
        // 3) output contract (ADR-011)
        if (output.pluginName !== plugin.name) {
          throw new OutputContractError(
            `output.pluginName "${output.pluginName}" ≠ "${plugin.name}"`,
          );
        }
        const violations = validateOutput(output);
        if (violations.length > 0) {
          throw new OutputContractError(
            `output violates its schema contract: ${violations.join("; ")}`,
          );
        }
        const declared = plugin.outputs?.map((o) => o.schemaId);
        if (declared !== undefined && !declared.includes(output.schemaId)) {
          throw new OutputContractError(
            `schemaId "${output.schemaId}" is not declared by "${plugin.name}" (${declared.join(", ")})`,
          );
        }
        if (opts.outputDir !== undefined) {
          try {
            await writeArtifacts(opts.outputDir, output);
          } catch (error) {
            throw new OutputContractError(error instanceof Error ? error.message : String(error));
          }
        }
        outputs.push(output);
      }
      results[plugin.name] = { ok: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      diagnostics.push({
        code: error instanceof OutputContractError ? "RIE3004" : "RIE3003",
        severity: "error",
        message: `Plugin "${plugin.name}" failed: ${message}`,
        hint: "The failure was isolated; other plugins and the run continued (P8).",
      });
      results[plugin.name] = { ok: false, error: message };
    }
    diagnostics.push(...pluginDiagnostics);
  }

  return { outputs, results, diagnostics };
}

class OutputContractError extends Error {}
