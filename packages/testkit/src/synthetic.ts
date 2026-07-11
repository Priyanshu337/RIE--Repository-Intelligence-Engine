/**
 * Deterministic synthetic-repo generator for performance/property tests
 * (docs/09-Implementation/TestingStrategy.md §Fixtures): content derives
 * only from indices — no randomness, no clocks — so any two generations
 * are byte-identical.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

export interface SyntheticRepoSpec {
  /** number of source files */
  files: number;
  /** exported functions per file (default 12) */
  functionsPerFile?: number;
}

function moduleName(index: number): string {
  return `mod${String(index).padStart(4, "0")}`;
}

function fileContent(index: number, functionsPerFile: number): string {
  const lines: string[] = [];
  if (index > 0)
    lines.push(`import { ${moduleName(index - 1)}fn0 } from "./${moduleName(index - 1)}";`);
  if (index > 1)
    lines.push(`import { ${moduleName(index - 2)}fn1 } from "./${moduleName(index - 2)}";`);
  lines.push("");
  for (let f = 0; f < functionsPerFile; f++) {
    lines.push(`export function ${moduleName(index)}fn${f}(value: number): number {`);
    lines.push(`  const scaled = value * ${f + 2};`);
    if (f === 0 && index > 0)
      lines.push(`  return ${moduleName(index - 1)}fn0(scaled) + ${index};`);
    else lines.push(`  return scaled + ${index};`);
    lines.push("}");
    lines.push("");
  }
  lines.push(`export class ${moduleName(index)}Service {`);
  for (let m = 0; m < 4; m++) {
    lines.push(`  method${m}(input: string): string {`);
    lines.push(`    return input + "${moduleName(index)}:${m}";`);
    lines.push("  }");
  }
  lines.push("}");
  lines.push("");
  return lines.join("\n");
}

export async function generateSyntheticRepo(root: string, spec: SyntheticRepoSpec): Promise<void> {
  const functionsPerFile = spec.functionsPerFile ?? 12;
  await mkdir(join(root, "src"), { recursive: true });
  await writeFile(
    join(root, "package.json"),
    `${JSON.stringify({ name: "synthetic-perf", version: "1.0.0", private: true }, null, 2)}\n`,
    "utf8",
  );
  for (let i = 0; i < spec.files; i++) {
    await writeFile(
      join(root, "src", `${moduleName(i)}.ts`),
      fileContent(i, functionsPerFile),
      "utf8",
    );
  }
}
