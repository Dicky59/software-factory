/**
 * The orchestrator holds the Anthropic key, so nothing may report to a tracing service.
 * LangChain packages read these variables; we switch them off and drop any tracing keys.
 */
const TRACING_KEYS = [
  "LANGSMITH_API_KEY", "LANGCHAIN_API_KEY", "LANGSMITH_ENDPOINT", "LANGCHAIN_ENDPOINT",
  "LANGSMITH_PROJECT", "LANGCHAIN_PROJECT",
];

export function disableTracing(env: NodeJS.ProcessEnv = process.env): void {
  env.LANGSMITH_TRACING = "false";
  env.LANGCHAIN_TRACING_V2 = "false";
  env.LANGSMITH_TRACING_V2 = "false";
  env.LANGCHAIN_TRACING = "false";
  for (const key of TRACING_KEYS) delete env[key];
}

export function tracingProblems(env: NodeJS.ProcessEnv = process.env): string[] {
  const flags = ["LANGSMITH_TRACING", "LANGCHAIN_TRACING_V2", "LANGSMITH_TRACING_V2", "LANGCHAIN_TRACING"];
  return [
    ...flags.filter((name) => env[name] !== "false").map((name) => `${name} is not "false"`),
    ...TRACING_KEYS.filter((name) => env[name] !== undefined).map((name) => `${name} is set`),
  ];
}

// Before any LangChain code can read the environment.
disableTracing();
