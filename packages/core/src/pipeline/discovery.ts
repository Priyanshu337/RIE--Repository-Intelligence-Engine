/**
 * Stage ① — Repository discovery (docs/06-Pipeline/RepositoryDiscovery.md):
 * recursive walk with gitignore-semantic excludes (field report I5), pooled
 * content hashing, POSIX paths, deterministic ordering. Patterns (defaults,
 * .rieignore via `loadRieignore`, config excludes) are full gitignore syntax
 * matched by the `ignore` package; every visited directory's `.gitignore` is
 * honored too unless respectGitignore is false. Layering: hard segments,
 * then defaults+user (later rules win, so `!out/` re-includes a default),
 * then .gitignore — a .rieignore negation overrides .gitignore.
 */
import { createHash } from "node:crypto";
import type { Dirent } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Diagnostic } from "@ri-engine/rie-contracts";
import ignore, { type Ignore } from "ignore";
import { mapWithConcurrency } from "./pool.js";
import {
  createIgnoreMatcher,
  DEFAULT_IGNORE_PATTERNS,
  HARD_EXCLUDED_SEGMENTS,
} from "./rieignore.js";

export interface DiscoveredFile {
  /** repo-relative, POSIX — the identity source for File nodes */
  path: string;
  size: number;
  contentHash: string;
}

export interface DiscoveryResult {
  files: DiscoveredFile[];
  diagnostics: Diagnostic[];
  /** exclusions per matched user pattern this walk — feeds matched-nothing feedback */
  excludedByPattern: ReadonlyMap<string, number>;
  /** root-rebased gitignore lines collected during the walk (watcher parity, cache key) */
  gitignorePatterns: string[];
}

/**
 * The full default-excluded name set — retained for matched-nothing feedback
 * ("your pattern duplicates a default") and API compatibility. Matching runs
 * through DEFAULT_IGNORE_PATTERNS / HARD_EXCLUDED_SEGMENTS in rieignore.ts.
 */
export const EXCLUDED_DIRS: ReadonlySet<string> = new Set([
  ...HARD_EXCLUDED_SEGMENTS,
  ...DEFAULT_IGNORE_PATTERNS.filter((p) => p.endsWith("/") && !p.includes("*")).map((p) =>
    p.slice(0, -1),
  ),
]);

export const EXCLUDED_FILES: ReadonlySet<string> = new Set([".DS_Store"]);

const HASH_CONCURRENCY = 8;

/** single-pattern matchers, memoized per patterns array (attribution is per candidate) */
const perPatternCache = new WeakMap<readonly string[], Array<{ pattern: string; ig: Ignore }>>();

function perPatternMatchers(patterns: readonly string[]): Array<{ pattern: string; ig: Ignore }> {
  let matchers = perPatternCache.get(patterns);
  if (!matchers) {
    matchers = patterns
      .filter((p) => !p.startsWith("!"))
      .map((pattern) => ({ pattern, ig: ignore({ ignoreCase: false }).add(pattern) }));
    perPatternCache.set(patterns, matchers);
  }
  return matchers;
}

/**
 * First user pattern (gitignore syntax, negations skipped) matching `path` —
 * so callers can attribute exclusions (RIE1005 matched-nothing feedback).
 */
export function matchExcludePattern(path: string, patterns: readonly string[]): string | undefined {
  for (const { pattern, ig } of perPatternMatchers(patterns)) {
    if (ig.ignores(path)) return pattern;
  }
  return undefined;
}

export function matchesExclude(path: string, patterns: readonly string[]): boolean {
  return matchExcludePattern(path, patterns) !== undefined;
}

/** matcher memo for the repeated-call predicate below (watcher fires per event) */
let lastPredicateKey: string | undefined;
let lastPredicateMatcher: ((rel: string, isDir?: boolean) => boolean) | undefined;

/**
 * The single exclusion predicate shared by discovery and the serve watcher
 * (spec: filter parity). `exclude` carries the merged root-relative gitignore
 * lines (defaults are always applied). `rel` is repo-relative POSIX.
 */
export function isExcludedPath(rel: string, exclude: readonly string[] = []): boolean {
  const key = exclude.join("\n");
  if (lastPredicateMatcher === undefined || key !== lastPredicateKey) {
    lastPredicateKey = key;
    lastPredicateMatcher = createIgnoreMatcher({ rieignorePatterns: exclude });
  }
  return lastPredicateMatcher(rel);
}

/** rebase one gitignore line from `dirRel` (POSIX, "" = root) onto the root */
function rebaseGitignoreLine(line: string, dirRel: string): string {
  if (dirRel === "") return line;
  const negated = line.startsWith("!");
  const raw = negated ? line.slice(1) : line;
  const slashIdx = raw.indexOf("/");
  const anyDepth = raw.startsWith("**/") || slashIdx === -1 || slashIdx === raw.length - 1;
  const body = raw.startsWith("/") ? raw.slice(1) : raw;
  const rebased = anyDepth ? `${dirRel}/**/${raw}` : `${dirRel}/${body}`;
  return negated ? `!${rebased}` : rebased;
}

export interface DiscoverOptions {
  /** read .gitignore files during the walk (default true — field report I5) */
  respectGitignore?: boolean;
}

export async function discoverFiles(
  root: string,
  exclude: readonly string[] = [],
  opts: DiscoverOptions = {},
): Promise<DiscoveryResult> {
  const candidates: Array<{ abs: string; rel: string }> = [];
  const diagnostics: Diagnostic[] = [];
  const excludedByPattern = new Map<string, number>();
  const gitignorePatterns: string[] = [];
  const respectGitignore = opts.respectGitignore !== false;

  // layered decision (mirrors createIgnoreMatcher, but the gitignore layer
  // grows during the walk as nested .gitignore files are found)
  const userIg = ignore({ ignoreCase: false })
    .add([...DEFAULT_IGNORE_PATTERNS])
    .add([...exclude]);
  const gitIg = ignore({ ignoreCase: false });
  const isIgnored = (rel: string, isDir: boolean): boolean => {
    const testPath = isDir ? `${rel}/` : rel;
    const user = userIg.test(testPath);
    if (user.ignored) return true;
    if (user.unignored) return false;
    return gitIg.test(testPath).ignored;
  };
  const attribute = (rel: string, isDir: boolean): void => {
    const hit = matchExcludePattern(isDir ? `${rel}/` : rel, exclude);
    if (hit !== undefined) excludedByPattern.set(hit, (excludedByPattern.get(hit) ?? 0) + 1);
  };

  async function readDirGitignore(dirAbs: string, dirRel: string): Promise<void> {
    let content: string;
    try {
      content = await readFile(join(dirAbs, ".gitignore"), "utf8");
    } catch {
      return; // missing file is the common case, not an error
    }
    for (const rawLine of content.split("\n")) {
      const line = rawLine.trim();
      if (line === "" || line.startsWith("#")) continue;
      const rebased = rebaseGitignoreLine(line, dirRel);
      gitignorePatterns.push(rebased);
      gitIg.add(rebased);
    }
  }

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
    if (respectGitignore) await readDirGitignore(dirAbs, dirRel);

    const sorted = [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of sorted) {
      const rel = dirRel === "" ? entry.name : `${dirRel}/${entry.name}`;
      // symlinks are never followed — repo-escape guard (13-Operations/Security.md)
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        // gitignore semantics: an ignored directory is pruned whole (a
        // negation cannot re-include below it, exactly like git)
        if (HARD_EXCLUDED_SEGMENTS.has(entry.name)) continue;
        if (isIgnored(rel, true)) {
          attribute(rel, true);
          continue;
        }
        await walk(join(dirAbs, entry.name), rel);
        continue;
      }
      if (!entry.isFile()) continue;
      if (EXCLUDED_FILES.has(entry.name)) continue;
      if (isIgnored(rel, false)) {
        attribute(rel, false);
        continue;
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
  return { files, diagnostics, excludedByPattern, gitignorePatterns };
}
