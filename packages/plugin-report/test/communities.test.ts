import { describe, expect, it } from "vitest";
import { detectCommunities } from "../src/communities.js";

describe("deterministic communities (field report I11)", () => {
  const twoClusters = () => {
    const nodes = ["a1", "a2", "a3", "b1", "b2", "b3"].map((id) => ({
      id,
      file: id.startsWith("a") ? `apps/web/${id}.ts` : `packages/core/${id}.ts`,
    }));
    const edges = [
      { src: "a1", dst: "a2" },
      { src: "a2", dst: "a3" },
      { src: "a3", dst: "a1" },
      { src: "b1", dst: "b2" },
      { src: "b2", dst: "b3" },
      { src: "b3", dst: "b1" },
      { src: "a1", dst: "b1" }, // one weak bridge
    ];
    return { nodes, edges };
  };

  it("splits two bridged triangles into two communities labeled by directory", () => {
    const { nodes, edges } = twoClusters();
    const communities = detectCommunities(nodes, edges);
    expect(communities).toHaveLength(2);
    expect(communities.map((c) => c.label).sort()).toEqual(["apps", "packages"]);
    const apps = communities.find((c) => c.label === "apps");
    expect(apps?.members.sort()).toEqual(["a1", "a2", "a3"]);
  });

  it("is byte-identical across runs and input orderings", () => {
    const { nodes, edges } = twoClusters();
    const a = JSON.stringify(detectCommunities(nodes, edges));
    const b = JSON.stringify(detectCommunities([...nodes].reverse(), [...edges].reverse()));
    expect(a).toBe(b);
  });

  it("merges tiny fragments into misc", () => {
    const nodes = [
      { id: "x1", file: "src/x1.ts" },
      { id: "x2", file: "src/x2.ts" },
      { id: "lone", file: "scripts/lone.ts" },
    ];
    const edges = [{ src: "x1", dst: "x2" }];
    const communities = detectCommunities(nodes, edges);
    expect(communities).toHaveLength(1);
    expect(communities[0]?.label).toBe("misc");
  });

  it("duplicate directory labels get numeric suffixes", () => {
    // two disconnected triangles, both under src/
    const nodes = ["p1", "p2", "p3", "q1", "q2", "q3"].map((id) => ({
      id,
      file: `src/${id}.ts`,
    }));
    const edges = [
      { src: "p1", dst: "p2" },
      { src: "p2", dst: "p3" },
      { src: "p3", dst: "p1" },
      { src: "q1", dst: "q2" },
      { src: "q2", dst: "q3" },
      { src: "q3", dst: "q1" },
    ];
    const labels = detectCommunities(nodes, edges).map((c) => c.label);
    expect(labels.sort()).toEqual(["src", "src-2"]);
  });
});
