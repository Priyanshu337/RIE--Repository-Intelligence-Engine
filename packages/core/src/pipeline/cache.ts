/**
 * Content-addressed FileFacts cache + run manifest (ADR-009,
 * docs/13-Operations/Caching.md). A facts entry is keyed by
 * H(contentHash, languageId, grammarVersion, stage version) — any input
 * change misses naturally, so stale reuse is structurally impossible.
 * Every read is fail-soft: a missing/corrupt cache degrades to a cold
 * parse, never a wrong result.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { FileFacts } from "@priyanshu-dev0104/rie-contracts";

/**
 * Bump when FileFacts extraction semantics change — invalidates all cached
 * facts. "3": chunked parse input (dogfooding Issue 1) — 32–65K files could
 * previously cache silently-truncated "partial" facts under an unchanged
 * content hash, so they must all re-parse once.
 */
export const FACTS_STAGE_VERSION = "3";

export interface ManifestFileEntry {
  contentHash: string;
  factsKey: string;
}

interface CacheManifest {
  versionKey: string;
  files: Record<string, ManifestFileEntry>;
}

export function factsKeyOf(
  contentHash: string,
  languageId: string,
  grammarVersion: string,
): string {
  return createHash("sha256")
    .update(JSON.stringify([contentHash, languageId, grammarVersion, FACTS_STAGE_VERSION]))
    .digest("hex");
}

export class FactsCache {
  readonly #dir: string;
  readonly #versionKey: string;
  readonly #hadValidManifest: boolean;

  private constructor(dir: string, versionKey: string, hadValidManifest: boolean) {
    this.#dir = dir;
    this.#versionKey = versionKey;
    this.#hadValidManifest = hadValidManifest;
  }

  static async open(dir: string, versionKey: string): Promise<FactsCache> {
    let hadValidManifest = false;
    try {
      const manifest = JSON.parse(
        await readFile(join(dir, "manifest.json"), "utf8"),
      ) as CacheManifest;
      hadValidManifest = manifest.versionKey === versionKey && typeof manifest.files === "object";
    } catch {
      // no manifest or unparsable — cold start
    }
    return new FactsCache(dir, versionKey, hadValidManifest);
  }

  /** a compatible previous run exists — this scan counts as incremental */
  get hadValidManifest(): boolean {
    return this.#hadValidManifest;
  }

  #factsPath(key: string): string {
    return join(this.#dir, "facts", key.slice(0, 2), `${key}.json`);
  }

  async readFacts(key: string): Promise<FileFacts | undefined> {
    if (!this.#hadValidManifest) return undefined;
    try {
      const parsed = JSON.parse(await readFile(this.#factsPath(key), "utf8")) as FileFacts;
      if (typeof parsed?.path === "string" && Array.isArray(parsed.symbols)) return parsed;
    } catch {
      // missing/corrupt entry — treated as a miss
    }
    return undefined;
  }

  async writeFacts(key: string, facts: FileFacts): Promise<void> {
    try {
      const path = this.#factsPath(key);
      await mkdir(join(this.#dir, "facts", key.slice(0, 2)), { recursive: true });
      await writeFile(path, JSON.stringify(facts), "utf8");
    } catch {
      // cache writes are best-effort — a failed write only costs a future re-parse
    }
  }

  async writeManifest(files: Record<string, ManifestFileEntry>): Promise<void> {
    try {
      await mkdir(this.#dir, { recursive: true });
      const manifest: CacheManifest = { versionKey: this.#versionKey, files };
      await writeFile(join(this.#dir, "manifest.json"), JSON.stringify(manifest), "utf8");
    } catch {
      // best-effort — next run is cold
    }
  }
}
