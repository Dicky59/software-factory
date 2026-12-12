import { lstat, mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { exec as realExec, type Exec } from "../agent/exec.ts";

export type VerifyStep = { name: string; ok: boolean; logTail: string };
export type VerifyResult = { passed: boolean; steps: VerifyStep[] };

/** `run` throws this when verification itself could not happen, which is not the agent's fault. */
export class VerifierError extends Error {}

export interface Verifier {
  run(copyDir: string): Promise<VerifyResult>;
}

export const STEPS = ["lint", "typecheck", "test", "build"] as const;

/** Mounted over the image's directories, so nothing the image has there survives. */
export const MOUNTED_DIRS = ["app/src", "app/test"] as const;

const LOG_TAIL_CHARS = 4000;
/** Colour codes cost tokens and say nothing. Stripped here because passing NO_COLOR would mean passing an environment variable. */
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[ -/]*[@-~]`, "g");
export const stripAnsi = (text: string) => text.replace(ANSI, "");
export const tail = (text: string) => stripAnsi(text).slice(-LOG_TAIL_CHARS);
const STEP_TIMEOUT_MS = 5 * 60_000;
const DOCKER_ERROR_EXIT = 125;

const same = (a: string, b: string) =>
  process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
const inside = (child: string, parent: string) =>
  child.length > parent.length &&
  same(child.slice(0, parent.length), parent) &&
  child[parent.length] === path.sep;

/**
 * Only a directory made for this run may be mounted. It must not be, or contain, the repo root
 * or the home directory, and every mount source must lie inside it.
 */
export function assertSafeMounts(copyDir: string, sources: string[], forbidden: string[]): void {
  const copy = path.resolve(copyDir);
  for (const dangerous of forbidden.map((dir) => path.resolve(dir))) {
    if (same(copy, dangerous) || inside(dangerous, copy)) {
      throw new VerifierError(`Refusing to mount ${copy}: it is or contains ${dangerous}`);
    }
  }
  for (const source of sources) {
    const resolved = path.resolve(source);
    if (!inside(resolved, copy)) throw new VerifierError(`Mount source ${resolved} is outside ${copy}`);
    // A comma would let a path add mount options.
    if (/[,"'\n]/.test(resolved)) throw new VerifierError(`Unsafe characters in mount source ${resolved}`);
  }
}

export type DockerRun = { name: string; image: string; copyDir: string; command: string[] };

/** The argv for one container. No `-e`, `--env` or `--env-file`: the container sees no variables. */
export function buildDockerArgs({ name, image, copyDir, command }: DockerRun): string[] {
  const mounts = MOUNTED_DIRS.flatMap((dir) => [
    "--mount",
    `type=bind,source=${path.join(copyDir, dir)},target=/work/${dir},readonly`,
  ]);
  return [
    "run", "--rm",
    "--name", name,
    // Never fetch an image: a missing tag must fail fast. The label lets leaked containers be found.
    "--pull", "never",
    "--label", "factory-verify=1",
    "--network", "none",
    "--cap-drop", "ALL",
    "--security-opt", "no-new-privileges",
    "--pids-limit", "512",
    "--memory", "2g",
    // Without this, a host with swap lets the container use twice its memory limit.
    "--memory-swap", "2g",
    "--cpus", "2",
    "--user", "node",
    ...mounts,
    "--workdir", "/work",
    image,
    ...command,
  ];
}

export function dockerEnv(): Record<string, string> {
  const keep = new Set([
    "PATH", "HOME", "USERPROFILE", "SYSTEMROOT", "TEMP", "TMP", "APPDATA", "LOCALAPPDATA",
    "PROGRAMDATA", "DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_CONFIG",
  ]);
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && keep.has(name.toUpperCase())) env[name] = value;
  }
  return env;
}

export type DockerVerifierOptions = {
  image: string;
  repoRoot: string;
  exec?: Exec;
  newName?: () => string;
  timeoutMs?: number;
};

export class DockerVerifier implements Verifier {
  readonly #options: DockerVerifierOptions;

  constructor(options: DockerVerifierOptions) {
    this.#options = options;
  }

  async run(copyDir: string): Promise<VerifyResult> {
    const { image, repoRoot, exec = realExec, timeoutMs = STEP_TIMEOUT_MS } = this.#options;
    const newName = this.#options.newName ?? (() => `factory-verify-${crypto.randomUUID()}`);

    const sources = MOUNTED_DIRS.map((dir) => path.join(copyDir, dir));
    assertSafeMounts(copyDir, sources, [repoRoot, homedir()]);
    for (const source of sources) {
      await mkdir(source, { recursive: true }); // empty if the patch deleted everything in it
      const info = await lstat(source);
      if (!info.isDirectory()) throw new VerifierError(`${source} is not a directory`);
    }

    const steps: VerifyStep[] = [];
    for (const step of STEPS) {
      const name = newName();
      const run = await exec({
        command: { file: "docker", prefixArgs: [] },
        args: buildDockerArgs({ name, image, copyDir, command: ["pnpm", "--filter", "app", step] }),
        stdin: "",
        cwd: copyDir,
        env: dockerEnv(),
        timeoutMs,
      });

      if (run.timedOut) {
        await exec({
          command: { file: "docker", prefixArgs: [] },
          args: ["kill", name],
          stdin: "",
          cwd: copyDir,
          env: dockerEnv(),
          timeoutMs: 30_000,
        });
        steps.push({ name: step, ok: false, logTail: `Timed out after ${timeoutMs / 1000} s` });
        break;
      }
      if (!run.started || run.code === DOCKER_ERROR_EXIT) {
        throw new VerifierError(`docker could not run the ${step} step: ${(run.stderr || "no output").slice(0, 300)}`);
      }
      const ok = run.code === 0;
      steps.push({ name: step, ok, logTail: tail(run.stdout + run.stderr) });
      if (!ok) break;
    }
    return { passed: steps.length === STEPS.length && steps.every((s) => s.ok), steps };
  }
}
