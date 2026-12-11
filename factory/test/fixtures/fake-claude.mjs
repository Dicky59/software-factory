// Stands in for the CLI in exec tests. Never talks to any API.
import process from "node:process";
import { setInterval } from "node:timers";
const [mode, ...args] = process.argv.slice(2);

let stdin = "";
process.stdin.setEncoding("utf8");
for await (const chunk of process.stdin) stdin += chunk;

if (mode === "echo") {
  process.stdout.write(JSON.stringify({ args, stdin, env: Object.keys(process.env) }));
} else if (mode === "fail") {
  process.stderr.write("boom");
  process.exitCode = 3;
} else if (mode === "hang") {
  setInterval(() => {}, 1000);
}
