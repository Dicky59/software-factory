import path from "node:path";
import type { Denial } from "./agent/runAgent.ts";
import type { DeniedCall } from "./state.ts";

const OUTSIDE = "(outside the working directory)";
const MAX_PATH = 200;

/**
 * The tool and the path, nothing else. Paths are made relative to the directory the agent worked
 * in, so a public summary never carries a temp directory or a user name.
 */
export function toDeniedCalls(denials: Denial[], cwd: string): DeniedCall[] {
  return denials.map(({ tool, target }) => {
    if (target === undefined) return { tool };
    const relative = path.relative(cwd, target);
    const inside = relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
    return { tool, path: (inside ? relative.replaceAll("\\", "/") : OUTSIDE).slice(0, MAX_PATH) };
  });
}
