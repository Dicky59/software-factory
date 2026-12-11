import { z } from "zod";
import type { Role } from "../roles.ts";

/** Flags checked against https://code.claude.com/docs/en/cli-reference. The prompt goes to stdin. */
export function buildArgs(role: Role<unknown>, capUsd: number): string[] {
  const args = [
    "--bare",
    "--restricted",
    "-p",
    "--output-format", "json",
    "--permission-mode", "dontAsk",
    "--tools", role.tools.join(","),
    "--disallowedTools", "Read(**/.env*)",
    "--strict-mcp-config",
    "--disable-slash-commands",
    "--no-session-persistence",
    "--max-turns", String(role.maxTurns),
    "--max-budget-usd", String(capUsd),
    "--model", role.model,
    "--append-system-prompt-file", role.promptFile,
  ];
  if (role.editRules.length > 0) args.push("--allowedTools", ...role.editRules);
  if (role.schema) {
    args.push("--json-schema", JSON.stringify(z.toJSONSchema(role.schema, { target: "draft-07" })));
  }
  return args;
}

const ENV_ALLOWLIST = new Set(
  [
    "PATH", "HOME", "LANG", "LC_ALL", "TMPDIR", "TEMP", "TMP",
    // Windows needs these to start a process and find the user profile.
    "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "PATHEXT",
    "USERPROFILE", "APPDATA", "LOCALAPPDATA",
    "ANTHROPIC_API_KEY",
  ],
);

/** The agent process sees only these variables, so no GITHUB_TOKEN or other CI secrets. */
export function buildEnv(parent: NodeJS.ProcessEnv): Record<string, string> {
  const env: Record<string, string> = { DISABLE_AUTOUPDATER: "1" };
  for (const [name, value] of Object.entries(parent)) {
    if (value !== undefined && ENV_ALLOWLIST.has(name.toUpperCase())) env[name] = value;
  }
  return env;
}

export function redact(message: string, secret: string | undefined): string {
  return secret ? message.replaceAll(secret, "[redacted]") : message;
}
