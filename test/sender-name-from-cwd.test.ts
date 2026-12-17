import { describe, expect, test } from "bun:test";
import { resolveMyName } from "../src/commands/shared/comm-send";

const cfg = { node: "main" } as never;
const noEnv = {} as NodeJS.ProcessEnv;

describe("resolveMyName — house name from cwd (no tmux)", () => {
  test("herdr floors path -> worktree name", () => {
    expect(resolveMyName(cfg, noEnv, "/nonexistent/floors/design/wt/kumi/src", () => undefined)).toBe("kumi");
  });

  test("<house>-oracle/sub/dir -> house", () => {
    expect(resolveMyName(cfg, noEnv, "/nonexistent/Oraclep-World/foodydev-oracle/sub/dir", () => undefined)).toBe("foodydev");
  });

  test("<house>-oracle-wt-* -> house", () => {
    expect(resolveMyName(cfg, noEnv, "/nonexistent/Oraclep-World/tinky-oracle-wt-70-hook-audit", () => undefined)).toBe("tinky");
  });

  test("unrelated cwd -> config.node", () => {
    expect(resolveMyName(cfg, noEnv, "/tmp", () => undefined)).toBe("main");
  });

  test("CLAUDE_AGENT_NAME wins over cwd", () => {
    const env = { CLAUDE_AGENT_NAME: "explicit" } as NodeJS.ProcessEnv;
    expect(resolveMyName(cfg, env, "/x/foodydev-oracle")).toBe("explicit");
  });
});

describe("resolveMyName — nearest Claude ancestor cwd", () => {
  const anc = (d?: string) => () => d;

  test("ancestor cwd house wins over a non-house shell cwd", () => {
    expect(resolveMyName(cfg, noEnv, "/home/x/foodyos", anc("/w/Oraclep-World/foodydev-oracle"))).toBe("foodydev");
  });

  test("session start dir wins over shell cd into another house", () => {
    expect(resolveMyName(cfg, noEnv, "/w/ferris-oracle", anc("/w/foodydev-oracle"))).toBe("foodydev");
  });

  test("no ancestor -> old cwd behaviour", () => {
    expect(resolveMyName(cfg, noEnv, "/w/ferris-oracle", anc(undefined))).toBe("ferris");
    expect(resolveMyName(cfg, noEnv, "/tmp", anc(undefined))).toBe("main");
  });

  test("ancestor without a house name falls back to own cwd", () => {
    expect(resolveMyName(cfg, noEnv, "/w/ferris-oracle", anc("/tmp"))).toBe("ferris");
  });

  test("CLAUDE_AGENT_NAME still wins", () => {
    const env = { CLAUDE_AGENT_NAME: "explicit" } as NodeJS.ProcessEnv;
    expect(resolveMyName(cfg, env, "/x", anc("/w/foodydev-oracle"))).toBe("explicit");
  });
});

// Real /proc chain, no injected stub. Claude Code background jobs rewrite their
// process title to "claude bg-spare" (one argv0 field with a space inside), and
// run commands with a shell that cd'd elsewhere. `exec -a` fakes that title; the
// walk must stop at this fake before it reaches any real `claude` above the test.
describe("resolveMyName — real /proc ancestor chain", () => {
  const { mkdtempSync, mkdirSync, writeFileSync, realpathSync } = require("fs") as typeof import("fs");
  const { tmpdir } = require("os") as typeof import("os");
  const { join, resolve } = require("path") as typeof import("path");

  const root = realpathSync(mkdtempSync(join(tmpdir(), "maw-ancestor-")));
  const houseDir = join(root, "foodydev-oracle");
  const shellDir = join(root, "foodyos");
  mkdirSync(houseDir);
  mkdirSync(shellDir);
  const srcDir = resolve(import.meta.dir, "../src/commands/shared/comm-send");
  const cfgDir = resolve(import.meta.dir, "../src/config");
  const probe = join(root, "probe.ts");
  writeFileSync(probe, `
    import { resolveMyName } from ${JSON.stringify(srcDir)};
    import { loadConfig } from ${JSON.stringify(cfgDir)};
    console.log("NAME=" + resolveMyName(loadConfig()));
  `);

  // title process starts in the house dir; its child shell cd's to a non-house dir and runs the probe
  function nameUnder(title: string): string {
    const inner = `(cd ${shellDir} && bun ${probe})`;
    const script = `cd ${houseDir} && exec -a ${JSON.stringify(title)} bash -c ${JSON.stringify(inner)}`;
    const env = { ...process.env };
    delete env.CLAUDE_AGENT_NAME;
    delete env.TMUX;
    const r = Bun.spawnSync(["bash", "-c", script], { env });
    return /NAME=(.*)/.exec(r.stdout.toString())?.[1] ?? `<no output: ${r.stderr.toString()}>`;
  }

  test('argv0 "claude bg-spare" (real background-job title) -> house of its cwd', () => {
    expect(nameUnder("claude bg-spare")).toBe("foodydev");
  });

  test('argv0 "claude" (interactive) -> house of its cwd', () => {
    expect(nameUnder("claude")).toBe("foodydev");
  });
});
