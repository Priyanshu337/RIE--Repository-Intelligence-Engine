/**
 * M2 exit gate (Milestones.md): edge accuracy ≥95% on the TS fixture suite,
 * measured against hand-labeled ground truth — precision (no fabricated
 * edges) and recall (no missed edges) over every semantic edge type.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultLanguages } from "@priyanshu-dev0104/rie-lang-typescript";
import { loadFixture } from "@priyanshu-dev0104/rie-testkit";
import { describe, expect, test } from "vitest";
import { runScan } from "../src/index.js";

const GROUND_TRUTH_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "fixtures",
  "goldens",
  "ts-small.expected-edges.json",
);

interface GroundTruth {
  edgeTypes: string[];
  expected: Array<{ type: string; src: string; dst: string }>;
}

describe("edge accuracy (hand-labeled ground truth)", () => {
  test("precision and recall over semantic edges are ≥95%", async () => {
    const truth = JSON.parse(readFileSync(GROUND_TRUTH_PATH, "utf8")) as GroundTruth;
    const expectedKeys = new Set(truth.expected.map((e) => `${e.type} ${e.src} ${e.dst}`));

    const fixture = await loadFixture("ts-small");
    try {
      const { graph } = await runScan({ path: fixture.root, languages: defaultLanguages });
      const emitted = graph.edges
        .filter((e) => truth.edgeTypes.includes(e.type))
        .map((e) => `${e.type} ${e.src} ${e.dst}`);
      const emittedSet = new Set(emitted);

      const truePositives = emitted.filter((k) => expectedKeys.has(k)).length;
      const precision = emitted.length === 0 ? 0 : truePositives / emitted.length;
      const recall = truePositives / expectedKeys.size;

      const fabricated = emitted.filter((k) => !expectedKeys.has(k));
      const missed = [...expectedKeys].filter((k) => !emittedSet.has(k));
      console.log(
        `edge accuracy: precision ${(precision * 100).toFixed(1)}% recall ${(recall * 100).toFixed(1)}% ` +
          `(${truePositives}/${emitted.length} emitted correct, ${expectedKeys.size} labeled)`,
      );
      expect(fabricated, "fabricated edges (not in ground truth)").toEqual([]);
      expect(missed, "missed edges (labeled but not emitted)").toEqual([]);
      expect(precision).toBeGreaterThanOrEqual(0.95);
      expect(recall).toBeGreaterThanOrEqual(0.95);
    } finally {
      await fixture.cleanup();
    }
  });
});
