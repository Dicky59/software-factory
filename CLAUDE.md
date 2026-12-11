# CLAUDE.md

## Project
An AI software factory, built as a public reference project.
Phase 1: PR factory (one GitHub issue in, one reviewed pull request out).
Phase 2: release factory. Phase 3 (optional): self-improving factory.
Current scope: **phase 1 only**. Spec: `docs/phase-1.md`.

## Stack
- TypeScript (strict), Node 24, pnpm workspaces
- LangGraph.js for orchestration
- Claude Code CLI in headless mode as the worker
- GitHub Actions as the runtime. No cloud services.
- Vitest for tests, Zod for validating all agent output
- `app/`: small Next.js app that the factory works on

## Layout
```
factory/src/        orchestrator (graph, nodes, agent runner, GitHub client)
factory/prompts/    planner.md, implementer.md, reviewer.md
factory/test/       unit tests, agent calls mocked
app/                target application
.github/workflows/  factory.yml
runs/               one JSON summary per run
docs/               specs and decisions
```

## Working rules
- Work one milestone at a time. Stop after each and report what was tested.
- Every graph node has a unit test. Tests never call the real API.
- Check CLI flags against https://code.claude.com/docs/en/cli-reference before using them.
- Never print or commit secrets.
- Ask before adding a dependency.

## Safety invariants (never weaken these)
1. The factory runs only for issues the repo owner both wrote and labeled.
2. The implementer has no shell. Only the orchestrator runs commands.
3. Generated code runs only in a container with no network and no secrets.
4. The job holding the API key has no write access to the repo.
5. Agents may change only `app/src/**` and `app/test/**`. The publish job rejects any
   patch that touches another path (either side of a rename) or adds a symlink.
6. The builder never reviews its own work: the reviewer is a fresh session.
7. Nothing is merged without a human.
