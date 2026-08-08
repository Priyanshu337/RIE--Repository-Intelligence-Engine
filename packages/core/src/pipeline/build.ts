/**
 * Stage ⑧ — Graph build (docs/06-Pipeline/GraphBuilder.md): facts → typed
 * nodes/edges with canonical IDs (contracts ids.ts — the single formula
 * source, never hand-derived). Output is sorted by id: deterministic
 * serialization is part of the contract (golden files, graph hash).
 */
import {
  deriveEdgeId,
  deriveNodeId,
  type Edge,
  type FileFacts,
  type FileKind,
  GRAPH_SCHEMA_VERSION,
  type Node,
  type SymbolFact,
} from "@ri-engine/rie-contracts";
import type { ResolvedImport } from "./link.js";
import type { PackageImport, PackageInfo } from "./packages.js";
import type { SemanticLink } from "./semantics.js";

export interface BuildFileInput {
  path: string;
  size: number;
  contentHash: string;
  kind: FileKind;
  languageId?: string;
  facts?: FileFacts;
}

export interface BuildInput {
  repositoryName: string;
  vcs: "git" | "none";
  files: BuildFileInput[];
  links: ResolvedImport[];
  packages?: PackageInfo[];
  packageImports?: PackageImport[];
  semanticLinks?: SemanticLink[];
}

/** the one ID formula call site for symbols built from facts */
function symbolIdOf(modulePath: string, symbol: SymbolFact): string {
  return deriveNodeId({
    label: "Symbol",
    moduleId: modulePath,
    qualifiedName: symbol.qualifiedName,
    kind: symbol.kind,
    ...(symbol.disambiguator !== undefined ? { disambiguator: symbol.disambiguator } : {}),
  });
}

export interface BuiltGraph {
  nodes: Node[];
  edges: Edge[];
}

function baseOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

function extOf(path: string): string {
  const base = baseOf(path);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot) : "";
}

function ancestorDirs(path: string): string[] {
  const dirs: string[] = [];
  let slash = path.indexOf("/");
  while (slash !== -1) {
    dirs.push(path.slice(0, slash));
    slash = path.indexOf("/", slash + 1);
  }
  return dirs;
}

function byId<T extends { id: string }>(a: T, b: T): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** items must already be sorted by id — duplicates are adjacent, checked in O(n). */
function assertUniqueIds(items: Array<{ id: string }>, what: string): void {
  for (let i = 1; i < items.length; i++) {
    if (items[i - 1]?.id === items[i]?.id) {
      throw new Error(
        `graph build produced duplicate ${what} id "${items[i]?.id}" — ID derivation bug`,
      );
    }
  }
}

export function buildGraph(input: BuildInput): BuiltGraph {
  const nodes: Node[] = [];
  const edges: Edge[] = [];

  const repoId = deriveNodeId({ label: "Repository", name: input.repositoryName });
  const languages = [
    ...new Set(
      input.files
        .map((f) => f.facts?.languageId ?? f.languageId)
        .filter((l): l is string => l !== undefined),
    ),
  ].sort();
  nodes.push({
    id: repoId,
    label: "Repository",
    name: input.repositoryName,
    props: {
      name: input.repositoryName,
      vcs: input.vcs,
      schemaVersion: GRAPH_SCHEMA_VERSION,
      languages,
    },
  });

  // Directory nodes + Repository→Directory→Directory containment
  const dirs = new Set<string>();
  for (const file of input.files) {
    for (const dir of ancestorDirs(file.path)) dirs.add(dir);
  }
  for (const dir of [...dirs].sort()) {
    const dirId = deriveNodeId({ label: "Directory", path: dir });
    nodes.push({ id: dirId, label: "Directory", name: baseOf(dir), props: { path: dir } });
    const parent = dir.includes("/") ? dir.slice(0, dir.lastIndexOf("/")) : undefined;
    const parentId =
      parent === undefined ? repoId : deriveNodeId({ label: "Directory", path: parent });
    edges.push({
      id: deriveEdgeId({ type: "CONTAINS", src: parentId, dst: dirId }),
      type: "CONTAINS",
      src: parentId,
      dst: dirId,
    });
  }

  for (const file of input.files) {
    const fileId = deriveNodeId({ label: "File", path: file.path });
    nodes.push({
      id: fileId,
      label: "File",
      kind: file.kind,
      name: baseOf(file.path),
      ...(file.facts !== undefined || file.languageId !== undefined
        ? { lang: file.facts?.languageId ?? file.languageId }
        : {}),
      props: {
        path: file.path,
        ext: extOf(file.path),
        contentHash: file.contentHash,
        size: file.size,
        ...(file.facts !== undefined
          ? { loc: file.facts.loc, parseStatus: file.facts.parseStatus }
          : {}),
      },
    });

    // containment: parent Directory → File, or Repository → File at the root
    // (root-level files have no Directory parent; the Repository is the container)
    const parentDir = file.path.includes("/")
      ? file.path.slice(0, file.path.lastIndexOf("/"))
      : undefined;
    const parentId =
      parentDir === undefined ? repoId : deriveNodeId({ label: "Directory", path: parentDir });
    edges.push({
      id: deriveEdgeId({ type: "CONTAINS", src: parentId, dst: fileId }),
      type: "CONTAINS",
      src: parentId,
      dst: fileId,
    });

    const facts = file.facts;
    if (!facts) continue;

    const moduleId = deriveNodeId({ label: "Module", filePath: file.path });
    nodes.push({
      id: moduleId,
      label: "Module",
      name: file.path,
      lang: facts.languageId,
      props: { moduleId: file.path },
    });
    edges.push({
      id: deriveEdgeId({ type: "CONTAINS", src: fileId, dst: moduleId }),
      type: "CONTAINS",
      src: fileId,
      dst: moduleId,
      file_id: fileId,
    });

    // first declaration per qualified name anchors MEMBER_OF targets; ids are
    // derived once and reused (this loop dominates build time on big repos —
    // hot path is spread-free by design)
    const symbolIdByQName = new Map<string, string>();
    const symbolIds = new Array<string>(facts.symbols.length);
    for (let i = 0; i < facts.symbols.length; i++) {
      const symbol = facts.symbols[i];
      if (symbol === undefined) continue;
      const symbolId = symbolIdOf(file.path, symbol);
      symbolIds[i] = symbolId;
      if (!symbolIdByQName.has(symbol.qualifiedName)) {
        symbolIdByQName.set(symbol.qualifiedName, symbolId);
      }
      const props: Record<string, unknown> = {
        visibility: symbol.visibility,
        exported: symbol.exported,
        span: symbol.span,
      };
      if (symbol.signature !== undefined) props.signature = symbol.signature;
      if (symbol.docComment !== undefined) props.docComment = symbol.docComment;
      if (symbol.memberOf !== undefined) props.memberOf = symbol.memberOf;
      nodes.push({
        id: symbolId,
        label: "Symbol",
        kind: symbol.kind,
        name: symbol.name,
        qname: symbol.qualifiedName,
        file_id: fileId,
        lang: facts.languageId,
        start_line: symbol.span.startLine,
        end_line: symbol.span.endLine,
        props,
      });
      edges.push({
        id: deriveEdgeId({ type: "DECLARES", src: moduleId, dst: symbolId }),
        type: "DECLARES",
        src: moduleId,
        dst: symbolId,
        file_id: fileId,
      });
      if (symbol.exported) {
        edges.push({
          id: deriveEdgeId({ type: "EXPORTS", src: moduleId, dst: symbolId }),
          type: "EXPORTS",
          src: moduleId,
          dst: symbolId,
          file_id: fileId,
          props: { exportName: symbol.name },
        });
      }
    }

    for (let i = 0; i < facts.symbols.length; i++) {
      const symbol = facts.symbols[i];
      const memberId = symbolIds[i];
      if (symbol?.memberOf === undefined || memberId === undefined) continue;
      const parentSymbolId = symbolIdByQName.get(symbol.memberOf);
      if (parentSymbolId === undefined) continue;
      edges.push({
        id: deriveEdgeId({ type: "MEMBER_OF", src: memberId, dst: parentSymbolId }),
        type: "MEMBER_OF",
        src: memberId,
        dst: parentSymbolId,
        file_id: fileId,
      });
    }
  }

  for (const link of input.links) {
    const src = deriveNodeId({ label: "Module", filePath: link.importerPath });
    const dst = deriveNodeId({ label: "Module", filePath: link.targetPath });
    edges.push({
      id: deriveEdgeId({ type: "IMPORTS", src, dst }),
      type: "IMPORTS",
      src,
      dst,
      file_id: deriveNodeId({ label: "File", path: link.importerPath }),
      props: { specifier: link.specifier, importKind: link.importKind, resolved: true },
    });
  }

  // Package nodes + Module→Package imports (GraphBuilder.md §Manifests)
  const packageIds = new Map<string, string>();
  for (const pkg of input.packages ?? []) {
    const id = deriveNodeId({
      label: "Package",
      name: pkg.name,
      external: pkg.external,
      ...(pkg.version !== undefined ? { version: pkg.version } : {}),
    });
    packageIds.set(pkg.name, id);
    nodes.push({
      id,
      label: "Package",
      name: pkg.name,
      props: {
        name: pkg.name,
        external: pkg.external,
        ...(pkg.version !== undefined ? { version: pkg.version } : {}),
        ...(pkg.manifestPath !== undefined ? { manifestPath: pkg.manifestPath } : {}),
        ...(pkg.ecosystem !== undefined ? { ecosystem: pkg.ecosystem } : {}),
      },
    });
  }
  for (const imp of input.packageImports ?? []) {
    const dst = packageIds.get(imp.packageName);
    if (dst === undefined) continue;
    const src = deriveNodeId({ label: "Module", filePath: imp.importerPath });
    edges.push({
      id: deriveEdgeId({ type: "IMPORTS", src, dst }),
      type: "IMPORTS",
      src,
      dst,
      file_id: deriveNodeId({ label: "File", path: imp.importerPath }),
      props: { specifier: imp.specifier, importKind: imp.importKind, resolved: true },
    });
  }

  // semantic edges (CALLS/INSTANTIATES/EXTENDS/IMPLEMENTS/REFERENCES)
  for (const link of input.semanticLinks ?? []) {
    const src = symbolIdOf(link.srcModule, link.srcSymbol);
    const dst = symbolIdOf(link.dstModule, link.dstSymbol);
    const fileId = deriveNodeId({ label: "File", path: link.srcModule });
    let props: Record<string, unknown>;
    switch (link.type) {
      case "CALLS":
        props = {
          ...(link.site !== undefined ? { callSite: link.site } : {}),
          resolved: true,
          ...(link.confidence !== undefined ? { confidence: link.confidence } : {}),
        };
        break;
      case "INSTANTIATES":
        props = { ...(link.site !== undefined ? { site: link.site } : {}), resolved: true };
        break;
      case "REFERENCES":
        props = {
          ...(link.site !== undefined ? { site: link.site } : {}),
          resolved: true,
          ...(link.confidence !== undefined ? { confidence: link.confidence } : {}),
        };
        break;
      default:
        // EXTENDS / IMPLEMENTS carry no resolution props (EdgeTypes.md)
        props = {};
        break;
    }
    edges.push({
      id: deriveEdgeId({ type: link.type, src, dst }),
      type: link.type,
      src,
      dst,
      file_id: fileId,
      ...(Object.keys(props).length > 0 ? { props } : {}),
    });
  }

  nodes.sort(byId);
  edges.sort(byId);
  assertUniqueIds(nodes, "node");
  assertUniqueIds(edges, "edge");
  return { nodes, edges };
}
