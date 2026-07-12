/**
 * Stage ⑦c — Package linking (docs/06-Pipeline/GraphBuilder.md §Manifests):
 * bare import specifiers resolve to Package nodes — node builtins, workspace
 * packages (any discovered manifest name), or manifest-declared externals
 * with their declared version range. Undeclared bare imports are RIE1402
 * info diagnostics, never fabricated Package nodes.
 */
import { builtinModules } from "node:module";
import type { Diagnostic, FileFacts, ImportKind } from "@priyanshu-dev0104/rie-contracts";

export interface ManifestInfo {
  /** repo-relative POSIX path of the package.json */
  path: string;
  name?: string;
  /** all declared dep ranges (dependencies/dev/peer/optional merged) */
  dependencies: Record<string, string>;
}

export interface PackageInfo {
  name: string;
  external: boolean;
  version?: string;
  manifestPath?: string;
  ecosystem?: string;
}

export interface PackageImport {
  importerPath: string;
  /** joins to PackageInfo.name */
  packageName: string;
  specifier: string;
  importKind: ImportKind;
}

export interface PackagesResult {
  packages: PackageInfo[];
  imports: PackageImport[];
  diagnostics: Diagnostic[];
}

const BUILTINS = new Set(builtinModules);

function isRelative(specifier: string): boolean {
  return specifier.startsWith("./") || specifier.startsWith("../");
}

/** "lodash/merge" → "lodash"; "@scope/pkg/sub" → "@scope/pkg" */
function packageNameOf(specifier: string): string {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : (parts[0] ?? specifier);
}

export function linkPackages(
  factsByPath: ReadonlyMap<string, FileFacts>,
  manifests: ManifestInfo[],
  /** JSON [importerPath, specifier] keys already resolved to modules (tsconfig aliases) */
  resolvedModuleSpecifiers?: ReadonlySet<string>,
): PackagesResult {
  // deterministic precedence: lexicographically-smallest manifest path wins conflicts
  const sortedManifests = [...manifests].sort((a, b) => (a.path < b.path ? -1 : 1));
  const internalByName = new Map<string, ManifestInfo>();
  const declaredRanges = new Map<string, string>();
  for (const manifest of sortedManifests) {
    if (manifest.name && !internalByName.has(manifest.name)) {
      internalByName.set(manifest.name, manifest);
    }
    for (const [dep, range] of Object.entries(manifest.dependencies)) {
      if (!declaredRanges.has(dep)) declaredRanges.set(dep, range);
    }
  }

  const packagesByName = new Map<string, PackageInfo>();
  const imports: PackageImport[] = [];
  const diagnostics: Diagnostic[] = [];
  const seenEdges = new Set<string>();
  const seenUndeclared = new Set<string>();

  for (const importerPath of [...factsByPath.keys()].sort()) {
    const facts = factsByPath.get(importerPath);
    if (!facts) continue;
    for (const imp of facts.imports) {
      if (isRelative(imp.specifier) || imp.specifier.startsWith("/")) continue;
      if (resolvedModuleSpecifiers?.has(JSON.stringify([importerPath, imp.specifier]))) continue;

      const rawName = packageNameOf(imp.specifier);
      let info: PackageInfo | undefined;

      const bare = rawName.startsWith("node:") ? rawName.slice(5) : rawName;
      if (rawName.startsWith("node:") || BUILTINS.has(bare)) {
        info = { name: `node:${bare}`, external: false, ecosystem: "node" };
      } else {
        const internal = internalByName.get(rawName);
        if (internal) {
          info = { name: rawName, external: false, manifestPath: internal.path, ecosystem: "npm" };
        } else {
          const range = declaredRanges.get(rawName);
          if (range !== undefined) {
            info = { name: rawName, external: true, version: range, ecosystem: "npm" };
          }
        }
      }

      if (!info) {
        const key = JSON.stringify([importerPath, rawName]);
        if (!seenUndeclared.has(key)) {
          seenUndeclared.add(key);
          diagnostics.push({
            code: "RIE1402",
            severity: "info",
            message: `Bare import "${imp.specifier}" in ${importerPath} matches no builtin, workspace package, or declared dependency`,
            file: importerPath,
            span: imp.span,
            hint: "Declare the dependency in a package.json (or it may be provided by the runtime).",
          });
        }
        continue;
      }

      if (!packagesByName.has(info.name)) packagesByName.set(info.name, info);
      const edgeKey = JSON.stringify([importerPath, info.name]);
      if (seenEdges.has(edgeKey)) continue;
      seenEdges.add(edgeKey);
      imports.push({
        importerPath,
        packageName: info.name,
        specifier: imp.specifier,
        importKind: imp.importKind,
      });
    }
  }

  return {
    packages: [...packagesByName.values()].sort((a, b) => (a.name < b.name ? -1 : 1)),
    imports,
    diagnostics,
  };
}
