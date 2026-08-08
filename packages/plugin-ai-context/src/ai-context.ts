/**
 * The ai-context plugin (`ai-context/v1`, docs/07-Plugins/AIContextPlugin.md):
 * seed selection → bounded subgraph expansion → deterministic rank/prune to a
 * token budget → structure-first bundle (overview, key symbols, relationships,
 * span-scoped source excerpts) → markdown/xml/json. Fully offline and
 * deterministic; `--llm` answering is a separate, explicitly-gated follow-up.
 */
import type { GraphQuery, Node, Output, RiePlugin, RunContext, Span } from "@ri-engine/rie-contracts";

interface AiContextArgs {
  for?: string;
  focus?: string[];
  budget: number;
  depth: number;
  format: "markdown" | "xml" | "json";
}

interface BundleSymbol {
  id: string;
  qualifiedName: string;
  kind: string;
  file: string;
  line: number;
  signature?: string;
}

interface BundleRelationship {
  src: string;
  type: string;
  dst: string;
}

interface BundleExcerpt {
  file: string;
  startLine: number;
  endLine: number;
  code: string;
}

interface Bundle {
  schema: "ai-context/v1";
  intent?: string;
  seeds: string[];
  overview: { nodes: number; edges: number; budget: number };
  symbols: BundleSymbol[];
  relationships: BundleRelationship[];
  excerpts: BundleExcerpt[];
  notes: string[];
}

const RELATION_TYPES = new Set([
  "CALLS",
  "INSTANTIATES",
  "IMPORTS",
  "REFERENCES",
  "EXTENDS",
  "IMPLEMENTS",
]);

const EXPANSION_EDGES = [
  "CALLS",
  "INSTANTIATES",
  "IMPORTS",
  "DECLARES",
  "EXPORTS",
  "REFERENCES",
  "EXTENDS",
  "IMPLEMENTS",
  "MEMBER_OF",
] as const;

function parseArgs(raw: Record<string, unknown> | undefined): AiContextArgs {
  const format = raw?.format;
  return {
    ...(typeof raw?.for === "string" ? { for: raw.for } : {}),
    ...(Array.isArray(raw?.focus) ? { focus: raw.focus.map(String) } : {}),
    budget: typeof raw?.budget === "number" && raw.budget > 0 ? raw.budget : 8000,
    depth: typeof raw?.depth === "number" && raw.depth > 0 ? raw.depth : 2,
    format: format === "xml" || format === "json" ? format : "markdown",
  };
}

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

async function collectFirst(iter: AsyncIterable<Node>, limit: number): Promise<Node[]> {
  const nodes: Node[] = [];
  for await (const node of iter) {
    nodes.push(node);
    if (nodes.length >= limit) break;
  }
  return nodes;
}

const STOPWORDS = new Set([
  "how", "are", "is", "the", "a", "an", "to", "of", "in", "for", "on", "with",
  "what", "where", "when", "why", "does", "do", "can", "i", "my", "our",
  "this", "that", "and", "or", "not", "was", "were", "will", "would", "should",
  "could", "did", "has", "have", "had", "been", "being", "its", "their", "get",
  "gets", "from", "into", "about", "after", "before", "between", "through",
]);

/**
 * Meaningful search terms from a natural-language question (field report
 * I16): lowercase, split on non-alphanumerics, drop stopwords and <3-char
 * tokens, crude singularization (messages → message), dedupe in order.
 */
export function extractQueryTerms(question: string): string[] {
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const raw of question.toLowerCase().split(/[^a-z0-9]+/)) {
    if (raw.length < 3 || STOPWORDS.has(raw)) continue;
    const term = raw.length > 3 && raw.endsWith("s") ? raw.slice(0, -1) : raw;
    if (!seen.has(term)) {
      seen.add(term);
      terms.push(term);
    }
  }
  return terms;
}

interface SeedResolution {
  seeds: string[];
  /** present when the per-term fallback produced the seeds (drives RIE3102) */
  termSeeding?: { matchedTerms: string[]; totalTerms: number };
}

/**
 * Domain-aware seed preference (bake-off 2026-07-22): prefer service/action
 * modules and exported functions over leaf properties / UI primitives so NL
 * context lands on entry points instead of `cn` / `Badge`.
 */
export function seedRelevanceBonus(node: Node): number {
  const id = node.id;
  const kind = node.kind ?? "";
  let bonus = 0;
  if (/(^|\/)(service|action|index)\.(ts|tsx|js|jsx)$/.test(id)) bonus += 5;
  if (/\/modules\//.test(id)) bonus += 3;
  if (node.label === "Module") bonus += 2;
  if (kind === "function" || kind === "class" || kind === "method") bonus += 2;
  if (node.props?.exported === true) bonus += 1;
  if (kind === "property" || kind === "typeAlias" || kind === "interface") bonus -= 2;
  if (/\/(components\/ui|lib\/utils)\b/.test(id)) bonus -= 4;
  if (node.label === "Package") bonus -= 10;
  return bonus;
}

function rankSeedEntries(
  scores: Map<string, number>,
  nodesById: Map<string, Node>,
): Array<[string, number]> {
  return [...scores.entries()].sort((a, b) => {
    const nodeA = nodesById.get(a[0]);
    const nodeB = nodesById.get(b[0]);
    const scoreA = a[1] * 10 + (nodeA ? seedRelevanceBonus(nodeA) : 0);
    const scoreB = b[1] * 10 + (nodeB ? seedRelevanceBonus(nodeB) : 0);
    return scoreB - scoreA || (a[0] < b[0] ? -1 : 1);
  });
}

/** focus entries resolve as symbol qname → symbol name → module/file path → FTS */
async function resolveSeeds(query: GraphQuery, args: AiContextArgs): Promise<SeedResolution> {
  const seeds = new Set<string>();

  for (const entry of args.focus ?? []) {
    const byQname = await collectFirst(
      query.findNodes({ label: "Symbol", qname: entry, limit: 3 }),
      3,
    );
    const byName =
      byQname.length > 0
        ? []
        : await collectFirst(query.findNodes({ label: "Symbol", name: entry, limit: 3 }), 3);
    for (const node of [...byQname, ...byName]) seeds.add(node.id);
    if (byQname.length === 0 && byName.length === 0) {
      const module =
        (await query.getNode(`mod:${entry}`)) ?? (await query.getNode(`file:${entry}`));
      if (module) {
        seeds.add(module.id.startsWith("file:") ? `mod:${module.id.slice(5)}` : module.id);
      } else {
        // bare focus like "twilio" / "campaign-sms" — FTS into modules/symbols
        for (const node of await collectFirst(query.search(entry, { limit: 6 }), 6)) {
          if (node.label === "Symbol" || node.label === "Module") seeds.add(node.id);
        }
      }
    }
  }

  if (args.for !== undefined) {
    for (const node of await collectFirst(query.search(args.for, { limit: 12 }), 12)) {
      if (node.label === "Symbol" || node.label === "Module") seeds.add(node.id);
    }
  }

  // NL fallback (field report I16 + bake-off 2026-07-22): conversational
  // --for rarely matches as one FTS phrase. Also run when --focus missed
  // entirely — a bad focus must not suppress term seeding (RIE3101 trap).
  if (seeds.size === 0 && args.for !== undefined) {
    const terms = extractQueryTerms(args.for);
    const scores = new Map<string, number>();
    const nodesById = new Map<string, Node>();
    const matchedTerms: string[] = [];
    for (const term of terms) {
      const nodes = (await collectFirst(query.search(term, { limit: 8 }), 8)).filter(
        (node) => node.label === "Symbol" || node.label === "Module",
      );
      if (nodes.length > 0) matchedTerms.push(term);
      for (const node of nodes) {
        scores.set(node.id, (scores.get(node.id) ?? 0) + 1);
        nodesById.set(node.id, node);
      }
    }
    const top = rankSeedEntries(scores, nodesById).slice(0, 6);
    for (const [id] of top) seeds.add(id);
    if (top.length > 0) {
      return {
        seeds: [...seeds].sort(),
        termSeeding: { matchedTerms, totalTerms: terms.length },
      };
    }
  }

  return { seeds: [...seeds].sort() };
}

function displayName(node: Node | undefined, id: string): string {
  return node?.qname ?? node?.name ?? id;
}

function symbolLine(s: BundleSymbol): string {
  const head = `- \`${s.qualifiedName}\` (${s.kind}) [${s.file}:${s.line}]`;
  return s.signature !== undefined ? `${head}\n  \`${s.signature}\`` : head;
}

function renderMarkdown(bundle: Bundle): string {
  const lines: string[] = [];
  lines.push(`# RIE context${bundle.intent !== undefined ? `: "${bundle.intent}"` : ""}`);
  lines.push("");
  lines.push("## Overview");
  lines.push("");
  lines.push(
    `- ${bundle.symbols.length} key symbols, ${bundle.relationships.length} relationships, ${bundle.excerpts.length} excerpts (budget: ${bundle.overview.budget} tokens)`,
  );
  lines.push(`- Expanded subgraph: ${bundle.overview.nodes} nodes, ${bundle.overview.edges} edges`);
  for (const note of bundle.notes) lines.push(`- ${note}`);
  lines.push("");
  lines.push("## Key symbols");
  lines.push("");
  for (const s of bundle.symbols) lines.push(symbolLine(s));
  lines.push("");
  lines.push("## Relationships");
  lines.push("");
  for (const r of bundle.relationships) lines.push(`- \`${r.src}\` ${r.type} \`${r.dst}\``);
  lines.push("");
  lines.push("## Source excerpts");
  lines.push("");
  for (const e of bundle.excerpts) {
    lines.push(`### ${e.file}:${e.startLine}-${e.endLine}`);
    lines.push("```");
    lines.push(e.code);
    lines.push("```");
  }
  return `${lines.join("\n")}\n`;
}

function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderXml(bundle: Bundle): string {
  const lines: string[] = ["<context>"];
  lines.push(
    `  <overview symbols="${bundle.symbols.length}" relationships="${bundle.relationships.length}" excerpts="${bundle.excerpts.length}" budget="${bundle.overview.budget}"/>`,
  );
  lines.push("  <symbols>");
  for (const s of bundle.symbols) {
    lines.push(
      `    <symbol qualifiedName="${escapeXml(s.qualifiedName)}" kind="${s.kind}" file="${escapeXml(s.file)}" line="${s.line}"${s.signature !== undefined ? ` signature="${escapeXml(s.signature)}"` : ""}/>`,
    );
  }
  lines.push("  </symbols>");
  lines.push("  <relationships>");
  for (const r of bundle.relationships) {
    lines.push(`    <edge src="${escapeXml(r.src)}" type="${r.type}" dst="${escapeXml(r.dst)}"/>`);
  }
  lines.push("  </relationships>");
  lines.push("  <excerpts>");
  for (const e of bundle.excerpts) {
    lines.push(
      `    <excerpt file="${escapeXml(e.file)}" startLine="${e.startLine}" endLine="${e.endLine}">`,
    );
    lines.push(escapeXml(e.code));
    lines.push("    </excerpt>");
  }
  lines.push("  </excerpts>");
  lines.push("</context>");
  return `${lines.join("\n")}\n`;
}

function serialize(
  bundle: Bundle,
  format: AiContextArgs["format"],
): { path: string; content: string } {
  if (format === "json")
    return { path: "context.json", content: `${JSON.stringify(bundle, null, 2)}\n` };
  if (format === "xml") return { path: "context.xml", content: renderXml(bundle) };
  return { path: "context.md", content: renderMarkdown(bundle) };
}

export const aiContextPlugin: RiePlugin = {
  name: "ai-context",
  apiVersion: "^0.3.0",
  capabilities: ["readGraph", "writeOutput", "readFiles"],
  outputs: [{ schemaId: "ai-context/v1" }],

  async generate(query: GraphQuery, ctx: RunContext): Promise<Output> {
    const args = parseArgs(ctx.args);
    const { seeds, termSeeding } = await resolveSeeds(query, args);
    if (termSeeding !== undefined) {
      ctx.diagnostics.push({
        code: "RIE3102",
        severity: "info",
        message:
          `ai-context: seeded from terms: ${termSeeding.matchedTerms.join(", ")} ` +
          `(${termSeeding.matchedTerms.length} of ${termSeeding.totalTerms} question terms matched)`,
      });
    }

    const bundle: Bundle = {
      schema: "ai-context/v1",
      ...(args.for !== undefined ? { intent: args.for } : {}),
      seeds,
      overview: { nodes: 0, edges: 0, budget: args.budget },
      symbols: [],
      relationships: [],
      excerpts: [],
      notes: [],
    };

    if (seeds.length === 0) {
      bundle.notes.push(
        "No seeds matched the given focus/intent — try `rie query 'search <term>'` to find entry points.",
      );
      ctx.diagnostics.push({
        code: "RIE3101",
        severity: "warning",
        message: "ai-context: no seeds matched the given focus/intent",
        hint: "Pass --focus with a symbol qualified name or module path, or broaden --for.",
      });
    } else {
      const graph = await query.subgraph(seeds, {
        edgeTypes: [...EXPANSION_EDGES],
        maxDepth: args.depth,
        budget: { maxNodes: 120, maxEdges: 300 },
        rank: "pathWeight",
      });
      bundle.overview.nodes = graph.nodes.length;
      bundle.overview.edges = graph.edges.length;
      if (graph.truncated) bundle.notes.push("Neighborhood truncated to the expansion budget.");

      const byId = new Map(graph.nodes.map((n) => [n.id, n]));
      // budget-aware assembly: items are appended (rank order) only while they fit
      let spent = estimateTokens(JSON.stringify(bundle.overview)) + 120;
      const fits = (text: string): boolean => spent + estimateTokens(text) <= args.budget;
      const spend = (text: string): void => {
        spent += estimateTokens(text);
      };

      for (const node of graph.nodes) {
        if (node.label !== "Symbol" || node.qname === undefined) continue;
        const symbol: BundleSymbol = {
          id: node.id,
          qualifiedName: node.qname,
          kind: node.kind ?? "symbol",
          file: node.file_id?.startsWith("file:") ? node.file_id.slice(5) : "",
          line: node.start_line ?? 1,
          ...(typeof node.props?.signature === "string" ? { signature: node.props.signature } : {}),
        };
        const text = symbolLine(symbol);
        if (!fits(text)) break;
        spend(text);
        bundle.symbols.push(symbol);
      }

      for (const edge of graph.edges) {
        if (!RELATION_TYPES.has(String(edge.type))) continue;
        const relationship: BundleRelationship = {
          src: displayName(byId.get(edge.src), edge.src),
          type: String(edge.type),
          dst: displayName(byId.get(edge.dst), edge.dst),
        };
        const text = `- ${relationship.src} ${relationship.type} ${relationship.dst}`;
        if (!fits(text)) break;
        spend(text);
        bundle.relationships.push(relationship);
      }

      if (ctx.readFile) {
        for (const symbol of bundle.symbols) {
          if (symbol.file === "") continue;
          const node = byId.get(symbol.id);
          const span = node?.props?.span as Span | undefined;
          if (!span) continue;
          try {
            const source = await ctx.readFile(symbol.file);
            const endLine = Math.min(span.endLine, span.startLine + 29);
            const code = source
              .split("\n")
              .slice(span.startLine - 1, endLine)
              .join("\n");
            if (!fits(code)) break;
            spend(code);
            bundle.excerpts.push({ file: symbol.file, startLine: span.startLine, endLine, code });
          } catch {
            ctx.diagnostics.push({
              code: "RIE3102",
              severity: "info",
              message: `ai-context: could not read ${symbol.file} for an excerpt`,
              file: symbol.file,
            });
          }
        }
      } else {
        bundle.notes.push("Source excerpts omitted (readFiles capability not granted).");
      }
    }

    const artifact = serialize(bundle, args.format);
    return {
      pluginName: "ai-context",
      schemaId: "ai-context/v1",
      schemaVersion: "1.0.0",
      deterministic: true,
      artifacts: [artifact],
      meta: {
        seeds: seeds.length,
        nodes: bundle.overview.nodes,
        edges: bundle.overview.edges,
        estTokens: estimateTokens(artifact.content),
      },
    };
  },
};
