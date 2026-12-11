/** Agents may change only these paths (invariant 5). */
export const ALLOWED_PREFIXES = ["app/src/", "app/test/"] as const;
export const MAX_PATCH_BYTES = 200_000;

const REGULAR_FILE = "100644";
const ABSENT = "000000";
const SAFE_PATH = /^[A-Za-z0-9._\-[\]()@+/]+$/;

/** One line of `git diff --raw -z`. A rename or copy carries two paths. */
export type PatchEntry = { oldMode: string; newMode: string; status: string; paths: string[] };

export type PatchCheck = { ok: true } | { ok: false; violations: string[] };

export function parseRawDiff(raw: string): PatchEntry[] {
  const parts = raw.split("\0");
  if (parts.at(-1) === "") parts.pop();
  const entries: PatchEntry[] = [];
  for (let i = 0; i < parts.length; ) {
    const meta = parts[i++]!;
    const match = /^:(\d{6}) (\d{6}) [0-9a-f]{40,64} [0-9a-f]{40,64} ([A-Z])\d*$/.exec(meta);
    if (!match) throw new Error(`Cannot parse diff entry ${JSON.stringify(meta)}`);
    const status = match[3]!;
    const count = status === "R" || status === "C" ? 2 : 1;
    const paths = parts.slice(i, i + count);
    if (paths.length !== count) throw new Error("Truncated diff output");
    i += count;
    entries.push({ oldMode: match[1]!, newMode: match[2]!, status, paths });
  }
  return entries;
}

/** Why a path is not acceptable, or null if it is. */
function pathProblem(path: string): string | null {
  if (!SAFE_PATH.test(path)) return "contains characters outside the safe set";
  if (path.startsWith("/")) return "is absolute";
  const segments = path.split("/");
  for (const segment of segments) {
    if (segment === "" || segment === "." || segment === "..") return "has an empty, . or .. segment";
    // .git, .gitmodules, .gitattributes and so on. Windows short names such as GIT~1 fail the character set.
    if (/^\.git/i.test(segment)) return "touches git metadata";
    // Windows silently strips these, so the path would mean something else there.
    if (/[. ]$/.test(segment)) return "has a segment ending in a dot or space";
  }
  if (!ALLOWED_PREFIXES.some((prefix) => path.startsWith(prefix))) {
    return `is outside ${ALLOWED_PREFIXES.join(" and ")}`;
  }
  return null;
}

/** Checks every path on both sides of any rename, every mode, and the size. */
export function checkPatch(entries: PatchEntry[], patchBytes: number): PatchCheck {
  const violations: string[] = [];
  if (patchBytes > MAX_PATCH_BYTES) {
    violations.push(`patch is ${patchBytes} bytes, the limit is ${MAX_PATCH_BYTES}`);
  }
  for (const entry of entries) {
    const label = entry.paths.map((p) => JSON.stringify(p)).join(" -> ");
    if (!["A", "M", "D", "R", "C"].includes(entry.status)) {
      violations.push(`${label}: status ${entry.status} is not allowed`);
    }
    for (const mode of [entry.oldMode, entry.newMode]) {
      if (mode !== REGULAR_FILE && mode !== ABSENT) {
        const kind = mode === "120000" ? "symlink" : mode === "160000" ? "submodule" : `mode ${mode}`;
        violations.push(`${label}: ${kind} is not allowed`);
      }
    }
    for (const path of entry.paths) {
      const problem = pathProblem(path);
      if (problem) violations.push(`${JSON.stringify(path)} ${problem}`);
    }
  }
  return violations.length === 0 ? { ok: true } : { ok: false, violations: [...new Set(violations)] };
}
