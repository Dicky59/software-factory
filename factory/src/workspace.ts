import { mkdirSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { exec } from "./agent/exec.ts";
import { parseRawDiff, type PatchEntry } from "./patch/check.ts";

export class WorkspaceError extends Error {}

export type CollectedPatch = { patch: string; entries: PatchEntry[]; bytes: number };
export type CleanCopy = { dir: string };

export interface Workspace {
  /** Where the implementer works. */
  readonly dir: string;
  /** A pristine checkout of the baseline, used to build images and clean copies. */
  readonly baseDir: string;
  readonly baseline: string;
  collectPatch(): Promise<CollectedPatch>;
  reset(): Promise<void>;
  /** A fresh checkout of the baseline plus exactly this patch, in a directory of its own. */
  cleanCopy(patch: string): Promise<CleanCopy>;
  dispose(): Promise<void>;
}

/** An empty config file and an empty hooks directory, so no user config or hook can run. `os.devNull` does not work for git on Windows. */
const inert = (() => {
  const dir = path.join(tmpdir(), `factory-git-inert-${process.pid}`);
  mkdirSync(path.join(dir, "hooks"), { recursive: true });
  writeFileSync(path.join(dir, "config"), "");
  return { config: path.join(dir, "config"), hooks: path.join(dir, "hooks") };
})();

const GIT_FLAGS = [
  "-c", `core.hooksPath=${inert.hooks}`,
  "-c", "core.fsmonitor=false",
  "-c", "core.autocrlf=false",
  "-c", "core.quotepath=false",
];

function gitEnv(): Record<string, string> {
  const env: Record<string, string> = {
    GIT_TERMINAL_PROMPT: "0",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: inert.config,
  };
  const keep = new Set(["PATH", "SYSTEMROOT", "HOME", "USERPROFILE", "TEMP", "TMP", "TMPDIR"]);
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && keep.has(name.toUpperCase())) env[name] = value;
  }
  return env;
}

async function git(cwd: string, args: string[], stdin = ""): Promise<string> {
  const run = await exec({
    command: { file: "git", prefixArgs: [] },
    args: [...GIT_FLAGS, ...args],
    stdin,
    cwd,
    env: gitEnv(),
    timeoutMs: 120_000,
  });
  if (!run.started || run.code !== 0) {
    throw new WorkspaceError(`git ${args[0]} failed: ${(run.stderr || run.stdout).slice(0, 500)}`);
  }
  return run.stdout;
}

async function cloneInto(from: string, to: string): Promise<void> {
  await git(path.dirname(to), ["clone", "--quiet", "--no-hardlinks", from, to]);
  await git(to, ["remote", "remove", "origin"]);
  await git(to, ["config", "user.name", "factory"]);
  await git(to, ["config", "user.email", "factory@localhost"]);
}

/** Committed `HEAD` of `repoRoot` only: uncommitted changes are deliberately left behind. */
export async function createWorkspace(repoRoot: string): Promise<Workspace> {
  const root = await mkdtemp(path.join(tmpdir(), "factory-ws-"));
  const baseDir = path.join(root, "base");
  const dir = path.join(root, "work");
  let copies = 0;
  try {
    await cloneInto(repoRoot, baseDir);
    const baseline = (await git(baseDir, ["rev-parse", "HEAD"])).trim();
    await cloneInto(baseDir, dir);

    return {
      dir,
      baseDir,
      baseline,

      async collectPatch() {
        await git(dir, ["add", "-A"]);
        const patch = await git(dir, ["diff", "--cached", "--binary", "--full-index", "--no-renames", baseline]);
        if (patch.includes("�")) throw new WorkspaceError("The patch is not valid UTF-8");
        const raw = await git(dir, ["diff", "--cached", "--raw", "-z", "--no-abbrev", "--no-renames", baseline]);
        return { patch, entries: parseRawDiff(raw), bytes: Buffer.byteLength(patch) };
      },

      async reset() {
        await git(dir, ["reset", "--hard", "--quiet", baseline]);
        await git(dir, ["clean", "-fdxq"]);
      },

      async cleanCopy(patch) {
        const copy = path.join(root, `copy-${++copies}`);
        await cloneInto(baseDir, copy);
        if (patch !== "") {
          await git(copy, ["apply", "--index", "--whitespace=nowarn"], patch);
          const again = await git(copy, ["diff", "--cached", "--binary", "--full-index", "--no-renames", baseline]);
          if (again !== patch) throw new WorkspaceError("The patch does not reproduce itself on a clean checkout");
        }
        return { dir: copy };
      },

      async dispose() {
        await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      },
    };
  } catch (error) {
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    throw error;
  }
}

export async function ensureDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
}
