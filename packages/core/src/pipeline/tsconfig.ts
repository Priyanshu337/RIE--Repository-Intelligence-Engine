/**
 * tsconfig paths/baseUrl alias resolution (DevelopmentPlan.md Phase 2;
 * nested configs + `extends` chains: dogfooding 2026-07-11, Issue 4).
 * Configs are read tolerantly (JSONC: comments + trailing commas) and never
 * executed — static text only (Security.md). The nearest-ancestor
 * `tsconfig.json` governs a file wholesale (TS project semantics — no
 * fallthrough past `extends`); `extends` accepts relative string/array
 * targets (cycle-safe, depth-capped), which may live outside the scan root.
 * Pattern targets are pre-rebased to scan-root-relative paths at
 * construction: a config's `paths` resolve against the chain's effective
 * `baseUrl` (itself resolved relative to the config that declared it) or,
 * absent one, against the directory of the config declaring `paths`
 * (TS 4.1+). Unsupported: bare-package/absolute/directory `extends`,
 * project references.
 */
import { createHash } from "node:crypto";
import { posix } from "node:path";

export interface AliasPattern {
  /** text before the single `*` (the whole key for exact aliases) */
  prefix: string;
  /** text after the `*` ("" for exact aliases) */
  suffix: string;
  /** `true` when the pattern contains a `*` */
  wildcard: boolean;
  /** target templates, scan-root-relative, `*` substituted at resolve time */
  targets: string[];
}

export interface PathAliases {
  /** effective baseUrl, scan-root-relative — bare-specifier fallthrough only */
  baseUrl?: string;
  patterns: AliasPattern[];
}

/** raw alias-relevant fields of one tsconfig file */
export interface TsconfigFileRaw {
  extends?: string[];
  baseUrl?: string;
  paths?: Record<string, string[]>;
}

/** reads a scan-root-relative (possibly ../-escaping) path; undefined when unreadable */
export type TsconfigReader = (rootRelPath: string) => Promise<string | undefined>;

/** dir → resolved table; null = a governing config that yields no aliases */
export type TsconfigIndex = Map<string, PathAliases | null>;

const MAX_EXTENDS_DEPTH = 16;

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

export function parseTsconfigFile(jsonc: string): TsconfigFileRaw | undefined {
  let parsed: { extends?: unknown; compilerOptions?: { baseUrl?: unknown; paths?: unknown } };
  try {
    parsed = JSON.parse(stripJsonc(jsonc)) as typeof parsed;
  } catch {
    return undefined;
  }
  const raw: TsconfigFileRaw = {};
  if (typeof parsed.extends === "string") raw.extends = [parsed.extends];
  else if (Array.isArray(parsed.extends)) {
    raw.extends = parsed.extends.filter((e): e is string => typeof e === "string");
  }
  const options = parsed.compilerOptions;
  if (typeof options?.baseUrl === "string") raw.baseUrl = options.baseUrl;
  if (options?.paths !== null && typeof options?.paths === "object") {
    const paths: Record<string, string[]> = {};
    for (const [key, value] of Object.entries(options.paths as Record<string, unknown>)) {
      if (!Array.isArray(value)) continue;
      const targets = value.filter((t): t is string => typeof t === "string");
      if (targets.length > 0) paths[key] = targets;
    }
    if (Object.keys(paths).length > 0) raw.paths = paths;
  }
  return raw;
}

/** posix dirname with "" (not ".") for root-level paths */
function parentDir(path: string): string {
  const dir = posix.dirname(path);
  return dir === "." ? "" : dir;
}

interface LoadedConfig {
  dir: string;
  raw: TsconfigFileRaw;
}

/** flattens the extends chain parents-first; child last (child wins per-field) */
async function loadChain(
  configPath: string,
  read: TsconfigReader,
  visited: Set<string>,
  depth: number,
): Promise<LoadedConfig[]> {
  const normalized = posix.normalize(configPath);
  if (visited.has(normalized) || depth > MAX_EXTENDS_DEPTH) return [];
  visited.add(normalized);
  const text = await read(normalized);
  if (text === undefined) return [];
  const raw = parseTsconfigFile(text);
  if (raw === undefined) return [];
  const dir = parentDir(normalized);
  const chain: LoadedConfig[] = [];
  for (const target of raw.extends ?? []) {
    // only relative extends are supported — bare packages resolve into
    // node_modules and absolute paths escape the repo model; both skipped
    if (!target.startsWith("./") && !target.startsWith("../")) continue;
    const joined = posix.normalize(posix.join(dir === "" ? "." : dir, target));
    const withExt = joined.endsWith(".json") ? joined : `${joined}.json`;
    chain.push(...(await loadChain(withExt, read, visited, depth + 1)));
  }
  chain.push({ dir, raw });
  return chain;
}

function buildPatterns(paths: Record<string, string[]>, joinBase: string): AliasPattern[] {
  const base = joinBase === "" ? "." : joinBase;
  const patterns: AliasPattern[] = [];
  for (const [key, targets] of Object.entries(paths)) {
    const star = key.indexOf("*");
    patterns.push({
      prefix: star === -1 ? key : key.slice(0, star),
      suffix: star === -1 ? "" : key.slice(star + 1),
      wildcard: star !== -1,
      targets: targets.map((t) => posix.normalize(posix.join(base, t))),
    });
  }
  // longest matched prefix wins (TS module resolution semantics)
  patterns.sort((a, b) => b.prefix.length - a.prefix.length);
  return patterns;
}

/** per-field merge over the flattened chain, then pre-rebased pattern construction */
function tableFromChain(chain: LoadedConfig[]): PathAliases | null {
  let effectiveBase: string | undefined;
  let pathsValue: Record<string, string[]> | undefined;
  let pathsDeclaringDir = "";
  for (const { dir, raw } of chain) {
    if (raw.baseUrl !== undefined) {
      // a baseUrl resolves relative to the config that declared it
      effectiveBase = posix.normalize(posix.join(dir === "" ? "." : dir, raw.baseUrl));
    }
    if (raw.paths !== undefined) {
      // `paths` overrides wholesale (TS semantics), remembering its declarer
      pathsValue = raw.paths;
      pathsDeclaringDir = dir;
    }
  }
  if (effectiveBase === undefined && pathsValue === undefined) return null;
  const patterns = buildPatterns(pathsValue ?? {}, effectiveBase ?? pathsDeclaringDir);
  return { ...(effectiveBase !== undefined ? { baseUrl: effectiveBase } : {}), patterns };
}

/** resolves one config (with its extends chain) into a scan-root-relative table */
export async function resolveTsconfigAliases(
  configPath: string,
  read: TsconfigReader,
): Promise<PathAliases | null> {
  const chain = await loadChain(configPath, read, new Set(), 0);
  return tableFromChain(chain);
}

/** single root config, no extends — kept for API stability and simple callers */
export function parseTsconfigAliases(jsonc: string): PathAliases | undefined {
  const raw = parseTsconfigFile(jsonc);
  if (raw === undefined) return undefined;
  return tableFromChain([{ dir: "", raw }]) ?? undefined;
}

/** dir → resolved table for every discovered tsconfig.json (node_modules never discovered) */
export async function buildTsconfigIndex(
  files: ReadonlyArray<{ path: string }>,
  read: TsconfigReader,
): Promise<TsconfigIndex> {
  const index: TsconfigIndex = new Map();
  for (const file of files) {
    if (posix.basename(file.path) !== "tsconfig.json") continue;
    index.set(parentDir(file.path), await resolveTsconfigAliases(file.path, read));
  }
  return index;
}

/** nearest-ancestor governing table; null tables stop the walk (no fallthrough) */
export function aliasesForPath(index: TsconfigIndex, filePath: string): PathAliases | undefined {
  let dir = parentDir(filePath);
  for (;;) {
    if (index.has(dir)) return index.get(dir) ?? undefined;
    if (dir === "") return undefined;
    dir = parentDir(dir);
  }
}

/** stable content hash of the resolved index — joins the cache versionKey */
export function hashTsconfigIndex(index: TsconfigIndex): string {
  const entries = [...index.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([dir, aliases]) => [
      dir,
      aliases === null
        ? null
        : {
            baseUrl: aliases.baseUrl ?? null,
            patterns: aliases.patterns.map((p) => ({
              prefix: p.prefix,
              suffix: p.suffix,
              wildcard: p.wildcard,
              targets: p.targets,
            })),
          },
    ]);
  return createHash("sha256").update(JSON.stringify(entries)).digest("hex");
}

/** repo-relative candidate base paths for a non-relative specifier */
export function resolveAlias(specifier: string, aliases: PathAliases | undefined): string[] {
  if (!aliases) return [];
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
        // targets are pre-rebased — substitution is the only work left
        candidates.push(...pattern.targets.map((t) => posix.normalize(t.replace("*", star))));
        break; // first (longest-prefix) matching pattern wins
      }
    } else if (specifier === pattern.prefix) {
      candidates.push(...pattern.targets);
      break;
    }
  }
  // baseUrl catches plain non-relative specifiers after paths (TS semantics)
  const base = aliases.baseUrl;
  if (base !== undefined) {
    candidates.push(posix.normalize(base === "." ? specifier : posix.join(base, specifier)));
  }
  return candidates;
}
