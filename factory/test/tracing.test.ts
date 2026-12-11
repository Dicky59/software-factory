import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildGraph } from "../src/graph.ts";
import { disableTracing, tracingProblems } from "../src/tracing.ts";
import { makeDeps } from "./helpers.ts";

const TRACING = ["LANGSMITH_TRACING", "LANGCHAIN_TRACING_V2", "LANGSMITH_TRACING_V2", "LANGCHAIN_TRACING"];
const KEYS = ["LANGSMITH_API_KEY", "LANGCHAIN_API_KEY", "LANGSMITH_ENDPOINT", "LANGCHAIN_ENDPOINT", "LANGSMITH_PROJECT", "LANGCHAIN_PROJECT"];
const saved = Object.fromEntries([...TRACING, ...KEYS].map((name) => [name, process.env[name]]));

const enable = () => {
  for (const name of TRACING) process.env[name] = "true";
  for (const name of KEYS) process.env[name] = "set";
};

beforeEach(enable);
afterEach(() => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

describe("LangSmith tracing is off", () => {
  it("is detected when enabled", () => {
    expect(tracingProblems().length).toBe(TRACING.length + KEYS.length);
  });

  it("is switched off, and its keys removed, by disableTracing", () => {
    disableTracing();
    expect(tracingProblems()).toEqual([]);
    for (const name of TRACING) expect(process.env[name]).toBe("false");
    for (const name of KEYS) expect(process.env[name]).toBeUndefined();
  });

  it("is switched off when the graph is built, even if something enabled it first", () => {
    buildGraph(makeDeps().deps);
    expect(tracingProblems()).toEqual([]);
  });

  it("is switched off by merely importing the graph module", async () => {
    vi.resetModules();
    enable();
    await import("../src/graph.ts");
    expect(tracingProblems()).toEqual([]);
  });
});
