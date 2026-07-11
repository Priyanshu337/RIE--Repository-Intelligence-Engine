/**
 * tsconfig paths/baseUrl alias resolution (DevelopmentPlan.md Phase 2).
 * The root tsconfig.json is read tolerantly (JSONC: comments + trailing
 * commas) and never executed — static text only (Security.md). M2 scope:
 * the repository-root tsconfig; per-package tsconfigs and `extends` chains
 * are an M3 follow-up.
 */
import { posix } from "node:path";

export interface AliasPattern {
  /** text before the single `*` (the whole key for exact aliases) */
  prefix: string;
  /** text after the `*` ("" for exact aliases) */
  suffix: string;
  /** `true` when the pattern contains a `*` */
  wildcard: boolean;
  /** target templates, `*` substituted with the matched segment */
  targets: string[];
}

export interface PathAliases {
  baseUrl?: string;
  patterns: AliasPattern[];
}

/** string-aware JSONC cleanup: pass 1 strips comments, pass 2 trailing commas */
function stripJsonc(text: string): string {
  // pass 1 — comments
  let stage = "";
  let inString = false;
  let inLine = false;
  let inBlock = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string;
    const next = text[i + 1];
    if (inLine) {
      if (ch === "\n") {
        inLine = false;
        stage += ch;
      }
      continue;
    }
    if (inBlock) {
      if (ch === "*" && next === "/") {
        inBlock = false;
        i++;
      }
      continue;
    }
    if (inString) {
      stage += ch;
      if (ch === "\\") {
        stage += next ?? "";
        i++;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      stage += ch;
      continue;
    }
    if (ch === "/" && next === "/") {
      inLine = true;
      i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlock = true;
      i++;
      continue;
    }
    stage += ch;
  }

  // pass 2 — trailing commas (comments are already gone)
  let out = "";
  inString = false;
  for (let i = 0; i < stage.length; i++) {
    const ch = stage[i] as string;
    if (inString) {
      out += ch;
      if (ch === "\\") {
        out += stage[i + 1] ?? "";
        i++;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === ",") {
      let j = i + 1;
      while (j < stage.length && /\s/.test(stage[j] as string)) j++;
      if (stage[j] === "}" || stage[j] === "]") continue;
    }
    out += ch;
  }
  return out;
}

export function parseTsconfigAliases(jsonc: string): PathAliases | undefined {
  let parsed: { compilerOptions?: { baseUrl?: unknown; paths?: unknown } };
  try {
    parsed = JSON.parse(stripJsonc(jsonc)) as typeof parsed;
  } catch {
    return undefined;
  }
  const options = parsed.compilerOptions;
  const baseUrl = typeof options?.baseUrl === "string" ? options.baseUrl : undefined;
  const paths =
    options?.paths !== null && typeof options?.paths === "object"
      ? (options.paths as Record<string, unknown>)
      : undefined;

  const patterns: AliasPattern[] = [];
  for (const [key, value] of Object.entries(paths ?? {})) {
    if (!Array.isArray(value)) continue;
    const targets = value.filter((t): t is string => typeof t === "string");
    if (targets.length === 0) continue;
    const star = key.indexOf("*");
    patterns.push({
      prefix: star === -1 ? key : key.slice(0, star),
      suffix: star === -1 ? "" : key.slice(star + 1),
      wildcard: star !== -1,
      targets,
    });
  }
  // longest matched prefix wins (TS module resolution semantics)
  patterns.sort((a, b) => b.prefix.length - a.prefix.length);

  if (baseUrl === undefined && patterns.length === 0) return undefined;
  return { ...(baseUrl !== undefined ? { baseUrl } : {}), patterns };
}

/** repo-relative candidate base paths for a non-relative specifier */
export function resolveAlias(specifier: string, aliases: PathAliases | undefined): string[] {
  if (!aliases) return [];
  const base = aliases.baseUrl === undefined ? undefined : posix.normalize(aliases.baseUrl);
  const rebase = (target: string): string =>
    posix.normalize(base === undefined || base === "." ? target : posix.join(base, target));

  const candidates: string[] = [];
  for (const pattern of aliases.patterns) {
    if (pattern.wildcard) {
      if (
        specifier.length >= pattern.prefix.length + pattern.suffix.length &&
        specifier.startsWith(pattern.prefix) &&
        specifier.endsWith(pattern.suffix)
      ) {
        const star = specifier.slice(
          pattern.prefix.length,
          specifier.length - pattern.suffix.length,
        );
        candidates.push(...pattern.targets.map((t) => rebase(t.replace("*", star))));
        break; // first (longest-prefix) matching pattern wins
      }
    } else if (specifier === pattern.prefix) {
      candidates.push(...pattern.targets.map(rebase));
      break;
    }
  }
  // baseUrl catches plain non-relative specifiers after paths (TS semantics)
  if (base !== undefined) {
    candidates.push(rebase(specifier));
  }
  return candidates;
}
