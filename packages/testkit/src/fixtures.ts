/**
 * Loads a versioned fixture repo (docs/09-Implementation/TestingStrategy.md
 * "Fixtures") from the workspace's `fixtures/` directory into a disposable
 * temp copy, so tests never mutate the checked-in fixture.
 */
import { existsSync } from "node:fs";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export interface FixtureRepo {
  root: string;
  cleanup(): Promise<void>;
}

function findWorkspaceRoot(startDir: string): string {
  let dir = startDir;
  for (;;) {
    if (existsSync(join(dir, "pnpm-workspace.yaml"))) {
      return dir;
    }
    const parent = dirname(dir);
    if (parent === dir) {
      throw new Error(
        "findWorkspaceRoot: reached the filesystem root without finding pnpm-workspace.yaml",
      );
    }
    dir = parent;
  }
}

export async function loadFixture(name: string): Promise<FixtureRepo> {
  const workspaceRoot = findWorkspaceRoot(dirname(fileURLToPath(import.meta.url)));
  const source = join(workspaceRoot, "fixtures", name);
  if (!existsSync(source)) {
    throw new Error(`loadFixture: no fixture named "${name}" at ${source}`);
  }

  const root = await mkdtemp(join(tmpdir(), `rie-fixture-${name}-`));
  await cp(source, root, { recursive: true });

  return {
    root,
    async cleanup() {
      await rm(root, { recursive: true, force: true });
    },
  };
}
