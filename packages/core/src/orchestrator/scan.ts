/**
 * The `rie scan` orchestrator — M1 walking skeleton with the real pipeline
 * (docs/09-Implementation/DevelopmentPlan.md Phase 1): discovery →
 * classification → language detection → per-file analysis (injected
 * LanguageAnalyzers) → cross-file linking → graph build → optional persist
 * through an injected GraphStore. Core depends only on contracts; concrete
 * stores/languages are composed at the edge (ModuleBoundaries.md).
 */
import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  computeGraphHash,
  type Diagnostic,
  type Edge,
  type FileFacts,
  GRAPH_SCHEMA_VERSION,
  type GraphDelta,
  type GraphStore,
  type LanguageAnalyzer,
  type LanguageDescriptor,
  type Node,
  type RunReport,
} from "@ri-engine/rie-contracts";
import { type BuildFileInput, buildGraph } from "../pipeline/build.js";
import { FACTS_STAGE_VERSION, FactsCache, factsKeyOf } from "../pipeline/cache.js";
import { classifyFile, detectLanguage } from "../pipeline/classification.js";
import { diffGraphs, dumpStoreGraph, incrementalDelta } from "../pipeline/diff.js";
import { discoverFiles, EXCLUDED_DIRS } from "../pipeline/discovery.js";
import { createProgress } from "../pipeline/progress.js";
import { linkImports } from "../pipeline/link.js";
import { linkPackages, type ManifestInfo } from "../pipeline/packages.js";
import { mapWithConcurrency } from "../pipeline/pool.js";
import { loadRieignore } from "../pipeline/rieignore.js";
import { linkSemantics } from "../pipeline/semantics.js";
import {
  aliasesForPath,
  buildTsconfigIndex,
  hashTsconfigIndex,
  type TsconfigReader,
} from "../pipeline/tsconfig.js";

export interface ScanOptions {
  /** path to the repository root to scan */
  path: string;
  /** language adapters to analyze with (composition root injects these) */
  languages?: LanguageDescriptor[];
  /** already-open store to persist into; the scan applies a structural diff */
  store?: GraphStore;
  /** per-file analysis concurrency (parallel == serial is a tested invariant) */
  concurrency?: number;
  /** facts-cache directory (ADR-009); omit to disable caching entirely */
  cacheDir?: string;
  /** ignore cached facts (cold rebuild) while still refreshing the cache */
  force?: boolean;
  /** discovery exclude patterns (gitignore syntax) — analysis-affecting, in the cache key; .rieignore patterns are merged in additively */
  exclude?: string[];
  /** honor .gitignore files during discovery (default true — field report I5) */
  respectGitignore?: boolean;
}

export interface ScanResult {
  graph: { nodes: Node[]; edges: Edge[] };
  report: RunReport;
  /** merged excludes actually applied (.rieignore ∪ config ∪ collected .gitignore) — watcher filter parity */
  effectiveExclude: string[];
}

const ENGINE_VERSION = "0.0.0";
const DEFAULT_CONCURRENCY = 8;

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** Parse every discovered package.json — workspace names + declared dep ranges. */
async function readManifests(root: string, files: BuildFileInput[]): Promise<ManifestInfo[]> {
  const manifests: ManifestInfo[] = [];
  for (const file of files) {
    if (!file.path.endsWith("package.json")) continue;
    if (file.path !== "package.json" && !file.path.endsWith("/package.json")) continue;
    try {
      const parsed = JSON.parse(await readFile(join(root, file.path), "utf8")) as {
        name?: unknown;
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
        peerDependencies?: Record<string, string>;
        optionalDependencies?: Record<string, string>;
      };
      manifests.push({
        path: file.path,
        ...(typeof parsed.name === "string" && parsed.name !== "" ? { name: parsed.name } : {}),
        dependencies: {
          ...parsed.optionalDependencies,
          ...parsed.peerDependencies,
          ...parsed.devDependencies,
          ...parsed.dependencies,
        },
      });
    } catch {
      // unparsable manifest — classification already recorded the file; nothing to link
    }
  }
  return manifests;
}

/**
 * Manifest-derived repository identity. Deliberately NOT the directory
 * basename: identity must come from repository *content* so the same repo
 * scanned from any location yields the same graph (determinism TG-1 —
 * locked by the two-copies property test). Repos without a manifest get a
 * stable placeholder; richer identity sources (git remote) are M2+.
 */
async function repositoryName(root: string): Promise<string> {
  try {
    const manifest = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as {
      name?: unknown;
    };
    if (typeof manifest.name === "string" && manifest.name !== "") return manifest.name;
  } catch {
    // no manifest or unparsable — fall through to the placeholder
  }
  return "repository";
}

export async function runScan(options: ScanOptions): Promise<ScanResult> {
  // performance.now() feeds only report timing metadata, never graph
  // content, so it doesn't compromise the core's determinism guarantee
  // (docs/12-Engineering-Standards/CodingStandards.md).
  const start = performance.now();
  const timingsMs: Record<string, number> = {};
  const diagnostics: Diagnostic[] = [];
  const languages = options.languages ?? [];

  let nodes: Node[] = [];
  let edges: Edge[] = [];
  let discovered = 0;
  let parsed = 0;
  let effectiveExclude: string[] = [];
  let prunedFiles = 0;
  let prunedNodes = 0;
  let analyzed = 0;
  let incremental = false;
  let reanalyzed: string[] = [];

  const ok = await pathExists(options.path);
  if (!ok) {
    diagnostics.push({
      code: "RIE1001",
      severity: "error",
      message: `Path not found or not readable: ${options.path}`,
      hint: "Check the path passed to `rie scan` exists and is readable.",
    });
  } else {
    // .rieignore (incl. rebased ancestor files, v1.1) merges into the
    // effective exclude set — used for both discovery and the cache
    // versionKey, so editing any consulted .rieignore invalidates correctly
    // (exclude is analysis-affecting, ADR-009). rieignore-first so
    // first-match attribution credits .rieignore over identical config
    // patterns; exclusion and the sorted versionKey are order-independent.
    const rieignore = await loadRieignore(options.path);
    diagnostics.push(...rieignore.diagnostics);
    const exclude = [...rieignore.patterns, ...(options.exclude ?? [])];
    effectiveExclude = exclude;

    // ① discovery
    let stageStart = performance.now();
    const discovery = await discoverFiles(options.path, exclude, {
      ...(options.respectGitignore !== undefined
        ? { respectGitignore: options.respectGitignore }
        : {}),
    });
    diagnostics.push(...discovery.diagnostics);
    discovered = discovery.files.length;
    effectiveExclude = [...exclude, ...discovery.gitignorePatterns];
    timingsMs.discovery = performance.now() - stageStart;

    // matched-nothing feedback (RIE1005): a consulted .rieignore whose
    // patterns excluded zero files is indistinguishable from a working one —
    // exactly the silent failure the dogfooding report hit. Patterns naming
    // an already-default-excluded dir count as satisfied.
    for (const source of rieignore.sources) {
      if (source.patternCount === 0) continue;
      let excludedCount = 0;
      let coveredByDefaults = false;
      let allNegations = true;
      for (const pattern of source.patterns) {
        excludedCount += discovery.excludedByPattern.get(pattern) ?? 0;
        if (!pattern.startsWith("!")) allNegations = false;
        // a pattern naming an already-default-excluded dir counts as satisfied
        const bare = pattern.replace(/^(\*\*\/|\/)/, "").replace(/(\/\*\*|\/)$/, "");
        if (EXCLUDED_DIRS.has(bare)) coveredByDefaults = true;
      }
      if (allNegations) continue; // re-include-only files legitimately exclude nothing
      if (excludedCount === 0 && !coveredByDefaults) {
        diagnostics.push({
          code: "RIE1005",
          severity: "info",
          message: `${source.displayPath}: ${source.patternCount} pattern(s) excluded no files in this scan`,
          file: source.displayPath,
          hint: "Anchored patterns are relative to the file's own directory; slash-less names match at any depth. Built-in defaults may already cover the target.",
        });
      }
    }

    // per-directory tsconfig alias index (nearest-ancestor governs; extends
    // chains may point outside the scan root — read tolerantly). Resolved
    // BEFORE the cache opens: its hash joins the versionKey, since an
    // alias-only edit must invalidate or the incremental store-delta path
    // would keep stale import edges owned by unchanged files.
    const readTsconfig: TsconfigReader = async (rel) => {
      try {
        return await readFile(join(options.path, rel), "utf8");
      } catch {
        return undefined;
      }
    };
    const tsconfigIndex = await buildTsconfigIndex(discovery.files, readTsconfig);

    // ②–⑥ classification + detection + per-file analysis (cache-aware)
    stageStart = performance.now();
    const analyzers = new Map<string, LanguageAnalyzer>();
    const analyzerFor = (language: LanguageDescriptor): LanguageAnalyzer => {
      let analyzer = analyzers.get(language.id);
      if (!analyzer) {
        analyzer = language.createAnalyzer();
        analyzers.set(language.id, analyzer);
      }
      return analyzer;
    };

    const versionKey = JSON.stringify([
      ENGINE_VERSION,
      GRAPH_SCHEMA_VERSION,
      FACTS_STAGE_VERSION,
      languages.map((l) => `${l.id}@${l.grammarVersion}`).sort(),
      [...exclude].sort(),
      // .gitignore is analysis-affecting too: an ignore edit must invalidate
      [...discovery.gitignorePatterns].sort(),
      hashTsconfigIndex(tsconfigIndex),
    ]);
    const cache = options.cacheDir
      ? await FactsCache.open(options.cacheDir, versionKey)
      : undefined;
    incremental = (cache?.hadValidManifest ?? false) && options.force !== true;

    type AnalyzedFile = BuildFileInput & {
      crashDiagnostic?: Diagnostic;
      fromCache?: boolean;
      factsKey?: string;
    };
    // long-scan feedback (field report I7): silent under 2s, then a live line
    const progress = createProgress({ label: "scanning", total: discovery.files.length });
    const buildFiles = await mapWithConcurrency(
      discovery.files,
      options.concurrency ?? DEFAULT_CONCURRENCY,
      async (file): Promise<AnalyzedFile> => {
        progress.tick();
        const kind = classifyFile(file.path, languages);
        const language = kind === "source" ? detectLanguage(file.path, languages) : undefined;
        if (!language) return { ...file, kind };

        const factsKey = factsKeyOf(file.contentHash, language.id, language.grammarVersion);
        if (cache && options.force !== true) {
          const cached = await cache.readFacts(factsKey);
          if (cached) {
            return {
              ...file,
              kind,
              languageId: language.id,
              facts: cached,
              fromCache: true,
              factsKey,
            };
          }
        }
        try {
          const text = await readFile(join(options.path, file.path), "utf8");
          const facts = analyzerFor(language).extractFacts(text, file.path);
          if (cache) await cache.writeFacts(factsKey, facts);
          return { ...file, kind, languageId: language.id, facts, factsKey };
        } catch (error) {
          // fail-soft belt: an analyzer crash skips the file, never the run (P8)
          return {
            ...file,
            kind,
            languageId: language.id,
            crashDiagnostic: {
              code: "RIE1302",
              severity: "error",
              message: `Analyzer failed on ${file.path}: ${error instanceof Error ? error.message : String(error)}`,
              file: file.path,
              hint: "The file was skipped; the rest of the scan continued.",
            },
          };
        }
      },
    );
    progress.done();
    // per-file diagnostics merged in deterministic (sorted-path) order,
    // regardless of analysis completion order
    const factsByPath = new Map<string, FileFacts>();
    for (const file of buildFiles) {
      if (file.crashDiagnostic) diagnostics.push(file.crashDiagnostic);
      if (file.facts) {
        factsByPath.set(file.path, file.facts);
        diagnostics.push(...file.facts.diagnostics);
      }
    }
    // parsed = freshly analyzed this run; cached facts are hits, not parses
    parsed = buildFiles.filter((f) => f.facts && !f.fromCache).length;
    analyzed = factsByPath.size;
    // reanalyzed = paths whose analysis actually ran this scan — fresh parses
    // plus crash-attempted files (never cached, retried every run); presenters
    // use it to tell fresh diagnostics from cache replays
    reanalyzed = buildFiles
      .filter((f) => (f.facts !== undefined && f.fromCache !== true) || f.crashDiagnostic)
      .map((f) => f.path)
      .sort();
    timingsMs.analyze = performance.now() - stageStart;

    // ⑦ cross-file linking: modules (relative + tsconfig aliases), packages,
    // then symbol-level semantics
    stageStart = performance.now();
    const linked = linkImports(
      factsByPath,
      languages,
      (importer) => aliasesForPath(tsconfigIndex, importer),
      new Set(discovery.files.map((f) => f.path)),
    );
    diagnostics.push(...linked.diagnostics);
    const manifests = await readManifests(options.path, buildFiles);
    const packaged = linkPackages(factsByPath, manifests, linked.resolvedSpecifiers);
    diagnostics.push(...packaged.diagnostics);
    const semantics = linkSemantics(factsByPath, linked.resolved);
    diagnostics.push(...semantics.diagnostics);
    timingsMs.link = performance.now() - stageStart;

    // ⑧ graph build
    stageStart = performance.now();
    const built = buildGraph({
      repositoryName: await repositoryName(options.path),
      vcs: (await pathExists(join(options.path, ".git"))) ? "git" : "none",
      files: buildFiles,
      links: linked.resolved,
      packages: packaged.packages,
      packageImports: packaged.imports,
      semanticLinks: semantics.links,
    });
    nodes = built.nodes;
    edges = built.edges;
    timingsMs.build = performance.now() - stageStart;

    if (options.store) {
      // delta ∝ change: on incremental runs, items owned by unchanged files
      // are skipped by determinism (no content comparison needed); otherwise
      // a full structural diff against the store. Either way the final store
      // state equals a cold scan's (incremental == cold, store-equivalence test).
      stageStart = performance.now();
      const unchangedFiles = new Set(
        buildFiles.filter((f) => f.facts !== undefined && f.fromCache === true).map((f) => f.path),
      );
      let delta: GraphDelta;
      if (incremental && unchangedFiles.size > 0 && options.store.dumpIds) {
        const oldIds = await options.store.dumpIds();
        delta = incrementalDelta({ nodes, edges }, oldIds, unchangedFiles);
      } else {
        const previous = await dumpStoreGraph(options.store);
        delta = diffGraphs(previous, { nodes, edges });
      }
      await options.store.applyDelta(delta);
      // prune visibility (field report I6): deletions are files that vanished
      // or became ignored — surface counts so rule changes are never silent
      prunedNodes = delta.deleteNodeIds.length;
      prunedFiles = delta.deleteNodeIds.filter((id) => id.startsWith("file:")).length;
      timingsMs.persist = performance.now() - stageStart;
    }

    if (cache) {
      const manifestFiles: Record<string, { contentHash: string; factsKey: string }> = {};
      for (const file of buildFiles) {
        if (file.factsKey !== undefined) {
          manifestFiles[file.path] = { contentHash: file.contentHash, factsKey: file.factsKey };
        }
      }
      await cache.writeManifest(manifestFiles);
    }
  }

  const hash = computeGraphHash(nodes, edges);
  timingsMs.total = performance.now() - start;

  const report: RunReport = {
    command: "scan",
    ok,
    graph: {
      nodes: nodes.length,
      edges: edges.length,
      hash,
      schemaVersion: GRAPH_SCHEMA_VERSION,
    },
    files: {
      discovered,
      parsed,
      // skipped = files no analyzer produced facts for (non-source, unknown
      // language, or crashed) — cached hits are analyzed, not skipped
      skipped: discovered - analyzed,
      ...(incremental ? { changed: parsed, reanalyzed } : {}),
    },
    prunedFiles,
    prunedNodes,
    timingsMs,
    diagnostics,
    engineVersion: ENGINE_VERSION,
    incremental,
  };

  return { graph: { nodes, edges }, report, effectiveExclude };
}
