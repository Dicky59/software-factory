import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { buildDockerArgs } from "../src/verify/docker.ts";
import { verifyImageTag } from "../src/verify/image.ts";
import { createWorkspace } from "../src/workspace.ts";

// Opt-in: needs Docker and the image from `pnpm --filter factory verify-image`.
const enabled = process.env.FACTORY_DOCKER_TESTS === "1";
const sandbox = mkdtempSync(path.join(tmpdir(), "factory-dockerreal-"));
afterAll(() => rmSync(sandbox, { recursive: true, force: true }));

const docker = (args: string[]) => {
  try {
    return { code: 0, out: execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }) };
  } catch (error) {
    const e = error as { status: number; stdout: string; stderr: string };
    return { code: e.status, out: `${e.stdout}${e.stderr}` };
  }
};

describe.runIf(enabled)("mounts against a real container", () => {
  it("replace app/src and app/test entirely, with nothing stale from the image", async () => {
    const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
    const workspace = await createWorkspace(repoRoot);
    try {
      const image = await verifyImageTag(workspace.baseDir);

      // The image really does hold the baseline files that the mounts must hide.
      expect(docker(["run", "--rm", "--network", "none", image, "test", "-e", "app/src/lib/tasks.ts"]).code).toBe(0);
      expect(docker(["run", "--rm", "--network", "none", image, "test", "-e", "app/test/tasks.test.ts"]).code).toBe(0);

      // A patch that deleted tasks.ts, emptied app/test, and added new.ts.
      const copy = path.join(sandbox, "copy");
      mkdirSync(path.join(copy, "app/src/lib"), { recursive: true });
      mkdirSync(path.join(copy, "app/test"), { recursive: true });
      writeFileSync(path.join(copy, "app/src/lib/new.ts"), "export const n = 1;\n");

      const script = [
        "test -e app/src/lib/new.ts",
        "! test -e app/src/lib/tasks.ts",
        "! test -e app/src/app/page.tsx",
        '[ -z "$(ls -A app/test)" ]',
        "! test -e /work/app/test/tasks.test.ts",
        // Read-only, and no network.
        "! touch app/src/x 2>/dev/null",
        "! (echo > /dev/tcp/1.1.1.1/80) 2>/dev/null",
        '[ -z "$(env | grep -iE "anthropic|github|token|secret")" ]',
      ].join(" && ");
      const run = docker(buildDockerArgs({ name: `factory-test-${process.pid}`, image, copyDir: copy, command: ["bash", "-c", script] }));
      expect(run.out).toBe("");
      expect(run.code).toBe(0);
    } finally {
      await workspace.dispose();
    }
  }, 120_000);
});
