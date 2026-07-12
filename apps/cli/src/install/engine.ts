/**
 * The installer engine (ADR-013, AssistantIntegrations.md): interprets
 * Platform Descriptors under three ownership modes —
 *   rie-file:         files RIE fully owns (create/replace/delete)
 *   marker-block:     shared files touched ONLY between rie:begin/rie:end
 *   structured-merge: JSON settings, RIE-namespaced entries only
 * Installs are idempotent; uninstalls restore pre-install bytes (files not
 * ending in a newline gain one — the single documented normalization).
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  INTEGRATION_TEMPLATES_VERSION,
  type InstallScope,
  type PlatformDescriptor,
  type PlatformFile,
} from "@priyanshu-dev0104/rie-contracts";
import { type MergeSpec, mergeSpecFor, renderTemplate } from "./templates.js";

export interface InstallDirs {
  project: string;
  global: string;
}

export type SurfaceStatus = "ok" | "missing" | "stale" | "tampered";

export interface SurfaceReport {
  platform: string;
  path: string;
  ownership: PlatformFile["ownership"];
  status: SurfaceStatus;
}

/** markers are comment-appropriate per file type (AssistantIntegrations.md) */
interface MarkerStyle {
  open: string;
  close: string;
}

function markerStyleFor(path: string): MarkerStyle {
  if (path.endsWith(".toml") || path.endsWith(".sh") || path.endsWith(".cfg")) {
    return { open: "# ", close: "" };
  }
  return { open: "<!-- ", close: " -->" };
}

function markerBegin(platform: string, style: MarkerStyle): string {
  return `${style.open}rie:begin ${INTEGRATION_TEMPLATES_VERSION} platform=${platform}${style.close}`;
}

function markerEnd(style: MarkerStyle): string {
  return `${style.open}rie:end${style.close}`;
}

function markerBlock(platform: string, body: string, style: MarkerStyle): string {
  return `${markerBegin(platform, style)}\n${body.trimEnd()}\n${markerEnd(style)}`;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** any rie block for this platform, tolerating older template versions */
function findBlock(
  text: string,
  platform: string,
  style: MarkerStyle,
): { start: number; end: number } | undefined {
  const pattern = new RegExp(
    `${escapeRegExp(style.open)}rie:begin \\S+ platform=${platform}${escapeRegExp(style.close)}[\\s\\S]*?${escapeRegExp(markerEnd(style))}`,
  );
  const match = pattern.exec(text);
  if (!match) return undefined;
  return { start: match.index, end: match.index + match[0].length };
}

function targetPath(
  file: PlatformFile,
  scope: InstallScope,
  dirs: InstallDirs,
): string | undefined {
  const rel = file.target[scope];
  return rel === undefined
    ? undefined
    : join(scope === "project" ? dirs.project : dirs.global, rel);
}

async function readIfExists(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return undefined;
  }
}

function withMarkerInstalled(
  existing: string | undefined,
  platform: string,
  body: string,
  style: MarkerStyle,
): string {
  const block = markerBlock(platform, body, style);
  if (existing === undefined || existing === "") return `${block}\n`;
  const found = findBlock(existing, platform, style);
  if (found) {
    return `${existing.slice(0, found.start)}${block}${existing.slice(found.end)}`;
  }
  const base = existing.endsWith("\n") ? existing : `${existing}\n`;
  return `${base}\n${block}\n`;
}

function withMarkerRemoved(
  existing: string,
  platform: string,
  style: MarkerStyle,
): string | undefined {
  const found = findBlock(existing, platform, style);
  if (!found) return existing;
  let head = existing.slice(0, found.start);
  let tail = existing.slice(found.end);
  if (tail.startsWith("\n")) tail = tail.slice(1);
  // strip the separator blank line the installer added
  if (head.endsWith("\n\n")) head = head.slice(0, -1);
  const result = head + tail;
  return result.trim() === "" ? undefined : result;
}

type JsonObject = Record<string, unknown>;

function parseJsonFile(existing: string | undefined): JsonObject {
  if (existing === undefined || existing.trim() === "") return {};
  return JSON.parse(existing) as JsonObject;
}

function deepEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function getAtPath(root: JsonObject, path: string[]): unknown {
  let current: unknown = root;
  for (const key of path) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as JsonObject)[key];
  }
  return current;
}

/** immutable deep-set/remove along an object path; array leaves append/remove by deep-equality */
function withMergeInstalled(root: JsonObject, spec: MergeSpec): JsonObject {
  const set = (node: JsonObject, path: string[]): JsonObject => {
    const [head, ...rest] = path as [string, ...string[]];
    if (rest.length === 0) {
      if (spec.array) {
        const current = Array.isArray(node[head]) ? (node[head] as unknown[]) : [];
        if (current.some((item) => deepEqual(item, spec.value))) return node;
        return { ...node, [head]: [...current, spec.value] };
      }
      return { ...node, [head]: spec.value };
    }
    const child =
      node[head] !== null && typeof node[head] === "object" && !Array.isArray(node[head])
        ? (node[head] as JsonObject)
        : {};
    return { ...node, [head]: set(child, rest) };
  };
  return set(root, spec.path);
}

function withMergeRemoved(root: JsonObject, spec: MergeSpec): JsonObject | undefined {
  const remove = (node: JsonObject, path: string[]): JsonObject => {
    const [head, ...rest] = path as [string, ...string[]];
    const next: JsonObject = { ...node };
    if (rest.length === 0) {
      if (spec.array && Array.isArray(next[head])) {
        const filtered = (next[head] as unknown[]).filter((item) => !deepEqual(item, spec.value));
        if (filtered.length === 0) delete next[head];
        else next[head] = filtered;
      } else if (!spec.array) {
        delete next[head];
      }
      return next;
    }
    if (next[head] === null || typeof next[head] !== "object" || Array.isArray(next[head])) {
      return next;
    }
    const child = remove(next[head] as JsonObject, rest);
    if (Object.keys(child).length === 0) delete next[head];
    else next[head] = child;
    return next;
  };
  const result = remove(root, spec.path);
  return Object.keys(result).length === 0 ? undefined : result;
}

/** the RIE entry's presence/fidelity at its path — drives --check */
function mergeStatus(root: JsonObject, spec: MergeSpec): SurfaceStatus {
  const leaf = getAtPath(root, spec.path);
  if (spec.array) {
    if (!Array.isArray(leaf)) return "missing";
    return leaf.some((item) => deepEqual(item, spec.value)) ? "ok" : "missing";
  }
  if (leaf === undefined) return "missing";
  return deepEqual(leaf, spec.value) ? "ok" : "tampered";
}

export interface PlannedWrite {
  path: string;
  ownership: PlatformFile["ownership"];
  /** undefined content = delete the file */
  content: string | undefined;
  action: "create" | "update" | "unchanged" | "delete";
}

export async function planInstall(
  descriptor: PlatformDescriptor,
  scope: InstallScope,
  dirs: InstallDirs,
): Promise<PlannedWrite[]> {
  const writes: PlannedWrite[] = [];
  for (const file of descriptor.files) {
    const path = targetPath(file, scope, dirs);
    if (path === undefined) continue;
    const existing = await readIfExists(path);

    let content: string;
    if (file.ownership === "rie-file") {
      content = renderTemplate(file.templateId);
    } else if (file.ownership === "marker-block") {
      content = withMarkerInstalled(
        existing,
        descriptor.id,
        renderTemplate(file.templateId),
        markerStyleFor(path),
      );
    } else {
      const spec = mergeSpecFor(file.templateId);
      content = `${JSON.stringify(withMergeInstalled(parseJsonFile(existing), spec), null, 2)}\n`;
    }

    writes.push({
      path,
      ownership: file.ownership,
      content,
      action: existing === undefined ? "create" : existing === content ? "unchanged" : "update",
    });
  }
  return writes;
}

export async function planUninstall(
  descriptor: PlatformDescriptor,
  scope: InstallScope,
  dirs: InstallDirs,
): Promise<PlannedWrite[]> {
  const writes: PlannedWrite[] = [];
  for (const file of descriptor.files) {
    const path = targetPath(file, scope, dirs);
    if (path === undefined) continue;
    const existing = await readIfExists(path);
    if (existing === undefined) continue;

    if (file.ownership === "rie-file") {
      writes.push({ path, ownership: file.ownership, content: undefined, action: "delete" });
      continue;
    }
    if (file.ownership === "marker-block") {
      const next = withMarkerRemoved(existing, descriptor.id, markerStyleFor(path));
      if (next === existing) continue; // no block of ours present
      writes.push({
        path,
        ownership: file.ownership,
        content: next,
        action: next === undefined ? "delete" : "update",
      });
      continue;
    }
    const next = withMergeRemoved(parseJsonFile(existing), mergeSpecFor(file.templateId));
    const serialized = next === undefined ? undefined : `${JSON.stringify(next, null, 2)}\n`;
    if (serialized === existing) continue;
    writes.push({
      path,
      ownership: file.ownership,
      content: serialized,
      action: serialized === undefined ? "delete" : "update",
    });
  }
  return writes;
}

export async function applyWrites(writes: PlannedWrite[]): Promise<void> {
  for (const write of writes) {
    if (write.action === "unchanged") continue;
    if (write.content === undefined) {
      await unlink(write.path).catch(() => {});
      // best-effort cleanup of directories the install created
      await rm(dirname(write.path), { recursive: false, force: false }).catch(() => {});
      continue;
    }
    await mkdir(dirname(write.path), { recursive: true });
    await writeFile(write.path, write.content, "utf8");
  }
}

/** drift detection (`rie install --check`) — RIE4001 missing / RIE4002 stale / RIE4003 tampered */
export async function checkPlatform(
  descriptor: PlatformDescriptor,
  scope: InstallScope,
  dirs: InstallDirs,
): Promise<SurfaceReport[]> {
  const reports: SurfaceReport[] = [];
  for (const file of descriptor.files) {
    const path = targetPath(file, scope, dirs);
    if (path === undefined) continue;
    const existing = await readIfExists(path);
    const report = (status: SurfaceStatus): SurfaceReport => ({
      platform: descriptor.id,
      path,
      ownership: file.ownership,
      status,
    });

    if (file.ownership === "rie-file") {
      if (existing === undefined) reports.push(report("missing"));
      else if (existing === renderTemplate(file.templateId)) reports.push(report("ok"));
      else reports.push(report("tampered"));
      continue;
    }
    if (file.ownership === "marker-block") {
      const style = markerStyleFor(path);
      if (existing === undefined || !findBlock(existing, descriptor.id, style)) {
        reports.push(report("missing"));
        continue;
      }
      const expected = markerBlock(descriptor.id, renderTemplate(file.templateId), style);
      const found = findBlock(existing, descriptor.id, style) as { start: number; end: number };
      const actual = existing.slice(found.start, found.end);
      if (actual === expected) reports.push(report("ok"));
      else if (actual.startsWith(markerBegin(descriptor.id, style)))
        reports.push(report("tampered"));
      else reports.push(report("stale"));
      continue;
    }
    // structured-merge
    if (existing === undefined) {
      reports.push(report("missing"));
      continue;
    }
    try {
      reports.push(report(mergeStatus(parseJsonFile(existing), mergeSpecFor(file.templateId))));
    } catch {
      reports.push(report("tampered"));
    }
  }
  return reports;
}

export async function isInstalled(
  descriptor: PlatformDescriptor,
  scope: InstallScope,
  dirs: InstallDirs,
): Promise<boolean> {
  if (descriptor.files.length === 0) return false; // print-only platforms
  const reports = await checkPlatform(descriptor, scope, dirs);
  return reports.length > 0 && reports.every((r) => r.status === "ok");
}

export function surfaceExists(path: string): boolean {
  return existsSync(path);
}
