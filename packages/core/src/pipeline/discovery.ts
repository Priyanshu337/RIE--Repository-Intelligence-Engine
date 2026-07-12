/**
 * Stage ① — Repository discovery (docs/06-Pipeline/RepositoryDiscovery.md),
 * M1/M2 scope: recursive walk with default excludes, pooled content hashing,
 * POSIX paths, deterministic ordering. .rieignore is consumed via `loadRieignore`
 * (rieignore.ts); .gitignore precedence and full glob semantics land with the Phase 2 polish.
 */
import { createHash } from "node:crypto";
import type { Dirent } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Diagnostic } from "@priyanshu-dev0104/rie-contracts";
import { mapWithConcurrency } from "./pool.js";

export interface DiscoveredFile {
  /** repo-relative, POSIX — the identity source for File nodes */
  path: string;
  size: number;
  contentHash: string;
}

export interface DiscoveryResult {
  files: DiscoveredFile[];
  diagnostics: Diagnostic[];
  /** exclusions per matched pattern this walk — feeds matched-nothing feedback */
  excludedByPattern: ReadonlyMap<string, number>;
}

// Shared verbatim by the walk (directory pruning) and isExcludedPath (watcher
// filter) — adding a name here updates both by construction. `out`/`build` are
// deliberately absent: they overlap with real source dirs and, with .rieignore
// being additive-only, a false default exclusion has no user escape hatch.
export const EXCLUDED_DIRS: ReadonlySet<string> = new Set([
  "node_modules",
  ".git",
  ".rie",
  ".turbo",
  "dist",
  "coverage",
  // framework build output (dogfooding 2026-07-11, Issue 2)
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".output",
  ".vercel",
  // Python caches / virtualenvs
  "__pycache__",
  ".venv",
  "venv",
  ".pytest_cache",
  ".mypy_cache",
]);

export const EXCLUDED_FILES: ReadonlySet<string> = new Set([".DS_Store"]);

const HASH_CONCURRENCY = 8;

// Minimal exclude matcher — four pattern forms: any-depth segment globs
// ("**/name/**", matching the bare name and any path containing it as a
// segment), directory-prefix globs ("vendor/**"), extension globs
// ("**/*.ext"), and exact repo-relative paths. Full glob semantics are a
// V1-hardening item. Returns the first matching pattern so callers can
// attribute exclusions (RIE1005 matched-nothing feedback).
export function matchExcludePattern(path: string, patterns: readonly string[]): string | undefined {
  for (const pattern of patterns) {
    // checked before the generic "/**" suffix branch, which would otherwise
    // mis-read "**/name" as a literal prefix and never match
    if (pattern.startsWith("**/") && pattern.endsWith("/**")) {
      const name = pattern.slice(3, -3);
      if (name !== "" && !name.includes("*") && !name.includes("/")) {
        if (path.split("/").includes(name)) return pattern;
      }
      continue;
    }
    if (pattern.endsWith("/**")) {
      const prefix = pattern.slice(0, -3);
      if (path === prefix || path.startsWith(`${prefix}/`)) return pattern;
    } else if (pattern.startsWith("**/*.")) {
      if (path.endsWith(pattern.slice(4))) return pattern;
    } else if (pattern === path) {
      return pattern;
    }
  }
  return undefined;
}

export function matchesExclude(path: string, patterns: readonly string[]): boolean {
  return matchExcludePattern(path, patterns) !== undefined;
}

/**
 * The single exclusion predicate shared by discovery and the serve
 * watcher (spec: filter parity). True when any path segment is an
 * excluded directory, the basename is an excluded file, or a pattern
 * matches. `rel` is repo-relative POSIX.
 */
export function isExcludedPath(rel: string, exclude: readonly string[] = []): boolean {
  const segments = rel.split("/");
  const basename = segments[segments.length - 1] as string;
  if (segments.some((segment) => EXCLUDED_DIRS.has(segment))) return true;
  if (EXCLUDED_FILES.has(basename)) return true;
  return exclude.length > 0 && matchesExclude(rel, exclude);
}

export async function discoverFiles(
  root: string,
  exclude: readonly string[] = [],
): Promise<DiscoveryResult> {
  const candidates: Array<{ abs: string; rel: string }> = [];
  const diagnostics: Diagnostic[] = [];
  const excludedByPattern = new Map<string, number>();

  // phase 1: walk the tree (cheap, serial — ordering comes from the final sort)
  async function walk(dirAbs: string, dirRel: string): Promise<void> {
    let entries: Dirent[];
    try {
      entries = await readdir(dirAbs, { withFileTypes: true });
    } catch (error) {
      diagnostics.push({
        code: "RIE1002",
        severity: "warning",
        message: `Cannot read directory: ${dirRel || "."} (${error instanceof Error ? error.message : String(error)})`,
        ...(dirRel !== "" ? { file: dirRel } : {}),
      });
      return;
    }

    const sorted = [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of sorted) {
      const rel = dirRel === "" ? entry.name : `${dirRel}/${entry.name}`;
      // symlinks are never followed — repo-escape guard (13-Operations/Security.md)
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        // dir pruning stays a bare-name check: pattern-pruning a directory
        // (e.g. an extension glob matching a dir literally named "x.gen.ts")
        // would drop descendants the watcher's per-file predicate keeps —
        // the exact parity bug the shared predicate exists to prevent
        if (!EXCLUDED_DIRS.has(entry.name)) await walk(join(dirAbs, entry.name), rel);
        continue;
      }
      // same predicate the serve watcher applies to events (filter parity):
      // isExcludedPath(rel, exclude) ≡ defaults check + pattern check below
      if (!entry.isFile() || isExcludedPath(rel)) continue;
      if (exclude.length > 0) {
        const hit = matchExcludePattern(rel, exclude);
        if (hit !== undefined) {
          excludedByPattern.set(hit, (excludedByPattern.get(hit) ?? 0) + 1);
          continue;
        }
      }
      candidates.push({ abs: join(dirAbs, entry.name), rel });
    }
  }

  await walk(root, "");

  // phase 2: content hashing in a bounded pool (IO-parallel); results and
  // diagnostics are index-addressed so their order stays deterministic
  const hashed = await mapWithConcurrency(
    candidates,
    HASH_CONCURRENCY,
    async (candidate): Promise<{ file?: DiscoveredFile; diagnostic?: Diagnostic }> => {
      try {
        const bytes = await readFile(candidate.abs);
        return {
          file: {
            path: candidate.rel,
            size: bytes.byteLength,
            contentHash: createHash("sha256").update(bytes).digest("hex"),
          },
        };
      } catch (error) {
        return {
          diagnostic: {
            code: "RIE1004",
            severity: "warning",
            message: `Cannot read file: ${candidate.rel} (${error instanceof Error ? error.message : String(error)})`,
            file: candidate.rel,
          },
        };
      }
    },
  );

  const files: DiscoveredFile[] = [];
  for (const result of hashed) {
    if (result.file) files.push(result.file);
    if (result.diagnostic) diagnostics.push(result.diagnostic);
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { files, diagnostics, excludedByPattern };
}
