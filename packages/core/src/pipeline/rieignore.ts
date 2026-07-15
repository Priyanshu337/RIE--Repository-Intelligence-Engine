/**
 * .rieignore v2 (docs/06-Pipeline/RepositoryDiscovery.md §.rieignore,
 * ADR-014-Rieignore-Anchoring-and-Ancestor-Loading — matcher superseded
 * 2026-07-15, field report I5): patterns are FULL gitignore syntax including
 * negation and mid-path wildcards, matched by the `ignore` package. A line's
 * anchoring follows gitignore's slash rule exactly. Every `<dir>/.rieignore`
 * from the scan root up to and including the nearest ancestor containing a
 * `.git` entry (dir or file) is consulted, depth-capped; without a `.git`
 * boundary only the scan root's own file is read. Ancestor patterns are
 * rebased onto the scan root — anchored patterns outside it are dropped (one
 * info when a pattern would cover the entire root). RIE1003 is now emitted
 * only for degenerate lines ("/", "!"); its old negation/wildcard meaning is
 * retired but the code stays reserved. Missing files are not errors.
 */
import { readFile, stat } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import type { Diagnostic } from "@ri-engine/rie-contracts";
import ignore from "ignore";

export const MAX_RIEIGNORE_ANCESTOR_DEPTH = 32;

export interface RieignoreSource {
  /** absolute path of the consulted file — for watchers */
  sourcePath: string;
  /** scan-root-relative POSIX display path — for diagnostics (e.g. "../../.rieignore") */
  displayPath: string;
  /** successfully parsed (pre-rebase) pattern count — drives the matched-nothing hint */
  patternCount: number;
  /** rebased, scan-root-relative patterns this file contributed (may be empty) */
  patterns: string[];
}

export interface RieignoreResult {
  patterns: string[];
  diagnostics: Diagnostic[];
  sources: RieignoreSource[];
}

/**
 * Directory names excluded unconditionally — not even a negation re-includes
 * them. Everything else in the default set is a soft pattern a user can
 * `!re-include` from .rieignore.
 */
export const HARD_EXCLUDED_SEGMENTS: ReadonlySet<string> = new Set([
  "node_modules",
  ".git",
  ".rie",
]);

/**
 * Soft default excludes, gitignore syntax (field report I5). `out/` and
 * `build/` are safe as defaults now that negation gives users the escape
 * hatch the old additive-only matcher lacked.
 */
export const DEFAULT_IGNORE_PATTERNS: readonly string[] = [
  ".turbo/",
  "dist/",
  "coverage/",
  // framework build output
  ".next/",
  ".nuxt/",
  ".svelte-kit/",
  ".output/",
  ".vercel/",
  "out/",
  "build/",
  // Python caches / virtualenvs
  "__pycache__/",
  ".venv/",
  "venv/",
  ".pytest_cache/",
  ".mypy_cache/",
  // other tools' output and misc junk
  "graphify-out/",
  ".cache/",
  "*.tsbuildinfo",
  ".DS_Store",
];

export type IgnoreMatcher = (relPosixPath: string, isDir?: boolean) => boolean;

/**
 * Layered gitignore-semantic matcher (field report I5):
 *   1. hard segments — always ignored, never re-includable;
 *   2. defaults + rieignore/config patterns (one instance, later rules win,
 *      so `!out/` in .rieignore re-includes the `out/` default);
 *   3. .gitignore patterns — consulted only when layer 2 made no explicit
 *      decision, so a .rieignore negation overrides .gitignore.
 */
export function createIgnoreMatcher(opts: {
  rieignorePatterns?: readonly string[];
  gitignorePatterns?: readonly string[];
  defaults?: boolean;
}): IgnoreMatcher {
  const userIg = ignore({ ignoreCase: false });
  if (opts.defaults !== false) userIg.add([...DEFAULT_IGNORE_PATTERNS]);
  userIg.add([...(opts.rieignorePatterns ?? [])]);
  const gitIg = ignore({ ignoreCase: false }).add([...(opts.gitignorePatterns ?? [])]);

  return (relPosixPath, isDir = false) => {
    if (relPosixPath === "" || relPosixPath === ".") return false;
    const segments = relPosixPath.split("/");
    if (segments.some((s) => HARD_EXCLUDED_SEGMENTS.has(s))) return true;
    // dir-only patterns ("vendor/") require the trailing slash to match a dir
    const testPath = isDir ? `${relPosixPath}/` : relPosixPath;
    const user = userIg.test(testPath);
    if (user.ignored) return true;
    if (user.unignored) return false; // explicit ! re-include beats .gitignore
    return gitIg.test(testPath).ignored;
  };
}

export function parseRieignore(
  content: string,
  opts: { sourceLabel?: string } = {},
): Pick<RieignoreResult, "patterns" | "diagnostics"> {
  const label = opts.sourceLabel ?? ".rieignore";
  const patterns: string[] = [];
  const diagnostics: Diagnostic[] = [];

  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = (lines[i] as string).trim();
    if (line === "" || line.startsWith("#")) continue;
    // full gitignore syntax passes through; only degenerate lines are rejected
    const body = line.startsWith("!") ? line.slice(1) : line;
    if (body === "" || body === "/" || body.replaceAll("/", "") === "") {
      diagnostics.push({
        code: "RIE1003",
        severity: "warning",
        message: `${label}:${i + 1}: unsupported pattern "${line}"`,
        file: label,
        hint: "patterns follow gitignore syntax (negation and wildcards included); a bare slash matches nothing",
      });
      continue;
    }
    patterns.push(line);
  }
  return { patterns, diagnostics };
}

/**
 * Rebase a declaring-dir-relative pattern list onto the scan root.
 * `prefix` is the POSIX path from the declaring dir down to the scan root
 * ("" when they coincide). Anchored patterns outside the root are dropped;
 * subtree patterns covering the entire root land in `coversRoot`.
 */
export function rebaseRieignorePatterns(
  patterns: readonly string[],
  prefix: string,
): { patterns: string[]; coversRoot: string[] } {
  if (prefix === "") return { patterns: [...patterns], coversRoot: [] };
  const kept: string[] = [];
  const coversRoot: string[] = [];
  for (const pattern of patterns) {
    const negated = pattern.startsWith("!");
    const raw = negated ? pattern.slice(1) : pattern;
    // gitignore slash rule: no slash before the final char → any depth below
    // the declaring dir, which includes any depth below the scan root
    const slashIdx = raw.indexOf("/");
    const anyDepth =
      raw.startsWith("**/") || slashIdx === -1 || slashIdx === raw.length - 1;
    if (anyDepth) {
      kept.push(pattern);
      continue;
    }
    // anchored to the declaring (ancestor) dir: leading "/" strips
    const body = raw.startsWith("/") ? raw.slice(1) : raw;
    const bodyNoDir = body.endsWith("/**")
      ? body.slice(0, -3)
      : body.endsWith("/")
        ? body.slice(0, -1)
        : body;
    if (bodyNoDir === prefix || prefix.startsWith(`${bodyNoDir}/`)) {
      // pattern covers the scan root itself; a negation covering the root is
      // a no-op there, so only positive patterns are reported
      if (!negated) coversRoot.push(pattern);
      continue;
    }
    if (body.startsWith(`${prefix}/`)) {
      kept.push(`${negated ? "!" : ""}/${body.slice(prefix.length + 1)}`);
    }
    // otherwise: anchored outside the scan root — dropped silently
  }
  return { patterns: kept, coversRoot };
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Directories whose `.rieignore` a scan of `root` consults, nearest-first:
 * the scan root up to and including the nearest ancestor containing a
 * `.git` entry (dir or file — worktrees), depth-capped. No boundary within
 * the cap → the scan root only (prevents surprise $HOME-level ignores and
 * keeps fixture-based tests hermetic).
 */
export async function rieignoreSearchDirs(root: string): Promise<string[]> {
  const rootAbs = resolve(root);
  let boundary: string | undefined;
  let dir = rootAbs;
  for (let depth = 0; depth <= MAX_RIEIGNORE_ANCESTOR_DEPTH; depth++) {
    if (await pathExists(join(dir, ".git"))) {
      boundary = dir;
      break;
    }
    const parent = dirname(dir);
    if (parent === dir) break; // filesystem root
    dir = parent;
  }
  if (boundary === undefined) return [rootAbs];
  const dirs: string[] = [];
  for (let d = rootAbs; ; d = dirname(d)) {
    dirs.push(d);
    if (d === boundary) break;
  }
  return dirs;
}

export async function loadRieignore(root: string): Promise<RieignoreResult> {
  const rootAbs = resolve(root);
  const patterns: string[] = [];
  const diagnostics: Diagnostic[] = [];
  const sources: RieignoreSource[] = [];

  // farthest-first: gitignore semantics are last-rule-wins, so the NEAREST
  // file's patterns must land last to override ancestor rules (e.g. a local
  // `!keep/` negating a repo-root `keep/`). Sources stay nearest-first below.
  for (const dir of (await rieignoreSearchDirs(rootAbs)).reverse()) {
    const sourcePath = join(dir, ".rieignore");
    let content: string;
    try {
      content = await readFile(sourcePath, "utf8");
    } catch {
      continue; // missing file is not an error
    }
    const displayPath =
      dir === rootAbs ? ".rieignore" : relative(rootAbs, sourcePath).split(sep).join("/");
    const parsed = parseRieignore(content, { sourceLabel: displayPath });
    diagnostics.push(...parsed.diagnostics);

    const prefix = relative(dir, rootAbs).split(sep).join("/");
    const rebased = rebaseRieignorePatterns(parsed.patterns, prefix);
    for (const covered of rebased.coversRoot) {
      diagnostics.push({
        code: "RIE1006",
        severity: "info",
        message: `${displayPath}: pattern "${covered}" would exclude the entire scan root — ignored`,
        file: displayPath,
      });
    }
    patterns.push(...rebased.patterns);
    sources.push({
      sourcePath,
      displayPath,
      patternCount: parsed.patterns.length,
      patterns: rebased.patterns,
    });
  }
  sources.reverse(); // provenance reads nearest-first
  return { patterns, diagnostics, sources };
}
