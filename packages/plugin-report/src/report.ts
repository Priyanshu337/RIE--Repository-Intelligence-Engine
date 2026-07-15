/**
 * The report plugin (`report/v1`, docs/07-Plugins/ReportPlugin.md): a
 * deterministic, human-legible summary derived purely from the graph —
 * no LLM, no network, no clock. Capabilities: readGraph + writeOutput only.
 */
import type { Edge, GraphQuery, Node, Output, RiePlugin, RunContext } from "@ri-engine/rie-contracts";
import { detectCommunities } from "./communities.js";
import { type ReportHtmlData, renderReportHtml } from "./html.js";

interface GraphView {
  nodes: Node[];
  edges: Edge[];
  degree: Map<string, { in: number; out: number }>;
  byId: Map<string, Node>;
}

async function collectGraph(query: GraphQuery): Promise<GraphView> {
  const nodes: Node[] = [];
  const edges: Edge[] = [];
  const seenEdges = new Set<string>();
  for await (const node of query.findNodes({})) {
    nodes.push(node);
    for await (const { edge } of query.neighbors(node.id, { direction: "out" })) {
      if (!seenEdges.has(edge.id)) {
        seenEdges.add(edge.id);
        edges.push(edge);
      }
    }
  }
  nodes.sort((a, b) => (a.id < b.id ? -1 : 1));
  edges.sort((a, b) => (a.id < b.id ? -1 : 1));

  const degree = new Map<string, { in: number; out: number }>();
  const bump = (id: string, dir: "in" | "out") => {
    const entry = degree.get(id) ?? { in: 0, out: 0 };
    entry[dir]++;
    degree.set(id, entry);
  };
  for (const edge of edges) {
    bump(edge.src, "out");
    bump(edge.dst, "in");
  }
  return { nodes, edges, degree, byId: new Map(nodes.map((n) => [n.id, n])) };
}

function totalDegree(view: GraphView, id: string): number {
  const d = view.degree.get(id);
  return d ? d.in + d.out : 0;
}

function countBy<T>(items: readonly T[], key: (item: T) => string): Array<[string, number]> {
  const counts = new Map<string, number>();
  for (const item of items) {
    const k = key(item);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return [...counts.entries()].sort(([a], [b]) => (a < b ? -1 : 1));
}

/** deterministic union-find connected components over Module IMPORTS edges */
function moduleClusters(view: GraphView): Array<{ representative: Node; members: Node[] }> {
  const modules = view.nodes.filter((n) => n.label === "Module");
  const parent = new Map<string, string>(modules.map((m) => [m.id, m.id]));
  const find = (id: string): string => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root) as string;
    return root;
  };
  const union = (a: string, b: string): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
  };
  for (const edge of view.edges) {
    if (edge.type !== "IMPORTS") continue;
    if (!parent.has(edge.src) || !parent.has(edge.dst)) continue; // Module→Package edges excluded
    union(edge.src, edge.dst);
  }

  const groups = new Map<string, Node[]>();
  for (const module of modules) {
    const root = find(module.id);
    const group = groups.get(root) ?? [];
    group.push(module);
    groups.set(root, group);
  }

  return [...groups.values()]
    .map((members) => {
      const sorted = [...members].sort((a, b) => {
        const byDegree = totalDegree(view, b.id) - totalDegree(view, a.id);
        return byDegree !== 0 ? byDegree : a.id < b.id ? -1 : 1;
      });
      return { representative: sorted[0] as Node, members: sorted };
    })
    .sort((a, b) => {
      const bySize = b.members.length - a.members.length;
      return bySize !== 0 ? bySize : a.representative.id < b.representative.id ? -1 : 1;
    });
}

function displayName(node: Node): string {
  return node.qname ?? node.name ?? node.id;
}

/**
 * Deterministic label-propagation communities over Module nodes + IMPORTS
 * edges (field report I11) — finer than the connected-component clusters
 * above, labeled by dominant top-level directory, zero LLM.
 */
function moduleCommunities(view: GraphView): Array<{ label: string; size: number; sampleMembers: string[] }> {
  const modules = view.nodes.filter((n) => n.label === "Module");
  const moduleIds = new Set(modules.map((m) => m.id));
  const byId = new Map(modules.map((m) => [m.id, m]));
  const communities = detectCommunities(
    modules.map((m) => ({ id: m.id, ...(m.name !== undefined ? { file: m.name } : {}) })),
    view.edges
      .filter((e) => e.type === "IMPORTS" && moduleIds.has(e.src) && moduleIds.has(e.dst))
      .map((e) => ({ src: e.src, dst: e.dst })),
  );
  return communities.map((c) => ({
    label: c.label,
    size: c.members.length,
    sampleMembers: c.members.slice(0, 5).map((id) => {
      const node = byId.get(id);
      return node !== undefined ? displayName(node) : id;
    }),
  }));
}

function computeHubs(view: GraphView): Node[] {
  return view.nodes
    .filter((n) => n.label === "Symbol" || n.label === "Module")
    .sort((a, b) => {
      const byDegree = totalDegree(view, b.id) - totalDegree(view, a.id);
      return byDegree !== 0 ? byDegree : a.id < b.id ? -1 : 1;
    })
    .slice(0, 10);
}

function entryModules(view: GraphView): Node[] {
  return view.nodes
    .filter((n) => {
      if (n.label !== "Module") return false;
      const importsIn = view.edges.filter((e) => e.type === "IMPORTS" && e.dst === n.id).length;
      const importsOut = view.edges.filter((e) => e.type === "IMPORTS" && e.src === n.id).length;
      return importsIn === 0 && importsOut >= 1;
    })
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .slice(0, 8);
}

function buildHtmlData(view: GraphView): ReportHtmlData {
  const repo = view.nodes.find((n) => n.label === "Repository");
  const languages = Array.isArray(repo?.props?.languages)
    ? (repo?.props?.languages as string[]).join(", ")
    : "none detected";
  return {
    repoName: repo?.name ?? "repository",
    languages,
    nodes: view.nodes.length,
    edges: view.edges.length,
    nodesByLabel: countBy(view.nodes, (n) => String(n.label)),
    edgesByType: countBy(view.edges, (e) => String(e.type)),
    hubs: computeHubs(view).map((hub) => {
      const d = view.degree.get(hub.id) ?? { in: 0, out: 0 };
      return { name: displayName(hub), label: String(hub.label), degreeIn: d.in, degreeOut: d.out };
    }),
    communities: moduleCommunities(view),
    entryPoints: entryModules(view).map(displayName),
  };
}

function renderReport(view: GraphView): string {
  const lines: string[] = [];
  const push = (s = "") => lines.push(s);

  const repo = view.nodes.find((n) => n.label === "Repository");
  const languages = Array.isArray(repo?.props?.languages)
    ? (repo?.props?.languages as string[]).join(", ")
    : "none detected";

  push(`# Repository report: ${repo?.name ?? "repository"}`);
  push();
  push("## Overview");
  push();
  push(`- ${view.nodes.length} nodes, ${view.edges.length} edges`);
  push(`- Languages: ${languages}`);
  push("- Nodes by label:");
  for (const [label, count] of countBy(view.nodes, (n) => String(n.label))) {
    push(`  - ${label}: ${count}`);
  }
  push("- Edges by type:");
  for (const [type, count] of countBy(view.edges, (e) => String(e.type))) {
    push(`  - ${type}: ${count}`);
  }

  push();
  push("## Top hubs");
  push();
  const hubCandidates = computeHubs(view);
  if (hubCandidates.length === 0) push("_No symbols or modules in the graph._");
  for (const hub of hubCandidates) {
    const d = view.degree.get(hub.id) ?? { in: 0, out: 0 };
    push(
      `- \`${displayName(hub)}\` (${hub.label}) — degree ${d.in + d.out} (${d.in} in / ${d.out} out)`,
    );
  }

  push();
  push("## Module clusters");
  push();
  const clusters = moduleClusters(view).slice(0, 8);
  if (clusters.length === 0) push("_No modules in the graph._");
  for (const cluster of clusters) {
    push(`- **${displayName(cluster.representative)}** (${cluster.members.length} modules)`);
    for (const member of cluster.members.slice(0, 6)) {
      push(`  - ${displayName(member)}`);
    }
    if (cluster.members.length > 6) push(`  - … ${cluster.members.length - 6} more`);
  }

  push();
  push("## Communities");
  push();
  const communities = moduleCommunities(view).slice(0, 10);
  if (communities.length === 0) push("_No module communities detected._");
  for (const community of communities) {
    push(
      `- **${community.label}** (${community.size} modules): ${community.sampleMembers.join(", ")}${community.size > community.sampleMembers.length ? ", …" : ""}`,
    );
  }

  push();
  push("## Entry points");
  push();
  const entries = entryModules(view);
  if (entries.length === 0) push("_No import-free entry modules detected._");
  for (const entry of entries) push(`- ${displayName(entry)}`);

  push();
  push("## Unresolved hotspots");
  push();
  const unresolved = view.edges.filter((e) => e.props?.resolved === false);
  if (unresolved.length === 0) {
    push(
      "_None — every recorded edge is resolved (unresolvable references become diagnostics, never edges)._",
    );
  } else {
    for (const [file, count] of countBy(unresolved, (e) => e.file_id ?? "(unknown)").sort(
      (a, b) => b[1] - a[1],
    )) {
      push(`- ${file}: ${count} unresolved edges`);
    }
  }

  push();
  push("## Suggested next steps");
  push();
  const topSymbol = hubCandidates.find((n) => n.label === "Symbol" && n.qname !== undefined);
  const topModule = hubCandidates.find((n) => n.label === "Module");
  if (topSymbol) push(`- \`rie query 'callers of ${topSymbol.qname} depth 2'\``);
  if (topModule) push(`- \`rie query 'importers of ${topModule.name}'\``);
  if (topModule) push(`- \`rie context --for "${displayName(topModule)}"\``);
  push("- `rie query 'symbols where kind=class'`");
  push("- `rie graph stats`");

  push();
  return lines.join("\n");
}

export const reportPlugin: RiePlugin = {
  name: "report",
  apiVersion: "^0.3.0",
  capabilities: ["readGraph", "writeOutput"],
  outputs: [{ schemaId: "report/v1" }],
  async generate(query, ctx: RunContext): Promise<Output> {
    const view = await collectGraph(query);
    const markdown = renderReport(view);
    const artifacts = [{ path: "report.md", content: markdown }];
    // offline single-file view (field report I10) — opt-in via --html
    if (ctx.args?.html === true) {
      artifacts.push({ path: "report.html", content: renderReportHtml(buildHtmlData(view)) });
    }
    return {
      pluginName: "report",
      schemaId: "report/v1",
      schemaVersion: "1.0.0",
      deterministic: true,
      artifacts,
      meta: { nodes: view.nodes.length, edges: view.edges.length },
    };
  },
};
