import { createHash } from "node:crypto";
import { exec } from "../agent/exec.ts";
import { MOUNTED_DIRS } from "./docker.ts";

/** Exactly what `factory/docker/verify.Dockerfile` copies in, plus the Dockerfile itself. */
export const IMAGE_FILES = [
  "package.json",
  "pnpm-workspace.yaml",
  "pnpm-lock.yaml",
  "tsconfig.base.json",
  "factory/package.json",
  "factory/docker/verify.Dockerfile",
];
const IMAGE_DIRS = ["app/"];

export function inImage(file: string): boolean {
  if (MOUNTED_DIRS.some((dir) => file.startsWith(`${dir}/`))) return false;
  return IMAGE_FILES.includes(file) || IMAGE_DIRS.some((dir) => file.startsWith(dir));
}

/**
 * The tag hashes the blobs of the files the image is built from, so a change to any of them
 * gives a new tag and forces a rebuild, and a change anywhere else (factory/src, docs) does not.
 */
export function imageTagFor(lsTree: string): string {
  const relevant = lsTree
    .split("\n")
    .filter((line) => {
      const file = line.split("\t")[1];
      return file !== undefined && inImage(file);
    });
  const hash = createHash("sha256").update(relevant.join("\n")).digest("hex");
  return `factory-verify:${hash.slice(0, 16)}`;
}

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
  return imageTagFor(run.stdout);
}
