import { createHash } from "node:crypto";
import { exec } from "../agent/exec.ts";
import { MOUNTED_DIRS } from "./docker.ts";

/**
 * The image holds everything except the mounted directories, so its tag hashes exactly that:
 * the blobs of every tracked file outside them, plus the Dockerfile. A change anywhere else
 * gives a new tag, which forces a rebuild.
 */
export async function verifyImageTag(baseDir: string): Promise<string> {
  const run = await exec({
    command: { file: "git", prefixArgs: [] },
    args: ["ls-tree", "-r", "HEAD"],
    stdin: "",
    cwd: baseDir,
    env: { PATH: process.env.PATH ?? "", SystemRoot: process.env.SystemRoot ?? "" },
    timeoutMs: 30_000,
  });
  if (run.code !== 0) throw new Error(`git ls-tree failed: ${run.stderr}`);
  const relevant = run.stdout
    .split("\n")
    .filter((line) => line && !MOUNTED_DIRS.some((dir) => line.split("\t")[1]?.startsWith(`${dir}/`)));
  const hash = createHash("sha256").update(relevant.join("\n")).digest("hex");
  return `factory-verify:${hash.slice(0, 16)}`;
}
