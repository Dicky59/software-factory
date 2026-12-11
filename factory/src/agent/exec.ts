import { spawn } from "node:child_process";
import type { Command } from "./resolve.ts";

export type ExecRequest = {
  command: Command;
  args: string[];
  stdin: string;
  cwd: string;
  env: Record<string, string>;
  timeoutMs: number;
};

export type ExecResult = {
  /** False when the process never started, so it cannot have cost anything. */
  started: boolean;
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
};

export type Exec = (request: ExecRequest) => Promise<ExecResult>;

const MAX_OUTPUT_CHARS = 10_000_000;

export const exec: Exec = ({ command, args, stdin, cwd, env, timeoutMs }) =>
  new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let started = false;

    const child = spawn(command.file, [...command.prefixArgs, ...args], {
      cwd,
      env,
      shell: false,
      windowsHide: true,
    });

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
      // A grandchild may still hold the pipes open; do not wait for it.
      child.stdout.destroy();
      child.stderr.destroy();
    }, timeoutMs);

    const finish = (code: number | null) => {
      clearTimeout(timer);
      resolve({ started, code, stdout, stderr, timedOut });
    };

    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      if (stdout.length < MAX_OUTPUT_CHARS) stdout += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      if (stderr.length < MAX_OUTPUT_CHARS) stderr += chunk;
    });
    child.on("spawn", () => {
      started = true;
    });
    child.on("error", (error) => {
      stderr += error.message;
      if (!started) finish(null);
    });
    child.on("close", finish);

    // The child may exit before reading everything; that shows up in its exit code.
    child.stdin.on("error", () => {});
    child.stdin.end(stdin);
  });
