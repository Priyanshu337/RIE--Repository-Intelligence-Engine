/**
 * Third-party plugin discovery (PluginArchitecture.md §Discovery, ADR-002):
 * `extensions` entries in rie.config.json are dynamic-imported — local paths
 * relative to the target repo, or package names resolved from the target's
 * node_modules. Loading executes code (that's what a plugin is); capability
 * gating still applies after load (ADR-010, in-process caveat recorded).
 * Failures are RIE3005 diagnostics, never a crashed run.
 */
import { createRequire } from "node:module";
import { isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { Diagnostic, RiePlugin } from "@priyanshu-dev0104/rie-contracts";
import { aiContextPlugin } from "@priyanshu-dev0104/rie-plugin-ai-context";
import { reportPlugin } from "@priyanshu-dev0104/rie-plugin-report";

export const FIRST_PARTY_PLUGINS: RiePlugin[] = [reportPlugin, aiContextPlugin];

function looksLikePlugin(candidate: unknown): candidate is RiePlugin {
  const plugin = candidate as RiePlugin | undefined;
  return (
    typeof plugin === "object" &&
    plugin !== null &&
    typeof plugin.name === "string" &&
    typeof plugin.apiVersion === "string" &&
    Array.isArray(plugin.capabilities)
  );
}

export interface LoadedExtensions {
  plugins: RiePlugin[];
  diagnostics: Diagnostic[];
}

export async function loadExtensions(
  targetPath: string,
  extensions: readonly string[],
): Promise<LoadedExtensions> {
  const plugins: RiePlugin[] = [];
  const diagnostics: Diagnostic[] = [];

  for (const spec of extensions) {
    try {
      let url: string;
      if (spec.startsWith(".") || isAbsolute(spec)) {
        url = pathToFileURL(resolve(targetPath, spec)).href;
      } else {
        // package name (rie-plugin-* convention) — resolved from the TARGET repo
        const require = createRequire(join(targetPath, "package.json"));
        url = pathToFileURL(require.resolve(spec)).href;
      }
      const module = (await import(url)) as { default?: unknown };
      if (!looksLikePlugin(module.default)) {
        throw new Error("default export is not a RiePlugin (need name/apiVersion/capabilities)");
      }
      plugins.push(module.default);
    } catch (error) {
      diagnostics.push({
        code: "RIE3005",
        severity: "error",
        message: `Failed to load extension "${spec}": ${error instanceof Error ? error.message : String(error)}`,
        hint: "Extensions are local paths or package names exporting a RiePlugin as default.",
      });
    }
  }

  return { plugins, diagnostics };
}
