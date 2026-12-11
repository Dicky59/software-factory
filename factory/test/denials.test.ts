import path from "node:path";
import { describe, expect, it } from "vitest";
import { toDeniedCalls } from "../src/denials.ts";

const cwd = path.resolve("/tmp/factory-ws-abc/work");

describe("toDeniedCalls", () => {
  it("keeps only the tool and a path relative to the working directory", () => {
    expect(toDeniedCalls([{ tool: "Edit", target: path.join(cwd, "package.json") }], cwd)).toEqual([
      { tool: "Edit", path: "package.json" },
    ]);
    expect(toDeniedCalls([{ tool: "Write", target: path.join(cwd, "app", "src", "a.ts") }], cwd)).toEqual([
      { tool: "Write", path: "app/src/a.ts" },
    ]);
  });

  it("never lets an absolute path, a temp directory or a user name through", () => {
    const outside = path.resolve("/Users/someone/secrets.txt");
    const result = toDeniedCalls(
      [{ tool: "Read", target: outside }, { tool: "Read", target: path.join(cwd, "..", "canary.txt") }, { tool: "Read", target: cwd }],
      cwd,
    );
    expect(result).toEqual([
      { tool: "Read", path: "(outside the working directory)" },
      { tool: "Read", path: "(outside the working directory)" },
      { tool: "Read", path: "(outside the working directory)" },
    ]);
    expect(JSON.stringify(result)).not.toMatch(/someone|factory-ws|tmp/);
  });

  it("allows a call with no path, and truncates a very long one", () => {
    expect(toDeniedCalls([{ tool: "Bash" }], cwd)).toEqual([{ tool: "Bash" }]);
    const long = toDeniedCalls([{ tool: "Edit", target: path.join(cwd, "a".repeat(500)) }], cwd);
    expect(long[0]?.path?.length).toBe(200);
  });
});
