import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { IMAGE_FILES, imageTagFor, inImage } from "../src/verify/image.ts";

const tree = (files: Record<string, string>) =>
  Object.entries(files).map(([file, sha]) => `100644 blob ${sha}\t${file}`).join("\n");

const base = {
  "package.json": "1", "pnpm-lock.yaml": "2", "pnpm-workspace.yaml": "3", "tsconfig.base.json": "4",
  "factory/package.json": "5", "factory/docker/verify.Dockerfile": "6",
  "app/package.json": "7", "app/next.config.ts": "8", "app/src/lib/tasks.ts": "9", "app/test/a.test.ts": "a",
  "factory/src/index.ts": "b", "docs/phase-1.md": "c",
};
const tag = (change: Record<string, string> = {}) => imageTagFor(tree({ ...base, ...change }));

describe("verify image tag", () => {
  it("does not change when only mounted or unrelated files change", () => {
    for (const file of ["app/src/lib/tasks.ts", "app/test/a.test.ts", "factory/src/index.ts", "docs/phase-1.md"]) {
      expect(tag({ [file]: "changed" })).toBe(tag());
    }
    expect(tag({ "app/src/lib/new.ts": "new", "runs/issue-1.json": "x" })).toBe(tag());
  });

  it("changes when anything the image is built from changes", () => {
    for (const file of [...IMAGE_FILES, "app/package.json", "app/next.config.ts"]) {
      expect(tag({ [file]: "changed" })).not.toBe(tag());
    }
    expect(tag({ "app/eslint.config.mjs": "new" })).not.toBe(tag());
  });

  it("has the shape of an image tag", () => {
    expect(tag()).toMatch(/^factory-verify:[0-9a-f]{16}$/);
  });
});

describe("the Dockerfile and the tag agree", () => {
  const dockerfile = readFileSync(fileURLToPath(new URL("../docker/verify.Dockerfile", import.meta.url)), "utf8");
  const copied = [...dockerfile.matchAll(/^COPY\s+(?:--\S+\s+)*(.+?)\s+\S+\s*$/gm)].flatMap((m) => m[1]!.split(/\s+/));

  it("copies only files and directories the tag covers", () => {
    expect(copied.length).toBeGreaterThan(0);
    for (const item of copied) {
      const covered = IMAGE_FILES.includes(item) || item === "app/";
      expect(covered, `${item} is copied but not in the tag`).toBe(true);
    }
  });

  it("lists nothing in the tag that the Dockerfile does not copy, apart from the Dockerfile", () => {
    for (const file of IMAGE_FILES.filter((f) => f !== "factory/docker/verify.Dockerfile")) {
      expect(copied, `${file} is in the tag but not copied`).toContain(file);
    }
  });

  it("lists files that exist", () => {
    const root = fileURLToPath(new URL("../../", import.meta.url));
    for (const file of IMAGE_FILES) expect(existsSync(root + file), file).toBe(true);
    expect(inImage("app/src/x.ts")).toBe(false);
  });
});
