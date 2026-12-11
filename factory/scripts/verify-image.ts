/** Builds the Docker image that verify runs in, from the committed HEAD. Needs network access. */
import { fileURLToPath } from "node:url";
import { exec } from "../src/agent/exec.ts";
import { verifyImageTag } from "../src/verify/image.ts";
import { createWorkspace } from "../src/workspace.ts";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const workspace = await createWorkspace(repoRoot);
try {
  const tag = await verifyImageTag(workspace.baseDir);
  console.log(`Building ${tag}`);
  const build = await exec({
    command: { file: "docker", prefixArgs: [] },
    args: ["build", "--tag", tag, "--file", "factory/docker/verify.Dockerfile", workspace.baseDir],
    stdin: "",
    cwd: workspace.baseDir,
    env: { PATH: process.env.PATH ?? "", SystemRoot: process.env.SystemRoot ?? "", USERPROFILE: process.env.USERPROFILE ?? "", HOME: process.env.HOME ?? "" },
    timeoutMs: 15 * 60_000,
  });
  console.log(build.stdout.slice(-1500), build.stderr.slice(-1500));
  process.exitCode = build.code === 0 ? 0 : 1;
  if (build.code === 0) console.log(`Built ${tag}`);
} finally {
  await workspace.dispose();
}
