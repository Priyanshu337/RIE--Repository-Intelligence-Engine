/**
 * Stage ② — File classification (docs/06-Pipeline/FileClassification.md),
 * M1 scope: name/extension signals. Content sniffing, generated-file and
 * vendor detection land in Phase 2.
 */
import type { FileKind, LanguageDescriptor } from "@ri-engine/rie-contracts";

const CONFIG_NAMES = new Set([
  "package.json",
  "pnpm-workspace.yaml",
  "tsconfig.json",
  ".gitignore",
  ".npmrc",
  ".editorconfig",
]);

const CONFIG_EXTS = new Set([".yaml", ".yml", ".toml", ".ini"]);
const DOC_EXTS = new Set([".md", ".mdx", ".txt", ".rst", ".adoc"]);
const DATA_EXTS = new Set([".json", ".csv", ".tsv", ".xml", ".jsonl"]);
const BINARY_EXTS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".pdf",
  ".zip",
  ".gz",
  ".tar",
  ".woff",
  ".woff2",
  ".ttf",
  ".node",
  ".wasm",
]);

function extOf(path: string): string {
  const base = path.slice(path.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot).toLowerCase() : "";
}

function baseOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

export function classifyFile(path: string, languages: LanguageDescriptor[]): FileKind {
  const base = baseOf(path);
  const ext = extOf(path);

  if (CONFIG_NAMES.has(base) || base.startsWith(".env")) {
    return "config";
  }
  // *.config.ts / *.config.js are real analyzable code — classifying them as
  // config made framework convention files (sentry.client.config.ts,
  // next.config.ts) unresolvable import targets (field report I14, RIE1401)
  if (detectLanguage(path, languages)) return "source";
  if (DOC_EXTS.has(ext) || base.startsWith("LICENSE") || base.startsWith("README")) return "doc";
  if (CONFIG_EXTS.has(ext)) return "config";
  if (DATA_EXTS.has(ext)) return "data";
  if (BINARY_EXTS.has(ext)) return "binary";
  // no "unknown" kind in the schema — unclassifiable files are opaque data
  return "data";
}

/** Stage ③ — Language detection (docs/06-Pipeline/LanguageDetection.md), extension/filename signals. */
export function detectLanguage(
  path: string,
  languages: LanguageDescriptor[],
): LanguageDescriptor | undefined {
  const base = baseOf(path);
  const ext = extOf(path);
  for (const language of languages) {
    if (language.filenames?.includes(base)) return language;
    if (ext !== "" && language.extensions.includes(ext)) return language;
  }
  return undefined;
}
