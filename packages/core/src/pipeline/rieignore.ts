import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Diagnostic } from "@rie/contracts";

export interface RieignoreResult {
  patterns: string[];
  diagnostics: Diagnostic[];
}

export function parseRieignore(content: string): RieignoreResult {
  const patterns: string[] = [];
  const diagnostics: Diagnostic[] = [];
  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = (lines[i] as string).trim();
    if (line === "" || line.startsWith("#")) continue;
    if (line.endsWith("/") && !line.includes("*") && !line.startsWith("!")) {
      patterns.push(`${line.slice(0, -1)}/**`);
    } else if (line.endsWith("/**") && !line.startsWith("!") && !line.slice(0, -3).includes("*")) {
      patterns.push(line);
    } else if (line.startsWith("**/*.") && !line.slice(5).includes("*")) {
      patterns.push(line);
    } else if (line.startsWith("*.") && !line.slice(2).includes("*")) {
      patterns.push(`**/${line}`);
    } else if (!line.includes("*") && !line.startsWith("!")) {
      patterns.push(line);
    } else {
      diagnostics.push({
        code: "RIE1003",
        severity: "warning",
        message: `.rieignore:${i + 1}: unsupported pattern "${line}" - v1 supports dir/, *.ext, and exact paths`,
        file: ".rieignore",
        hint: "Full gitignore semantics (negation, mid-path wildcards) are not yet implemented; see docs/06-Pipeline/RepositoryDiscovery.md.",
      });
    }
  }
  return { patterns, diagnostics };
}

export async function loadRieignore(root: string): Promise<RieignoreResult> {
  let content: string;
  try {
    content = await readFile(join(root, ".rieignore"), "utf8");
  } catch {
    return { patterns: [], diagnostics: [] };
  }
  return parseRieignore(content);
}
