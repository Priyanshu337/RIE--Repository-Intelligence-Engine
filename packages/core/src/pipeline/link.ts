/**
 * Stage ⑦ — Cross-file linking (docs/06-Pipeline/SemanticAnalysis.md),
 * M1 scope: relative-import resolution across the analyzed module set with
 * extension/index probing. Bare specifiers (packages) and re-export chains
 * land in Phase 2 alongside Package nodes; unresolvable relative imports
 * become diagnostics, never fabricated edges (EdgeTypes.md §Resolution).
 */
import { posix } from "node:path";
import type { Diagnostic, FileFacts, ImportKind, LanguageDescriptor } from "@ri-engine/rie-contracts";
import { type PathAliases, resolveAlias } from "./tsconfig.js";

export interface ResolvedImport {
  importerPath: string;
  targetPath: string;
  specifier: string;
  importKind: ImportKind;
}

export interface LinkResult {
  resolved: ResolvedImport[];
  /** JSON [importerPath, specifier] keys of non-relative specifiers that
   * resolved to modules (via tsconfig aliases) — package linking skips these */
  resolvedSpecifiers: Set<string>;
  diagnostics: Diagnostic[];
}

function isRelative(specifier: string): boolean {
  return specifier.startsWith("./") || specifier.startsWith("../");
}

/** Deterministic candidate order: exact → +ext → swapped ext → index files. */
function candidatesFor(base: string, extensions: string[]): string[] {
  const candidates: string[] = [];
  const ext = posix.extname(base);
  if (ext !== "") candidates.push(base);
  for (const e of extensions) candidates.push(base + e);
  if (ext !== "") {
    const stripped = base.slice(0, -ext.length);
    for (const e of extensions) candidates.push(stripped + e);
  }
  for (const e of extensions) candidates.push(`${base}/index${e}`);
  return candidates;
}

export function linkImports(
  factsByPath: ReadonlyMap<string, FileFacts>,
  languages: LanguageDescriptor[],
  aliasesFor?: (importerPath: string) => PathAliases | undefined,
  /** every discovered file path — asset imports (css, svg, …) resolve to
   * these silently instead of flagging RIE1401/RIE1402 (field report I14) */
  knownFiles?: ReadonlySet<string>,
): LinkResult {
  const extensions = languages.flatMap((l) => l.extensions);
  const resolved: ResolvedImport[] = [];
  const resolvedSpecifiers = new Set<string>();
  const diagnostics: Diagnostic[] = [];
  const seen = new Set<string>();

  const importerPaths = [...factsByPath.keys()].sort();
  for (const importerPath of importerPaths) {
    const facts = factsByPath.get(importerPath);
    if (!facts) continue;
    // the importer's governing table (nearest-ancestor tsconfig), fetched once
    const aliases = aliasesFor?.(importerPath);
    // re-exports are module dependencies too: they resolve like imports and
    // feed both the export-table chase and incremental dependents tracking
    const dependencySites = [
      ...facts.imports.map((imp) => ({
        specifier: imp.specifier,
        importKind: imp.importKind,
        span: imp.span,
      })),
      ...facts.reExports.map((reExport) => ({
        specifier: reExport.specifier,
        importKind: (reExport.names ? "named" : "namespace") as ImportKind,
        span: reExport.span,
      })),
    ];
    for (const site of dependencySites) {
      if (!isRelative(site.specifier)) {
        // non-relative: tsconfig aliases may still map it onto a module;
        // otherwise it's a package import, linked separately (packages.ts)
        const aliasCandidates = resolveAlias(site.specifier, aliases).flatMap((aliasBase) =>
          candidatesFor(aliasBase, extensions),
        );
        const aliasTarget = aliasCandidates.find((c) => factsByPath.has(c));
        if (aliasTarget === undefined) {
          // aliased asset import ("@/app/globals.css"): the file exists but
          // isn't an analyzed module — resolved for suppression, no edge
          const assetTarget = resolveAlias(site.specifier, aliases).find((c) =>
            knownFiles?.has(c),
          );
          if (assetTarget !== undefined) {
            resolvedSpecifiers.add(JSON.stringify([importerPath, site.specifier]));
          }
        }
        if (aliasTarget !== undefined) {
          resolvedSpecifiers.add(JSON.stringify([importerPath, site.specifier]));
          const key = JSON.stringify([importerPath, aliasTarget]);
          if (!seen.has(key)) {
            seen.add(key);
            resolved.push({
              importerPath,
              targetPath: aliasTarget,
              specifier: site.specifier,
              importKind: site.importKind,
            });
          }
        }
        continue;
      }
      const base = posix.normalize(posix.join(posix.dirname(importerPath), site.specifier));
      const target = candidatesFor(base, extensions).find((c) => factsByPath.has(c));
      if (target === undefined) {
        // relative asset import ("./styles.css"): a known file that isn't an
        // analyzed module is fine — no edge, but no false warning either
        if (knownFiles?.has(base) === true) continue;
        diagnostics.push({
          code: "RIE1401",
          severity: "warning",
          message: `Unresolved import "${site.specifier}" in ${importerPath}`,
          file: importerPath,
          span: site.span,
          hint: "The target file was not found among analyzed modules; no edge was recorded.",
        });
        continue;
      }
      const key = JSON.stringify([importerPath, target]);
      if (seen.has(key)) continue;
      seen.add(key);
      resolved.push({
        importerPath,
        targetPath: target,
        specifier: site.specifier,
        importKind: site.importKind,
      });
    }
  }

  return { resolved, resolvedSpecifiers, diagnostics };
}
