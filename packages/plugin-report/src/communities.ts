/**
 * Deterministic, LLM-free community detection (field report I11): label
 * propagation where edge weights are boosted by shared neighbors (1 +
 * |common neighbors|), so dense clusters cohere and single bridge edges
 * cannot drag a cluster across. No randomness anywhere: nodes iterate in
 * sorted id order and ties break lexicographically, so the same graph
 * yields byte-identical output regardless of input ordering.
 * Pitch: graphify needs an LLM to organize your code; rie doesn't.
 */

export interface CommunityNode {
  id: string;
  /** repo-relative file path — drives the community label */
  file?: string;
}

export interface CommunityEdge {
  src: string;
  dst: string;
}

export interface Community {
  /** dominant first path segment of members' files ("apps", "packages", …) */
  label: string;
  members: string[];
}

const MAX_ITERATIONS = 20;
const MIN_COMMUNITY_SIZE = 3;

export function detectCommunities(
  nodes: readonly CommunityNode[],
  edges: readonly CommunityEdge[],
): Community[] {
  const ids = [...new Set(nodes.map((n) => n.id))].sort();
  const fileById = new Map(nodes.map((n) => [n.id, n.file]));

  // undirected adjacency (deduped, no self-loops)
  const neighbors = new Map<string, Set<string>>(ids.map((id) => [id, new Set<string>()]));
  for (const { src, dst } of edges) {
    if (src === dst) continue;
    const a = neighbors.get(src);
    const b = neighbors.get(dst);
    if (!a || !b) continue; // edge endpoints outside the node set
    a.add(dst);
    b.add(src);
  }

  // edge weight = 1 + shared neighbors: triangles bind, lone bridges don't
  const weight = (u: string, v: string): number => {
    const nu = neighbors.get(u) as Set<string>;
    const nv = neighbors.get(v) as Set<string>;
    const [small, large] = nu.size <= nv.size ? [nu, nv] : [nv, nu];
    let common = 0;
    for (const x of small) if (x !== u && x !== v && large.has(x)) common++;
    return 1 + common;
  };

  const label = new Map<string, string>(ids.map((id) => [id, id]));
  for (let iter = 0; iter < MAX_ITERATIONS; iter++) {
    let changed = false;
    for (const id of ids) {
      const adjacent = neighbors.get(id) as Set<string>;
      if (adjacent.size === 0) continue;
      const freq = new Map<string, number>();
      for (const other of [...adjacent].sort()) {
        const l = label.get(other) as string;
        freq.set(l, (freq.get(l) ?? 0) + weight(id, other));
      }
      const own = label.get(id) as string;
      const max = Math.max(...freq.values());
      if ((freq.get(own) ?? 0) >= max) continue; // own label already tied for best
      const best = [...freq.entries()]
        .filter(([, w]) => w === max)
        .map(([l]) => l)
        .sort()[0] as string;
      label.set(id, best);
      changed = true;
    }
    if (!changed) break;
  }

  // group, then merge sub-threshold fragments into "misc"
  const groups = new Map<string, string[]>();
  for (const id of ids) {
    const l = label.get(id) as string;
    const group = groups.get(l) ?? [];
    group.push(id);
    groups.set(l, group);
  }
  const real: string[][] = [];
  const misc: string[] = [];
  for (const members of [...groups.values()].sort(
    (a, b) => b.length - a.length || ((a[0] as string) < (b[0] as string) ? -1 : 1),
  )) {
    if (members.length < MIN_COMMUNITY_SIZE) misc.push(...members);
    else real.push(members.sort());
  }
  if (misc.length > 0) real.push(misc.sort());

  // name each community by the dominant first path segment of member files
  const used = new Map<string, number>();
  const communities: Community[] = [];
  for (let i = 0; i < real.length; i++) {
    const members = real[i] as string[];
    const isMiscBucket = misc.length > 0 && i === real.length - 1 && members === misc;
    let base = "misc";
    if (!isMiscBucket) {
      const segFreq = new Map<string, number>();
      for (const id of members) {
        const file = fileById.get(id);
        const seg = file?.split("/")[0];
        if (seg !== undefined && seg !== "") segFreq.set(seg, (segFreq.get(seg) ?? 0) + 1);
      }
      const top = [...segFreq.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0];
      base = top?.[0] ?? "misc";
    }
    const n = (used.get(base) ?? 0) + 1;
    used.set(base, n);
    communities.push({ label: n === 1 ? base : `${base}-${n}`, members });
  }
  return communities;
}
