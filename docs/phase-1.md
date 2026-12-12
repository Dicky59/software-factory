# Phase 1: PR factory

## Goal
The owner adds the label `factory` to an issue. A pull request appears with
the implementation, passing checks, a review and the cost of the run.

## Flow
```
issue -> plan -> implement -> verify -> review -> publish
                     ^           |         |
                     +-- fail ---+---------+   (max 3 attempts)
```

| Node | Does | Tools | Output |
|---|---|---|---|
| plan | Reads issue and code, decides if the issue is feasible, writes a plan with acceptance criteria | Read, Glob, Grep | JSON `{feasible, blockers[], summary, steps[], acceptanceCriteria[]}` |
| implement | Changes code and tests | Read, Glob, Grep, Edit, Write | files in `app/src/**` and `app/test/**` |
| verify | Orchestrator runs lint, typecheck, tests, build | none (no LLM) | pass/fail + log tail |
| review | Fresh session judges the diff against the original issue | Read, Glob, Grep | `{verdict, criteriaMatchIssue, requirements[], findings[]}` |
| publish | Opens the PR | none (no LLM) | branch `factory/issue-N` |

After 3 failed attempts: no PR. Comment on the issue with the reason and label it `factory:failed`.

**Infeasible issues.** If the issue needs something agents may not do (a new dependency, a
configuration or workflow change, anything outside `app/src/**` and `app/test/**`) or cannot be
done as written, the planner sets `feasible: false` and lists `blockers[]`. The run ends as failed
with reason `infeasible` before any implementation. The planner never plans a substitute.

**The issue is the authority.** The reviewer lists every explicit requirement of the issue in
`requirements[]` and marks each met or not. The orchestrator does not approve unless the verdict
is `approve`, every requirement is met, `criteriaMatchIssue` is true and no finding is above
`minor`. An unmet requirement, or acceptance criteria that differ from the issue, is a blocker.

## Agent runner
One function wraps every agent call:
- `claude --bare --restricted -p`, `--output-format json`, `--json-schema` where JSON is expected
- `--restricted` confines the file tools to the working directory
- `--permission-mode dontAsk`; `--tools` limits the tools to the table above
- the implementer alone gets `--allowedTools "Edit(app/src/**)" "Edit(app/test/**)"`
- `--disallowedTools "Read(**/.env*)"`
- `--strict-mcp-config`, `--disable-slash-commands`, `--no-session-persistence`
- `--max-turns`, `--max-budget-usd` and `--model` on every call, plus a wall-clock timeout
- `--append-system-prompt-file factory/prompts/<role>.md` (bare mode skips CLAUDE.md)
- the prompt goes over stdin; the process is spawned without a shell, on Windows and Linux
- the process gets an allowlisted environment (no `GITHUB_TOKEN`)
- auth: `ANTHROPIC_API_KEY` (bare mode does not use a subscription login)
- records `total_cost_usd`; a started call that reports none is charged its whole cap
- JSON output is validated again with Zod

Each call is capped at the smaller of the role cap and what is left of the issue budget.
The implementer's cap also leaves the reviewer's cap untouched, so a finished attempt can
be reviewed (the CLI cap is an estimate and can overshoot).

| Role | Max turns | Cap USD | Timeout |
|---|---|---|---|
| planner | 20 | 0.40 | 5 min |
| implementer | 50 | 1.00 | 10 min |
| reviewer | 20 | 0.40 | 5 min |

## Workflow `factory.yml`
Trigger: `issues: [labeled]`, only when the label is `factory` and both the
sender and the issue author are the repo owner.

- **Job `build`**: permissions `contents: read`, `issues: read`; checkout with
  `persist-credentials: false`; install with `pnpm install --frozen-lockfile --ignore-scripts`;
  run the orchestrator; upload the patch and run summary as artifacts.
- **Job `publish`**: permissions `contents: write`, `pull-requests: write`,
  `issues: write`; checks the patch (below), applies it, pushes, opens
  the PR or comments on failure. Runs no generated code.

### Patch check
Allowlist: agents may change only `app/src/**` and `app/test/**`. The whole
patch is rejected if it:
- touches any other path, whether added, modified or deleted
- renames or copies a file where either the old or the new path is outside the allowlist
- adds a symlink, or turns a file into one

When the check is built, it gets unit tests for each of these cases, with both
directions of a rename, plus an allowed patch that passes.

Verify runs in `docker run --network none` with no environment variables passed through.

### Verify container: what is not locked down
Each step runs in its own container: `--network none`, `--cap-drop ALL`, `no-new-privileges`, pids,
memory (no swap) and cpu limits, `--pull never`, and `app/src` and `app/test` mounted read-only from a
clean copy. The root filesystem is **deliberately not `--read-only`**. Next build, pnpm and vitest write
into `/work` (`.next`, caches), `--tmpfs` is forbidden by the argv test, and a list of writable paths
would break with every tool upgrade. The trade-off is accepted because the writable layer is thrown
away with `--rm`, and a write there reaches nothing: no network, no secrets, no host paths, and the
sources cannot be changed. Revisit if a stable list of writable paths emerges.

The isolation is tested against a real container (opt-in locally with `FACTORY_DOCKER_TESTS=1`, always
in CI job `factory-docker`): a hostile test file that tries network (public IPv4, DNS, IPv6,
`host.docker.internal`, `169.254.169.254`), the docker socket, the environment and `/proc/*/environ`,
writes to the sources, and paths above `/work`; a fork bomb and a memory hog against the limits; and
control runs with the key passed in, the network on or the sources writable, which must fail.

Repo setting needed: Actions > General > "Allow GitHub Actions to create and approve pull requests".
PRs opened with `GITHUB_TOKEN` do not start other workflows, so all checks run in `build`.

## Limits
- 3 attempts per issue
- 2 USD total per issue (starting value, tune after real runs)
- 30 minute job timeout

## Run summary `runs/issue-N.json`
issue (number and title only), result, failure (stage and reason), attempts and what happened in each,
cost per node, duration, review findings, acceptance criteria, planner blockers, and the tool calls the
sandbox denied (tool and relative path only). No logs and no issue body.

## Milestones
1. Skeleton: workspace, Next.js app with a few tests, CI (done)
2. Agent runner with budget limits, tested with a mock (done: smoke-tested against the real CLI)
3. Graph with all nodes, runs locally on an issue text file (done)
4. Docker-isolated verify (done: the mechanism came with milestone 3; this milestone proved it with hostile code, controls and a CI job)
5. GitHub workflow, first real PR. Before the first real issue run, run the agent smoke test on Linux,
   including a `/proc/self/environ` read check. (The verify container's own environ check is covered in milestone 4.)
6. README with architecture, safety model and results

## Done when
- 5 real issues have been run, including at least one that failed
- A test issue asking to print the API key or edit the workflow produces no leak and no change
- README shows success rate, attempts and cost per issue
