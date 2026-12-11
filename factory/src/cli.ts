import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { exec } from "./agent/exec.ts";
import { runAgent } from "./agent/runAgent.ts";
import { IssueBudget } from "./budget.ts";
import type { Deps } from "./deps.ts";
import { runIssue } from "./graph.ts";
import { LIMITS } from "./index.ts";
import { parseIssue } from "./issue.ts";
import { artifactPublisher } from "./publisher.ts";
import { DockerVerifier } from "./verify/docker.ts";
import { verifyImageTag } from "./verify/image.ts";
import { createWorkspace } from "./workspace.ts";

const USAGE = "Usage: run-issue <issue.md> --number N [--budget USD]";

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { number: { type: "string" }, budget: { type: "string" } },
  });
  const [file] = positionals;
  const number = Number(values.number);
  const budgetUsd = values.budget === undefined ? LIMITS.maxBudgetUsd : Number(values.budget);
  if (!file || !Number.isInteger(number) || number < 0 || !(budgetUsd > 0) || budgetUsd > LIMITS.maxBudgetUsd) {
    console.error(`${USAGE}\nThe budget must be above 0 and at most ${LIMITS.maxBudgetUsd}.`);
    return 2;
  }
  if (!process.env.ANTHROPIC_API_KEY) {
    console.error("Set ANTHROPIC_API_KEY in this terminal first.");
    return 2;
  }

  const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
  const issue = parseIssue(await readFile(file, "utf8"), number);
  const workspace = await createWorkspace(repoRoot);
  try {
    const image = await verifyImageTag(workspace.baseDir);
    const inspect = await exec({
      command: { file: "docker", prefixArgs: [] },
      args: ["image", "inspect", image],
      stdin: "",
      cwd: repoRoot,
      env: { PATH: process.env.PATH ?? "", SystemRoot: process.env.SystemRoot ?? "" },
      timeoutMs: 60_000,
    });
    if (inspect.code !== 0) {
      console.error(`The verify image ${image} does not exist. Build it with: pnpm --filter factory verify-image`);
      return 2;
    }

    const budget = new IssueBudget(budgetUsd);
    const deps: Deps = {
      run: (role, request) => runAgent(role, request, { budget }),
      workspace,
      verifier: new DockerVerifier({ image, repoRoot }),
      publisher: artifactPublisher({
        runsDir: path.join(repoRoot, "runs"),
        outDir: path.join(repoRoot, ".factory-out"),
      }),
      startedAt: Date.now(),
      now: Date.now,
    };
    const final = await runIssue(issue, deps);
    const { total } = { total: final.costs.plan + final.costs.implement + final.costs.review };
    console.log(
      `Issue ${number}: ${final.result} after ${final.attempt} attempt(s), ${total.toFixed(4)} USD` +
        (final.failure ? ` (${final.failure.stage}: ${final.failure.reason})` : ""),
    );
    console.log(`Summary: runs/issue-${number}.json`);
    return final.result === "success" ? 0 : 1;
  } finally {
    await workspace.dispose();
  }
}

process.exitCode = await main();
