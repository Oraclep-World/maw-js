import { afterEach, describe, expect, test } from "bun:test";
import { buildCommandFromConfig, isSafeSessionId } from "../src/config/command-logic";

const ID = "0a1b2c3d-1111-4222-8333-444455556666";
const cfg = (cmd: string, extra: Record<string, unknown> = {}) => ({ node: "local", agents: {}, commands: { default: cmd }, ...extra }) as any;
const saved = process.env.MAW_GENERIC_ENGINES;
afterEach(() => {
  if (saved === undefined) delete process.env.MAW_GENERIC_ENGINES;
  else process.env.MAW_GENERIC_ENGINES = saved;
});

describe("explicit resumeSessionId", () => {
  for (const generic of ["1", "0"]) {
    test(`claude-like wrapper: --continue → --resume (MAW_GENERIC_ENGINES=${generic})`, () => {
      process.env.MAW_GENERIC_ENGINES = generic;
      const cmd = buildCommandFromConfig(cfg("claude-wrap --dangerously-skip-permissions --continue"), "alpha", { resumeSessionId: ID });
      expect(cmd).toBe(`claude-wrap --dangerously-skip-permissions --resume "${ID}"`);
    });

    test(`claude-like wrapper without --continue: --resume appended (MAW_GENERIC_ENGINES=${generic})`, () => {
      process.env.MAW_GENERIC_ENGINES = generic;
      expect(buildCommandFromConfig(cfg("claude-wrap"), "alpha", { resumeSessionId: ID })).toBe(`claude-wrap --resume "${ID}"`);
    });
  }

  test("wins over a configured sessionIds entry and over a fresh launch", () => {
    const cmd = buildCommandFromConfig(cfg("claude --continue", { sessionIds: { alpha: "ffffffff-0000-0000-0000-000000000000" } }), "alpha", { resumeSessionId: ID, fresh: true });
    expect(cmd).toBe(`claude --resume "${ID}"`);
  });

  test("non-claude engine is left alone", () => {
    expect(buildCommandFromConfig(cfg("codex --yolo"), "alpha", { resumeSessionId: ID })).toBe("codex --yolo");
  });

  test("unsafe id throws", () => {
    expect(() => buildCommandFromConfig(cfg("claude --continue"), "alpha", { resumeSessionId: "x; rm -rf ~" })).toThrow("invalid session id");
  });

  test("isSafeSessionId", () => {
    expect(isSafeSessionId(ID)).toBe(true);
    expect(isSafeSessionId("abcdefgh")).toBe(true);
    for (const bad of ["", "short", "-leadingdash", "has space here", "a\"quote\"bc", "x$(y)zzzz", "a/b/c/d/e/f", "a".repeat(129)]) {
      expect(isSafeSessionId(bad)).toBe(false);
    }
  });
});
