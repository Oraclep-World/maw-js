import { describe, expect, test } from "bun:test";
import { resolveMyName } from "../src/commands/shared/comm-send";

const cfg = { node: "main" } as never;
const noEnv = {} as NodeJS.ProcessEnv;

describe("resolveMyName — house name from cwd (no tmux)", () => {
  test("herdr floors path -> worktree name", () => {
    expect(resolveMyName(cfg, noEnv, "/nonexistent/floors/design/wt/kumi/src")).toBe("kumi");
  });

  test("<house>-oracle/sub/dir -> house", () => {
    expect(resolveMyName(cfg, noEnv, "/nonexistent/Oraclep-World/foodydev-oracle/sub/dir")).toBe("foodydev");
  });

  test("<house>-oracle-wt-* -> house", () => {
    expect(resolveMyName(cfg, noEnv, "/nonexistent/Oraclep-World/tinky-oracle-wt-70-hook-audit")).toBe("tinky");
  });

  test("unrelated cwd -> config.node", () => {
    expect(resolveMyName(cfg, noEnv, "/tmp")).toBe("main");
  });

  test("CLAUDE_AGENT_NAME wins over cwd", () => {
    const env = { CLAUDE_AGENT_NAME: "explicit" } as NodeJS.ProcessEnv;
    expect(resolveMyName(cfg, env, "/x/foodydev-oracle")).toBe("explicit");
  });
});
