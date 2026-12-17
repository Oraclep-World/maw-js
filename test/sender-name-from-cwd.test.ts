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
