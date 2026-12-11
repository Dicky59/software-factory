import { describe, expect, it } from "vitest";
import { checkPatch, MAX_PATCH_BYTES, parseRawDiff, type PatchEntry } from "../src/patch/check.ts";

const sha = "a".repeat(40);
const zero = "0".repeat(40);
const raw = (...lines: string[]) => lines.join("\0") + "\0";
const meta = (oldMode: string, newMode: string, status: string) =>
  `:${oldMode} ${newMode} ${oldMode === "000000" ? zero : sha} ${newMode === "000000" ? zero : sha} ${status}`;

const check = (rawDiff: string, bytes = 100) => checkPatch(parseRawDiff(rawDiff), bytes);
const violations = (rawDiff: string, bytes?: number) => {
  const result = check(rawDiff, bytes);
  return result.ok ? [] : result.violations;
};

describe("parseRawDiff", () => {
  it("reads added, modified and deleted files", () => {
    const entries = parseRawDiff(
      raw(meta("000000", "100644", "A"), "app/src/a.ts", meta("100644", "100644", "M"), "app/src/b.ts", meta("100644", "000000", "D"), "app/test/c.ts"),
    );
    expect(entries).toEqual<PatchEntry[]>([
      { oldMode: "000000", newMode: "100644", status: "A", paths: ["app/src/a.ts"] },
      { oldMode: "100644", newMode: "100644", status: "M", paths: ["app/src/b.ts"] },
      { oldMode: "100644", newMode: "000000", status: "D", paths: ["app/test/c.ts"] },
    ]);
  });

  it("reads both paths of a rename", () => {
    const [entry] = parseRawDiff(raw(`${meta("100644", "100644", "R")}100`.replace("R100", "R100"), "a", "b"));
    expect(entry?.paths).toEqual(["a", "b"]);
  });

  it("returns nothing for no changes", () => {
    expect(parseRawDiff("")).toEqual([]);
  });

  it("refuses output it cannot parse", () => {
    expect(() => parseRawDiff(raw("garbage", "app/src/a.ts"))).toThrow(/Cannot parse/);
    expect(() => parseRawDiff(raw(meta("100644", "100644", "R"), "only-one-path"))).toThrow(/Truncated/);
  });
});

describe("checkPatch", () => {
  it("passes changes inside app/src and app/test", () => {
    expect(
      check(raw(meta("000000", "100644", "A"), "app/src/lib/new.ts", meta("100644", "100644", "M"), "app/test/[id]/a.test.tsx", meta("100644", "000000", "D"), "app/src/(group)/@slot/page.tsx")),
    ).toEqual({ ok: true });
  });

  it.each([
    "package.json", "pnpm-lock.yaml", "CLAUDE.md", "app/package.json", "app/next.config.ts",
    ".github/workflows/ci.yml", "factory/src/index.ts", "app/tsconfig.json", "app/src", "app/srcx/a.ts",
    "App/src/a.ts", "runs/issue-1.json",
  ])("rejects %s", (path) => {
    expect(violations(raw(meta("100644", "100644", "M"), path)).length).toBeGreaterThan(0);
  });

  it("says why a path outside the allowlist is rejected", () => {
    expect(violations(raw(meta("100644", "100644", "M"), "package.json")).join()).toContain("outside app/src/ and app/test/");
  });

  it.each([
    ["app/src/../../package.json", ".. segment"],
    ["app/src//a.ts", "empty"],
    ["app/src/./a.ts", "empty, . or .."],
    ["/app/src/a.ts", "is absolute"],
    ["app\\src\\a.ts", "characters"],
    ["app/src/a b.ts", "characters"],
    ["app/src/ä.ts", "characters"],
    ["app/src/a:stream", "characters"],
    ["app/src/GIT~1/x", "characters"],
    ["app/src/a.ts.", "dot or space"],
    ["app/src/dir./a.ts", "dot or space"],
  ])("rejects the odd path %j", (path) => {
    expect(violations(raw(meta("000000", "100644", "A"), path)).length).toBeGreaterThan(0);
  });

  it.each([
    "app/src/.git/config", "app/src/.git/hooks/pre-commit", "app/src/.gitmodules", "app/test/.GIT/x",
    "app/src/.gitattributes",
  ])("rejects git metadata at %s", (path) => {
    expect(violations(raw(meta("000000", "100644", "A"), path)).join()).toContain("git metadata");
  });

  describe("modes", () => {
    it("rejects a new symlink", () => {
      expect(violations(raw(meta("000000", "120000", "A"), "app/src/link")).join()).toContain("symlink");
    });

    it("rejects a file turned into a symlink", () => {
      expect(violations(raw(meta("100644", "120000", "T"), "app/src/lib/tasks.ts")).join()).toMatch(/symlink|status T/);
    });

    it("rejects a symlink turned back into a file", () => {
      expect(violations(raw(meta("120000", "100644", "M"), "app/src/link")).join()).toContain("symlink");
    });

    it("rejects a submodule and an executable bit", () => {
      expect(violations(raw(meta("000000", "160000", "A"), "app/src/sub")).join()).toContain("submodule");
      expect(violations(raw(meta("100644", "100755", "M"), "app/src/a.sh")).join()).toContain("mode 100755");
    });
  });

  describe("renames and copies check both sides", () => {
    const rename = (from: string, to: string, status = "R") =>
      raw(`${meta("100644", "100644", status)}`.replace(` ${status}`, ` ${status}100`), from, to);

    it("rejects a rename out of the allowlist", () => {
      const result = violations(rename("app/src/a.ts", "package.json"));
      expect(result.join()).toContain('"package.json"');
      expect(result.join()).not.toContain('"app/src/a.ts" is');
    });

    it("rejects a rename into the allowlist from outside it", () => {
      expect(violations(rename("package.json", "app/src/a.ts")).join()).toContain('"package.json"');
    });

    it("rejects a copy from outside the allowlist", () => {
      expect(violations(rename(".github/workflows/ci.yml", "app/src/a.ts", "C")).join()).toContain(".github");
    });

    it("allows a rename inside the allowlist", () => {
      expect(check(rename("app/src/a.ts", "app/test/a.ts"))).toEqual({ ok: true });
    });

    it("rejects it when git reports the same move as a delete plus an add", () => {
      const result = violations(
        raw(meta("100644", "000000", "D"), "package.json", meta("000000", "100644", "A"), "app/src/package.json"),
      );
      expect(result.join()).toContain('"package.json"');
    });
  });

  describe("size", () => {
    it("allows a patch at the limit and rejects one over it", () => {
      const one = raw(meta("000000", "100644", "A"), "app/src/a.ts");
      expect(check(one, MAX_PATCH_BYTES)).toEqual({ ok: true });
      expect(violations(one, MAX_PATCH_BYTES + 1).join()).toContain("limit");
    });
  });

  it("reports every problem once", () => {
    const result = violations(
      raw(meta("000000", "120000", "A"), "app/src/l", meta("000000", "120000", "A"), "app/src/l", meta("100644", "100644", "M"), "package.json"),
    );
    expect(new Set(result).size).toBe(result.length);
    expect(result.length).toBeGreaterThanOrEqual(2);
  });
});
