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
import type { Diagnostic } from "@rie/contracts";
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
}

export const EXCLUDED_DIRS: ReadonlySet<string> = new Set([
  "node_modules",
  ".git",
  ".rie",
  ".turbo",
  "dist",
  "coverage",
]);

export const EXCLUDED_FILES: ReadonlySet<string> = new Set([".DS_Store"]);

const HASH_CONCURRENCY = 8;

// Minimal exclude matcher — three pattern forms: directory-prefix globs
// ("vendor" + slash + double-star), extension globs (double-star + "/*.ext"),
// and exact repo-relative paths. Full glob semantics are a V1-hardening item.
export function matchesExclude(path: string, patterns: readonly string[]): boolean {
  for (const pattern of patterns) {
    if (pattern.endsWith("/**")) {
      const prefix = pattern.slice(0, -3);
      if (path === prefix || path.startsWith(`${prefix}/`)) return true;
    } else if (pattern.startsWith("**/*.")) {
      if (path.endsWith(pattern.slice(4))) return true;
    } else if (pattern === path) {
      return true;
    }
  }
  return false;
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
        if (!EXCLUDED_DIRS.has(entry.name)) await walk(join(dirAbs, entry.name), rel);
        continue;
      }
      if (!entry.isFile() || EXCLUDED_FILES.has(entry.name)) continue;
      if (exclude.length > 0 && matchesExclude(rel, exclude)) continue;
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
  return { files, diagnostics };
}
