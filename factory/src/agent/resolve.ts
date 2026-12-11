import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/** What to spawn: a real executable, plus a script path when Node has to run it. */
export type Command = { file: string; prefixArgs: string[] };

export type ResolveHost = {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  nodePath: string;
  exists: (file: string) => boolean;
  readFile: (file: string) => string;
};

const defaultHost = (): ResolveHost => ({
  platform: process.platform,
  env: process.env,
  nodePath: process.execPath,
  exists: existsSync,
  readFile: (file) => readFileSync(file, "utf8"),
});

const SCRIPT = /\.[cm]?js$/i;
const SHIM = /\.(cmd|bat)$/i;
/** `"%dp0%\node_modules\...\claude.exe"` (npm) or `"%~dp0\...\cli.js"` (pnpm). */
const SHIM_TARGET = /%~?dp0%?\\?([^"%\r\n]+\.(?:exe|[cm]?js))"/gi;

/** Node cannot spawn .cmd files without a shell, so follow the shim to what it runs. */
function followShim(shim: string, host: ResolveHost): string {
  const dir = path.win32.dirname(shim);
  const targets = [...host.readFile(shim).matchAll(SHIM_TARGET)]
    .map((match) => path.win32.join(dir, match[1]!))
    .filter((target) => path.win32.basename(target).toLowerCase() !== "node.exe");
  const target = targets.find((candidate) => host.exists(candidate));
  if (!target) throw new Error(`Cannot find the program behind the shim ${shim}`);
  return target;
}

function toCommand(file: string, host: ResolveHost): Command {
  const target = host.platform === "win32" && SHIM.test(file) ? followShim(file, host) : file;
  return SCRIPT.test(target)
    ? { file: host.nodePath, prefixArgs: [target] }
    : { file: target, prefixArgs: [] };
}

export function resolveClaude(host: ResolveHost = defaultHost()): Command {
  const { env, platform, exists } = host;
  if (env.CLAUDE_BIN) return toCommand(env.CLAUDE_BIN, host);

  const windows = platform === "win32";
  const paths = windows ? path.win32 : path.posix;
  const names = windows ? ["claude.exe", "claude.cmd"] : ["claude"];
  // Windows spells it "Path", and a plain object copy of env is case-sensitive.
  const key = Object.keys(env).find((name) => name.toUpperCase() === "PATH");
  const dirs = ((key && env[key]) || "").split(paths.delimiter).filter(Boolean);

  for (const dir of dirs) {
    // Relative entries would let a file in the target repo pose as the CLI.
    if (!paths.isAbsolute(dir)) continue;
    for (const name of names) {
      const candidate = paths.join(dir, name);
      if (exists(candidate)) return toCommand(candidate, host);
    }
  }
  throw new Error("Claude Code CLI not found on PATH. Install it or set CLAUDE_BIN.");
}
