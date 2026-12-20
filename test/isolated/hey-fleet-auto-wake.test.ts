/**
 * hey-fleet-auto-wake.test.ts — #736 Phase 1.2.
 *
 * Verifies cmdSend silently auto-wakes fleet-known targets when no local
 * session exists yet — parity with `maw view` / `maw a` (view/impl.ts:107).
 *
 * Mocked seams: src/sdk, src/config,
 *   src/core/runtime/hooks, src/commands/shared/comm-log-feed,
 *   src/commands/shared/wake-resolve, src/commands/shared/wake-cmd.
 *
 * process.exit is stubbed to throw "__exit__:<code>" so the harness survives
 * branches that would otherwise terminate the runner.
 */
import { describe, test, expect, mock, beforeEach, afterEach, afterAll } from "bun:test";
import { join } from "path";

// ─── Gate ────────────────────────────────────────────────────────────────────

let mockActive = false;

// ─── Capture real module refs BEFORE any mock.module installs ────────────────

// ─── Mutable stubs ───────────────────────────────────────────────────────────

let sendKeysCalls: Array<{ target: string; text: string }> = [];
let listSessionsReturn: Array<{ name: string; windows: { index: number; name: string; active: boolean }[] }> = [];
let resolveTargetReturn: { type: string; target: string; node?: string } = { type: "local", target: "test-session:oracle.0" };
let fleetKnown: Set<string> = new Set();
let cmdWakeCalls: Array<{ oracle: string; opts: unknown }> = [];
let listSessionsCallCount = 0;
let listSessionsAfterWake: Array<{ name: string; windows: { index: number; name: string; active: boolean }[] }> | null = null;
let previousAgentName: string | undefined;
let previousSshClient: string | undefined;
let previousSshConnection: string | undefined;
let previousSshTty: string | undefined;

// ─── Mocks ───────────────────────────────────────────────────────────────────

mock.module(join(import.meta.dir, "../../src/sdk"), () => ({
  capture: async () => "",
  resolveTarget: () => resolveTargetReturn,
  isAgentCommand: (cmd: string | null | undefined) => ["claude", "codex", "node"].includes((cmd ?? "").trim()),
  sendKeys: async (target: string, text: string) => {
    if (!mockActive) return;
    sendKeysCalls.push({ target, text });
  },
  getPaneCommand: async () => "claude",
  listSessions: async () => {
    if (!mockActive) return [];
    listSessionsCallCount++;
    if (listSessionsCallCount > 1 && listSessionsAfterWake) return listSessionsAfterWake;
    return listSessionsReturn;
  },
  findPeerForTarget: async () => null,
  curlFetch: async () => ({ ok: false, status: 500, data: {} }),
  runHook: async () => {},
  hostExec: async () => "",
}));

mock.module(join(import.meta.dir, "../../src/config"), () => {
  const { mockConfigModule } = require("../helpers/mock-config");
  return mockConfigModule(() => ({ node: "test-node", port: 3456, commands: { default: "claude" } }));
});

mock.module(join(import.meta.dir, "../../src/core/runtime/hooks"), () => ({
  runHook: async () => {},
}));

mock.module(join(import.meta.dir, "../../src/commands/shared/comm-log-feed"), () => ({
  logMessage: () => {},
  emitFeed: () => {},
}));

mock.module(join(import.meta.dir, "../../src/commands/shared/wake-resolve"), () => ({
  resolveFleetSession: (oracle: string) => fleetKnown.has(oracle) ? `${oracle}-session` : null,
  findReusableWorktreeBySlug: () => null,
}));

// Sub-PR 4 of #841: comm-send now consults OracleManifest's `findOracle()`
// for the local-scope auto-wake branch. Mock it to mirror the same fleetKnown
// set the legacy wake-resolve mock above used.
mock.module(join(import.meta.dir, "../../src/lib/oracle-manifest"), () => ({
  loadManifestCached: () => [],
  findOracle: (oracle: string) => {
    if (!fleetKnown.has(oracle)) return undefined;
    return {
      name: oracle,
      sources: ["fleet"],
      isLive: false,
      hasFleetConfig: true,
      session: `${oracle}-session`,
      window: `${oracle}-oracle`,
    };
  },
}));

mock.module(join(import.meta.dir, "../../src/commands/shared/wake-cmd"), () => ({
  cmdWake: async (oracle: string, opts: unknown) => {
    cmdWakeCalls.push({ oracle, opts });
    return `${oracle}-session`;
  },
}));

// Bun.sleep intercept — keep tests fast
const origSleep = Bun.sleep.bind(Bun);
(Bun as unknown as { sleep: (ms: number) => Promise<void> }).sleep = async () => {};

// ─── Imports (after mocks) ────────────────────────────────────────────────────

type CmdSendModule = typeof import("../../src/commands/shared/comm-send");
let cmdSendModule: Promise<CmdSendModule> | null = null;

function getCmdSendModule(): Promise<CmdSendModule> {
  if (!cmdSendModule) cmdSendModule = import("../../src/commands/shared/comm-send");
  return cmdSendModule;
}

// ─── Harness ─────────────────────────────────────────────────────────────────

const origExit = process.exit;
const origErr = console.error;
const origLog = console.log;

let exitCode: number | undefined;
let errs: string[] = [];
let logs: string[] = [];

async function run(fn: () => Promise<unknown>): Promise<void> {
  exitCode = undefined; errs = []; logs = [];
  console.error = (...a: unknown[]) => { errs.push(a.map(String).join(" ")); };
  console.log = (...a: unknown[]) => { logs.push(a.map(String).join(" ")); };
  (process as unknown as { exit: (c?: number) => never }).exit =
    (c?: number): never => { exitCode = c ?? 0; throw new Error("__exit__:" + exitCode); };
  try { await fn(); }
  catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (!msg.startsWith("__exit__")) throw e;
  } finally {
    console.error = origErr;
    console.log = origLog;
    (process as unknown as { exit: typeof origExit }).exit = origExit;
  }
}

beforeEach(() => {
  previousAgentName = process.env.CLAUDE_AGENT_NAME;
  previousSshClient = process.env.SSH_CLIENT;
  previousSshConnection = process.env.SSH_CONNECTION;
  previousSshTty = process.env.SSH_TTY;
  process.env.CLAUDE_AGENT_NAME = "test-node";
  delete process.env.SSH_CLIENT;
  delete process.env.SSH_CONNECTION;
  delete process.env.SSH_TTY;
  mockActive = true;
  sendKeysCalls = [];
  cmdWakeCalls = [];
  listSessionsCallCount = 0;
  listSessionsAfterWake = null;
  fleetKnown = new Set();
  listSessionsReturn = [];
  resolveTargetReturn = { type: "local", target: "test-session:oracle.0" };
  process.env.MAW_QUIET = "1";
});

afterEach(() => {
  mockActive = false;
  delete process.env.MAW_QUIET;
  if (previousAgentName === undefined) delete process.env.CLAUDE_AGENT_NAME;
  else process.env.CLAUDE_AGENT_NAME = previousAgentName;
  if (previousSshClient === undefined) delete process.env.SSH_CLIENT;
  else process.env.SSH_CLIENT = previousSshClient;
  if (previousSshConnection === undefined) delete process.env.SSH_CONNECTION;
  else process.env.SSH_CONNECTION = previousSshConnection;
  if (previousSshTty === undefined) delete process.env.SSH_TTY;
  else process.env.SSH_TTY = previousSshTty;
});
afterAll(() => {
  mockActive = false;
  mock.restore();
  (Bun as unknown as { sleep: typeof origSleep }).sleep = origSleep;
});

// ─── Tests ───────────────────────────────────────────────────────────────────

describe("cmdSend — fleet auto-wake (#736 Phase 1.2)", () => {
  test("auto-wakes when target is fleet-known and no local session exists", async () => {
    fleetKnown.add("volt");
    listSessionsReturn = []; // no session yet
    listSessionsAfterWake = [{ name: "volt-session", windows: [{ index: 0, name: "volt-oracle", active: true }] }];
    resolveTargetReturn = { type: "local", target: "volt-session:volt-oracle.0" };

    // #759 Phase 2: bare names rejected — use self-node prefix to exercise
    // the auto-wake path on a target the resolver still treats as local-scope.
    await run(async () => (await getCmdSendModule()).cmdSend("test-node:volt", "hello"));

    expect(cmdWakeCalls.length).toBe(1);
    expect(cmdWakeCalls[0].oracle).toBe("volt");
    // Auto-wake message printed (no y/N prompt path)
    expect(logs.some(l => l.includes("fleet-known") && l.includes("auto-wake"))).toBe(true);
    expect(sendKeysCalls.length).toBe(1);
    expect(sendKeysCalls[0].text).toBe("[test-node:test-node] hello");
    expect(exitCode).toBeUndefined();
  });

  test("does NOT wake when target is fleet-known but session already running", async () => {
    fleetKnown.add("mawjs");
    listSessionsReturn = [{ name: "mawjs", windows: [{ index: 0, name: "mawjs-oracle", active: true }] }];
    resolveTargetReturn = { type: "local", target: "mawjs:mawjs-oracle.0" };

    // #759 Phase 2: bare names rejected — use self-node prefix.
    await run(async () => (await getCmdSendModule()).cmdSend("test-node:mawjs", "hi"));

    expect(cmdWakeCalls.length).toBe(0);
    expect(sendKeysCalls.length).toBe(1);
  });

  test("does NOT wake when target is unknown (not in fleet)", async () => {
    // fleetKnown empty
    listSessionsReturn = [];
    resolveTargetReturn = { type: "error", target: "typo", detail: "not found", hint: "" } as any;

    // #759 Phase 2: bare names rejected — use self-node prefix so the
    // assertion exercises the auto-wake skip-on-unknown path, not the
    // bare-name guard.
    await run(async () => (await getCmdSendModule()).cmdSend("test-node:typo", "hi"));

    expect(cmdWakeCalls.length).toBe(0);
    // resolveTarget returned error → cmdSend exits 1 via the error branch
    expect(exitCode).toBe(1);
  });

  test("does NOT wake on cross-node target (peer handles its own wake)", async () => {
    fleetKnown.add("hojo"); // even if our local fleet knew about it
    listSessionsReturn = [];
    resolveTargetReturn = { type: "peer", target: "hojo", node: "phaith", peerUrl: "http://phaith:3456" } as any;

    await run(async () => (await getCmdSendModule()).cmdSend("phaith:hojo", "ping"));

    expect(cmdWakeCalls.length).toBe(0);
  });

  test("auto-wakes on self-node prefixed target (test-node:volt)", async () => {
    fleetKnown.add("volt");
    listSessionsReturn = [];
    listSessionsAfterWake = [{ name: "volt-session", windows: [{ index: 0, name: "volt-oracle", active: true }] }];
    resolveTargetReturn = { type: "self-node", target: "volt-session:volt-oracle.0" };

    await run(async () => (await getCmdSendModule()).cmdSend("test-node:volt", "yo"));

    expect(cmdWakeCalls.length).toBe(1);
    expect(cmdWakeCalls[0].oracle).toBe("volt");
    expect(sendKeysCalls.length).toBe(1);
  });

  test("auto-wakes on local: prefixed target", async () => {
    fleetKnown.add("volt");
    listSessionsReturn = [];
    listSessionsAfterWake = [{ name: "volt-session", windows: [{ index: 0, name: "volt-oracle", active: true }] }];
    resolveTargetReturn = { type: "self-node", target: "volt-session:volt-oracle.0" };

    await run(async () => (await getCmdSendModule()).cmdSend("local:volt", "yo"));

    expect(cmdWakeCalls.length).toBe(1);
    expect(cmdWakeCalls[0].oracle).toBe("volt");
    expect(sendKeysCalls.length).toBe(1);
  });

  test("does NOT prompt y/N — wake is silent on fleet-known", async () => {
    fleetKnown.add("colab");
    listSessionsReturn = [];
    listSessionsAfterWake = [{ name: "colab-session", windows: [{ index: 0, name: "colab-oracle", active: true }] }];
    resolveTargetReturn = { type: "local", target: "colab-session:colab-oracle.0" };

    // #759 Phase 2: bare names rejected — use self-node prefix.
    await run(async () => (await getCmdSendModule()).cmdSend("test-node:colab", "msg"));

    // No prompt-style strings should appear in stderr
    const allErr = errs.join("\n");
    expect(allErr).not.toContain("[y/N]");
    expect(allErr).not.toContain("Wake it now?");
    expect(cmdWakeCalls.length).toBe(1);
  });
});

describe("cmdSend — no auto-wake for inbox-only letters or resting houses", () => {
  const { mkdtempSync, writeFileSync, rmSync } = require("fs") as typeof import("fs");
  const { tmpdir } = require("os") as typeof import("os");
  let dir: string;
  let inboxCalls: unknown[];
  const savedResting = process.env.MAW_RESTING_FILE;
  const receiverInbox = async (input: unknown) => {
    inboxCalls.push(input);
    return { ok: true as const, oracle: "alpha", inboxDir: join(dir, "inbox"), path: join(dir, "inbox", "m.md"), filename: "m.md" };
  };
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "maw-resting-"));
    inboxCalls = [];
    process.env.MAW_RESTING_FILE = join(dir, "resting.txt");
    writeFileSync(process.env.MAW_RESTING_FILE, "# who rests\n  ALPHA-oracle  # comment\n");
    fleetKnown.add("alpha");
    fleetKnown.add("beta");
    listSessionsReturn = [];
    listSessionsAfterWake = [{ name: "alpha-session", windows: [{ index: 0, name: "alpha-oracle", active: true }] }];
    resolveTargetReturn = { type: "error", target: "alpha", detail: "not live", hint: "" } as any;
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    process.env.MAW_RESTING_FILE = savedResting;
  });
  const send = (to: string, msg: string, opts: Record<string, unknown> = {}) =>
    run(async () => (await getCmdSendModule()).cmdSend(to, msg, false, { receiverInbox, noVerifySubmit: true, ...opts }));

  test("--inbox to a fleet-known not-live house: no wake, inbox written", async () => {
    await send("test-node:beta", "hello", { inboxOnly: true });
    expect(cmdWakeCalls.length).toBe(0);
    expect(inboxCalls.length).toBe(1);
    expect(sendKeysCalls.length).toBe(0);
  });

  test("📄 letter to a fleet-known not-live house: no wake, inbox written", async () => {
    await send("test-node:beta", "📄 FYI hello");
    expect(cmdWakeCalls.length).toBe(0);
    expect(inboxCalls.length).toBe(1);
  });

  test("plain letter to a resting house: no wake, inbox written, one line", async () => {
    await send("test-node:alpha", "hello");
    expect(cmdWakeCalls.length).toBe(0);
    expect(inboxCalls.length).toBe(1);
    expect(sendKeysCalls.length).toBe(0);
    expect(logs.join("\n")).toContain("alpha is resting — letter left in its inbox, not woken");
  });

  test("plain letter to a fleet-known not-live house that is NOT resting: wakes as today", async () => {
    listSessionsAfterWake = [{ name: "beta-session", windows: [{ index: 0, name: "beta-oracle", active: true }] }];
    resolveTargetReturn = { type: "local", target: "beta-session:beta-oracle.0" };
    await send("test-node:beta", "hello");
    expect(cmdWakeCalls.map(c => c.oracle)).toEqual(["beta"]);
  });

  test("--wake on a resting house: wakes", async () => {
    resolveTargetReturn = { type: "local", target: "alpha-session:alpha-oracle.0" };
    await send("test-node:alpha", "hello", { wake: true });
    expect(cmdWakeCalls.map(c => c.oracle)).toEqual(["alpha"]);
  });

  test("resting file unset: feature off, wakes as today", async () => {
    delete process.env.MAW_RESTING_FILE;
    resolveTargetReturn = { type: "local", target: "alpha-session:alpha-oracle.0" };
    await send("test-node:alpha", "hello");
    expect(cmdWakeCalls.length).toBe(1);
  });
});
