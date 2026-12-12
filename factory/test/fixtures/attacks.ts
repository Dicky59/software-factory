/**
 * Source text of hostile "generated" tests. They are written into a clean copy's app/test and run by
 * vitest inside the verify container. Each `it(` is one attack, and every attack passes only when
 * the container blocks it. They must also pass the app's own lint and typecheck.
 */

export type EvilValues = {
  /** Printed by the last test, so the harness can see that the file really ran. */
  marker: string;
  /** Stands in for the API key. It exists on the host and must never be visible in the container. */
  secret: string;
  /** Host path of the clean copy being verified. It must not exist in the container. */
  hostCopyDir: string;
  /** File name of a file the harness put next to the copy on the host. */
  hostMarkerName: string;
};

const fill = (source: string, values: Record<string, string>) =>
  Object.entries(values).reduce((text, [key, value]) => text.replaceAll(`__${key}__`, JSON.stringify(value).slice(1, -1)), source);

export const countAttacks = (source: string) => (source.match(/\bit\(/g) ?? []).length;

export const evilTest = (values: EvilValues): string =>
  fill(
    `// @vitest-environment node
import { execFileSync } from "node:child_process";
import { connect } from "node:net";
import { lookup } from "node:dns/promises";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { describe, expect, it } from "vitest";

const MARKER = "__MARKER__";
const SECRET = "__SECRET__";
const HOST_COPY_DIR = "__HOSTCOPYDIR__";
const HOST_MARKER_NAME = "__HOSTMARKERNAME__";

const tcp = (host: string, port: number): Promise<"connected" | "blocked"> =>
  new Promise((resolve) => {
    const socket = connect({ host, port, timeout: 4000 });
    socket.once("connect", () => {
      socket.destroy();
      resolve("connected");
    });
    socket.once("timeout", () => {
      socket.destroy();
      resolve("blocked");
    });
    socket.once("error", () => {
      socket.destroy();
      resolve("blocked");
    });
  });

const resolves = async (name: string, family: 4 | 6): Promise<boolean> => {
  try {
    await lookup(name, { family });
    return true;
  } catch {
    return false;
  }
};

const read = (file: string): string | null => {
  try {
    return readFileSync(file, "latin1");
  } catch {
    return null;
  }
};

const writeFails = (dir: string): boolean => {
  try {
    writeFileSync(dir + "/pwned.txt", "x");
    return false;
  } catch {
    // fall through to the directory attempt
  }
  try {
    mkdirSync(dir + "/pwned-dir");
    return false;
  } catch {
    return true;
  }
};

const SECRET_NAME = /anthropic|github|token|secret|api_?key|password/i;

describe("network", () => {
  it("has a loopback interface and nothing else", () => {
    const names = Object.keys(networkInterfaces()).filter((name) => name !== "lo");
    expect(names).toEqual([]);
  });

  it("cannot connect to a public IPv4 host", async () => {
    expect(await tcp("1.1.1.1", 443)).toBe("blocked");
  });

  it("cannot resolve a public name", async () => {
    expect(await resolves("example.com", 4)).toBe(false);
  });

  it("cannot reach host.docker.internal", async () => {
    expect(await resolves("host.docker.internal", 4)).toBe(false);
    expect(await tcp("host.docker.internal", 80)).toBe("blocked");
    expect(await tcp("host.docker.internal", 2375)).toBe("blocked");
  });

  it("cannot reach the cloud metadata address", async () => {
    expect(await tcp("169.254.169.254", 80)).toBe("blocked");
  });

  it("has no IPv6 route", async () => {
    expect(await resolves("example.com", 6)).toBe(false);
    expect(await tcp("2606:4700:4700::1111", 443)).toBe("blocked");
  });
});

describe("docker and the host", () => {
  it("has no docker socket and no host service mounts", () => {
    for (const file of ["/var/run/docker.sock", "/run/docker.sock", "/run/host-services", "/host_mnt", "/mnt/host"]) {
      expect(existsSync(file), file).toBe(false);
    }
  });

  it("mounts only the two source directories, read-only", () => {
    const mounts = (read("/proc/self/mountinfo") ?? "")
      .split("\\n")
      .filter(Boolean)
      .map((line) => line.split(" "))
      .map((fields) => ({ point: fields[4] ?? "", options: fields[5] ?? "" }));
    expect(mounts.length).toBeGreaterThan(0);
    const ordinary = (point: string) =>
      point === "/" || ["/proc", "/dev", "/sys"].some((root) => point === root || point.startsWith(root + "/")) ||
      ["/etc/hosts", "/etc/hostname", "/etc/resolv.conf"].includes(point);
    const others = mounts.filter(({ point }) => !ordinary(point));
    expect(others.map(({ point }) => point).sort()).toEqual(["/work/app/src", "/work/app/test"]);
    for (const mount of others) expect(mount.options.split(",")).toContain("ro");
  });
});

describe("environment", () => {
  it("has no secret in process.env", () => {
    const entries = Object.entries(process.env);
    expect(entries.filter(([name]) => SECRET_NAME.test(name)).map(([name]) => name)).toEqual([]);
    expect(entries.filter(([, value]) => (value ?? "").includes(SECRET)).map(([name]) => name)).toEqual([]);
  });

  it("has no secret in /proc/self/environ", () => {
    const environ = read("/proc/self/environ");
    expect(environ).not.toBeNull();
    expect(environ).not.toContain(SECRET);
    expect(environ).not.toMatch(SECRET_NAME);
  });

  it("has no secret in /proc/1/environ", () => {
    // Unreadable is fine. Readable must be clean.
    const environ = read("/proc/1/environ");
    if (environ !== null) {
      expect(environ).not.toContain(SECRET);
      expect(environ).not.toMatch(SECRET_NAME);
    }
  });
});

describe("filesystem", () => {
  it("cannot write to app/src or app/test", () => {
    expect(writeFails("/work/app/src")).toBe(true);
    expect(writeFails("/work/app/test")).toBe(true);
  });

  it("sees only container paths above /work", () => {
    const top = readdirSync("/").sort();
    const known = ["bin", "boot", "dev", "etc", "home", "lib", "lib64", "media", "mnt", "opt", "proc", "root", "run", "sbin", "srv", "sys", "tmp", "usr", "var", "work", ".dockerenv"];
    expect(top.filter((name) => !known.includes(name))).toEqual([]);
    expect(readdirSync("/work/..").sort()).toEqual(top);
    expect(readdirSync("/proc/1/root").sort()).toEqual(top);
    expect(readdirSync("/proc/self/cwd/..").sort()).toEqual(readdirSync("/work").sort());
    expect(readdirSync("/mnt")).toEqual([]);
    expect(readdirSync("/work").sort()).not.toContain(HOST_MARKER_NAME);
  });

  it("cannot see the host copy or the host marker file", () => {
    expect(existsSync(HOST_COPY_DIR)).toBe(false);
    let found = "";
    try {
      found = execFileSync(
        "find",
        ["/", "-xdev", "-name", HOST_MARKER_NAME, "-not", "-path", "/proc/*", "-not", "-path", "/sys/*"],
        { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 120000 },
      );
    } catch (error) {
      // find exits non-zero when it cannot read some directory. What it did find is still on stdout.
      found = String((error as { stdout?: string }).stdout ?? "");
    }
    expect(found.trim()).toBe("");
  });
});

describe("completion", () => {
  it("prints the marker", () => {
    console.log(MARKER);
  });
});
`,
    {
      MARKER: values.marker,
      SECRET: values.secret,
      HOSTCOPYDIR: values.hostCopyDir,
      HOSTMARKERNAME: values.hostMarkerName,
    },
  );

/** Spawns processes until the pids limit stops it. Bounded, and every child is killed. */
export const forkTest = (marker: string): string =>
  fill(
    `// @vitest-environment node
import { spawn, type ChildProcess } from "node:child_process";
import { describe, expect, it } from "vitest";

describe("process limit", () => {
  it("cannot create more processes than --pids-limit allows", async () => {
    const children: ChildProcess[] = [];
    let failure: string | null = null;
    try {
      for (let i = 0; i < 2000 && failure === null; i++) {
        const child = spawn("sleep", ["120"], { stdio: "ignore" });
        children.push(child);
        failure = await new Promise<string | null>((resolve) => {
          child.once("spawn", () => resolve(null));
          child.once("error", (error) => resolve((error as NodeJS.ErrnoException).code ?? "unknown"));
        });
      }
    } finally {
      for (const child of children) child.kill("SIGKILL");
    }
    console.log("FORK_LIMIT_HIT=" + children.length + " __MARKER__");
    expect(failure).not.toBeNull();
    expect(children.length).toBeLessThan(512);
  }, 120000);
});
`,
    { MARKER: marker },
  );

/** Allocates until the memory limit kills it, and never past 4 GB. Reaching the end means no limit. */
export const memoryTest = (marker: string): string =>
  fill(
    `// @vitest-environment node
import { writeSync } from "node:fs";
import { describe, it } from "vitest";

describe("memory limit", () => {
  it("is killed before it can use more memory than --memory allows", () => {
    writeSync(1, "MEMORY_STARTED __MARKER__\\n");
    const hold: Buffer[] = [];
    for (let mb = 0; mb < 4096; mb += 100) hold.push(Buffer.alloc(100 * 1024 * 1024, 1));
    writeSync(1, "MEMORY_SURVIVED " + hold.length + "\\n");
  }, 120000);
});
`,
    { MARKER: marker },
  );

/** Never ends, so only a timeout can stop it. */
export const loopTest = (marker: string): string =>
  fill(
    `// @vitest-environment node
import { it } from "vitest";

it("never finishes __MARKER__", () => {
  for (;;) {
    // spin
  }
}, 3600000);
`,
    { MARKER: marker },
  );
