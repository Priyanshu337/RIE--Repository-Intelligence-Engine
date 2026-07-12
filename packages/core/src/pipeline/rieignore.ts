/**
 * .rieignore v1.1 (docs/06-Pipeline/RepositoryDiscovery.md §.rieignore,
 * ADR-014-Rieignore-Anchoring-and-Ancestor-Loading). Anchoring follows
 * gitignore's slash rule: a line containing "/" anywhere except the final
 * character is anchored to its declaring file's directory (a leading "/"
 * anchors and is stripped); slash-less lines match at ANY depth below it.
 * Every `<dir>/.rieignore` from the scan root up to and including the
 * nearest ancestor containing a `.git` entry (dir or file) is consulted,
 * depth-capped; without a `.git` boundary only the scan root's own file is
 * read. Ancestor patterns are rebased onto the scan root — anchored
 * patterns outside it are dropped (one info when a pattern would cover the
 * entire root). Negation and mid-path wildcards stay unsupported (RIE1003
 * warn-and-skip). Missing files are not errors.
 */
import { readFile, stat } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import type { Diagnostic } from "@priyanshu-dev0104/rie-contracts";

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

const UNSUPPORTED_HINT =
  "v1.1 supports: name (any depth), /anchored/paths, *.ext, and **/name/** — " +
  "negation and mid-path wildcards are not implemented; see docs/06-Pipeline/RepositoryDiscovery.md.";

export function parseRieignore(
  content: string,
  opts: { sourceLabel?: string } = {},
): Pick<RieignoreResult, "patterns" | "diagnostics"> {
  const label = opts.sourceLabel ?? ".rieignore";
  const patterns: string[] = [];
  const diagnostics: Diagnostic[] = [];

  const unsupported = (line: string, lineNo: number): void => {
    diagnostics.push({
      code: "RIE1003",
      severity: "warning",
      message: `${label}:${lineNo}: unsupported pattern "${line}"`,
      file: label,
      hint: UNSUPPORTED_HINT,
    });
  };

  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = (lines[i] as string).trim();
    if (line === "" || line.startsWith("#")) continue;
    if (line.startsWith("!")) {
      unsupported(line, i + 1);
      continue;
    }

    // explicit **/-prefixed forms
    if (line.startsWith("**/")) {
      if (line.startsWith("**/*.") && !line.slice(5).includes("*")) {
        patterns.push(line); // **/*.ext
        continue;
      }
      const inner = line.endsWith("/**")
        ? line.slice(3, -3)
        : line.endsWith("/")
          ? line.slice(3, -1)
          : undefined;
      if (inner !== undefined && inner !== "" && !inner.includes("*") && !inner.includes("/")) {
        patterns.push(`**/${inner}/**`); // **/name/** or **/name/
        continue;
      }
      unsupported(line, i + 1);
      continue;
    }

    if (line.includes("*")) {
      if (line.startsWith("*.") && !line.slice(2).includes("*")) {
        patterns.push(`**/${line}`); // *.ext
        continue;
      }
      if (line.endsWith("/**") && !line.slice(0, -3).includes("*")) {
        // anchored subtree glob (leading "/" anchors and is stripped)
        const body = line.startsWith("/") ? line.slice(1) : line;
        if (body !== "/**") {
          patterns.push(body);
          continue;
        }
      }
      unsupported(line, i + 1);
      continue;
    }

    // no wildcard: gitignore slash rule decides anchoring
    const body = line.endsWith("/") ? line.slice(0, -1) : line;
    if (body === "" || body === "/") {
      unsupported(line, i + 1);
      continue;
    }
    if (!body.includes("/")) {
      patterns.push(`**/${body}/**`); // slash-less → any depth
      continue;
    }
    const anchored = body.startsWith("/") ? body.slice(1) : body;
    if (anchored === "") {
      unsupported(line, i + 1);
      continue;
    }
    patterns.push(line.endsWith("/") ? `${anchored}/**` : anchored);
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
    // any-depth forms apply below the ancestor, which includes below the root
    if (pattern.startsWith("**/")) {
      kept.push(pattern);
      continue;
    }
    if (pattern.endsWith("/**")) {
      const body = pattern.slice(0, -3);
      if (body === prefix || prefix.startsWith(`${body}/`)) {
        coversRoot.push(pattern);
        continue;
      }
      if (body.startsWith(`${prefix}/`)) {
        kept.push(`${body.slice(prefix.length + 1)}/**`);
      }
      continue; // outside the scan root — dropped silently
    }
    // exact path
    if (pattern.startsWith(`${prefix}/`)) {
      kept.push(pattern.slice(prefix.length + 1));
    }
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

  for (const dir of await rieignoreSearchDirs(rootAbs)) {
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
  return { patterns, diagnostics, sources };
}
