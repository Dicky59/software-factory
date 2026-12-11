import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Publisher } from "./deps.ts";
import { runSummarySchema } from "./summary.ts";

/** Writes `runs/issue-N.json` and, on success, `<outDir>/issue-N.patch`. The PR is milestone 5. */
export function artifactPublisher(options: { runsDir: string; outDir: string }): Publisher {
  const writeSummary = async (number: number, summary: unknown) => {
    await mkdir(options.runsDir, { recursive: true });
    const parsed = runSummarySchema.parse(summary);
    await writeFile(path.join(options.runsDir, `issue-${number}.json`), `${JSON.stringify(parsed, null, 2)}\n`);
  };
  return {
    async publish({ issue, patch, summary }) {
      await mkdir(options.outDir, { recursive: true });
      await writeFile(path.join(options.outDir, `issue-${issue.number}.patch`), patch);
      await writeSummary(issue.number, summary);
    },
    async recordFailure({ issue, summary }) {
      await writeSummary(issue.number, summary);
    },
  };
}
