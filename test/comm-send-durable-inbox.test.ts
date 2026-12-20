import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { join } from "path";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "fs";
import { tmpdir } from "os";

const srcRoot = join(import.meta.dir, "..");

// Capture real implementations before mocking — gate pattern prevents mock
// bleed into later files that share this process (#2474).
const _rSdk = await import("../src/sdk");
const _rConfig = await import("../src/config");
const _rFeed = await import("../src/commands/shared/comm-log-feed");
const _rOracle = await import("../src/lib/oracle-manifest");
const _rAutoWake = await import("../src/commands/shared/should-auto-wake");

const realSdk = {
  listSessions: _rSdk.listSessions,
  capture: _rSdk.capture,
  sendKeys: _rSdk.sendKeys,
  isAgentCommand: _rSdk.isAgentCommand,
  findPeerForTarget: _rSdk.findPeerForTarget,
  resolveTarget: _rSdk.resolveTarget,
  curlFetch: _rSdk.curlFetch,
  runHook: _rSdk.runHook,
};
const realConfig = { loadConfig: _rConfig.loadConfig, cfgLimit: _rConfig.cfgLimit };
const realFeed = { logMessage: _rFeed.logMessage, emitFeed: _rFeed.emitFeed };
const realOracle = { findOracle: _rOracle.findOracle, loadManifestCached: _rOracle.loadManifestCached };
const realAutoWake = { shouldAutoWake: _rAutoWake.shouldAutoWake };

let mockActive = false;
let sendKeysShouldThrow = false;
let order: string[];
let logs: string[];
let errs: string[];
let exitCode: number | undefined;
let runHookCalls: unknown[];
let logMessageCalls: unknown[];
let emitFeedCalls: unknown[];

mock.module(join(srcRoot, "src/sdk"), () => ({
  ..._rSdk,
  listSessions: async () => mockActive ? [{ name: "session", windows: [{ index: 0, name: "oracle", active: true }] }] : realSdk.listSessions(),
  capture: async (target: string, lines: number, host?: string) => mockActive ? "" : realSdk.capture(target, lines, host),
  sendKeys: async (target: string, text: string) => {
    if (!mockActive) return realSdk.sendKeys(target, text);
    order.push("sendKeys");
    if (sendKeysShouldThrow) throw new Error("pane vanished");
  },
  isAgentCommand: (cmd: string | null | undefined) => mockActive ? true : realSdk.isAgentCommand(cmd),
  findPeerForTarget: async (...args: Parameters<typeof realSdk.findPeerForTarget>) => mockActive ? null : realSdk.findPeerForTarget(...args),
  resolveTarget: (...args: Parameters<typeof realSdk.resolveTarget>) => mockActive ? ({ type: "local" as const, target: "session:oracle.0" }) : realSdk.resolveTarget(...args),
  curlFetch: async (...args: Parameters<typeof realSdk.curlFetch>) => mockActive ? ({ ok: true, data: { ok: true } }) : realSdk.curlFetch(...args),
  runHook: async (...args: unknown[]) => {
    if (!mockActive) return realSdk.runHook("" as any, {} as any);
    runHookCalls.push(args);
  },
}));

mock.module(join(srcRoot, "src/config"), () => ({
  ..._rConfig,
  loadConfig: () => mockActive ? ({ node: "test-node", oracle: "sender", port: 3456, namedPeers: [], commands: { default: "claude" } }) : realConfig.loadConfig(),
  cfgLimit: (...args: Parameters<typeof realConfig.cfgLimit>) => mockActive ? 120 : realConfig.cfgLimit(...args),
}));

mock.module(join(srcRoot, "src/commands/shared/comm-log-feed"), () => ({
  ..._rFeed,
  logMessage: (...args: unknown[]) => {
    if (!mockActive) return realFeed.logMessage("" as any, "" as any, "" as any, "" as any);
    logMessageCalls.push(args);
  },
  emitFeed: (...args: unknown[]) => {
    if (!mockActive) return realFeed.emitFeed("" as any, "" as any, "" as any, "" as any, 0, {} as any);
    emitFeedCalls.push(args);
  },
}));

mock.module(join(srcRoot, "src/lib/oracle-manifest"), () => ({
  ..._rOracle,
  findOracle: (name: string) => mockActive ? ({ name: "oracle", node: "test-node" }) : realOracle.findOracle(name),
  loadManifestCached: () => mockActive ? [] : realOracle.loadManifestCached(),
}));

mock.module(join(srcRoot, "src/commands/shared/should-auto-wake"), () => ({
  ..._rAutoWake,
  shouldAutoWake: (...args: Parameters<typeof realAutoWake.shouldAutoWake>) => mockActive ? ({ wake: false }) : realAutoWake.shouldAutoWake(...args),
}));

const origExit = process.exit;
const origLog = console.log;
const origErr = console.error;
const origAgentName = process.env.CLAUDE_AGENT_NAME;
const origSshClient = process.env.SSH_CLIENT;
const origSshConnection = process.env.SSH_CONNECTION;
const origSshTty = process.env.SSH_TTY;

const { cmdSend } = await import("../src/commands/shared/comm-send");

// Tests here exercise the typed path, so they force it with `wake: true`
// unless they pass `wake: false` to test the label rule (wake-label.ts).
async function runCmd(extra: Record<string, unknown> = {}, message = "hello") {
  console.log = (...args: unknown[]) => { logs.push(args.map(String).join(" ")); };
  console.error = (...args: unknown[]) => { errs.push(args.map(String).join(" ")); };
  (process as unknown as { exit: (code?: number) => never }).exit = (code?: number): never => {
    exitCode = code ?? 0;
    throw new Error(`__exit__:${exitCode}`);
  };
  try {
    await cmdSend("oracle", message, false, {
      noVerifySubmit: true,
      wake: true,
      receiverInbox: async () => {
        order.push("receiverInbox");
        return { ok: true, oracle: "oracle", inboxDir: "/tmp/inbox", path: "/tmp/inbox/msg.md", filename: "msg.md" };
      },
      ...extra,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!message.startsWith("__exit__")) throw error;
  } finally {
    console.log = origLog;
    console.error = origErr;
    (process as unknown as { exit: typeof origExit }).exit = origExit;
  }
}

beforeEach(() => {
  mockActive = true;
  process.env.CLAUDE_AGENT_NAME = "sender";
  delete process.env.SSH_CLIENT;
  delete process.env.SSH_CONNECTION;
  delete process.env.SSH_TTY;
  sendKeysShouldThrow = false;
  order = [];
  logs = [];
  errs = [];
  exitCode = undefined;
  runHookCalls = [];
  logMessageCalls = [];
  emitFeedCalls = [];
});

afterEach(() => {
  mockActive = false;
  if (origAgentName === undefined) delete process.env.CLAUDE_AGENT_NAME;
  else process.env.CLAUDE_AGENT_NAME = origAgentName;
  if (origSshClient === undefined) delete process.env.SSH_CLIENT;
  else process.env.SSH_CLIENT = origSshClient;
  if (origSshConnection === undefined) delete process.env.SSH_CONNECTION;
  else process.env.SSH_CONNECTION = origSshConnection;
  if (origSshTty === undefined) delete process.env.SSH_TTY;
  else process.env.SSH_TTY = origSshTty;
});

afterAll(() => {
  mockActive = false;
  console.log = origLog;
  console.error = origErr;
  (process as unknown as { exit: typeof origExit }).exit = origExit;
});

describe("cmdSend durable receiver inbox (#1967)", () => {
  test("persists inbox before pane injection and queues when injection fails", async () => {
    sendKeysShouldThrow = true;

    await runCmd();

    expect(exitCode).toBeUndefined();
    expect(order).toEqual(["receiverInbox", "sendKeys"]);
    expect(logs.join("\n")).toContain("queued");
    expect(logs.join("\n")).toContain("tmux delivery failed: pane vanished");
    expect(errs).toEqual([]);
    expect(runHookCalls).toEqual([]);
    expect(logMessageCalls).toContainEqual(["sender", "oracle", "[test-node:sender] hello", "inbox"]);
    expect((emitFeedCalls[0] as any[])[5]).toMatchObject({
      state: "queued",
      route: "inbox",
      lastLine: "tmux delivery failed: pane vanished",
    });
    // 2026-11-01: the LAST line is the verdict, so `maw hey … | tail -1` says what happened.
    expect(stripAnsi(logs.at(-1) ?? "")).toStartWith("✓ QUEUED → ");
  });

  test("successful pane send ends with a verdict line", async () => {
    await runCmd();
    expect(order).toEqual(["receiverInbox", "sendKeys"]);
    // MAW_TEST_MODE=1 skips the submit check, so the verdict says SENT (not SUBMITTED)
    expect(stripAnsi(logs.at(-1) ?? "")).toStartWith("✓ SENT → ");
  });
});

describe("cmdSend holds a letter while rfc is about to clear the house", () => {
  const savedRfcDir = process.env.MAW_RFC_DIR;
  let rfcDir: string;
  beforeEach(() => {
    rfcDir = mkdtempSync(join(tmpdir(), "maw-rfc-"));
    mkdirSync(join(rfcDir, "clearing"));
    process.env.MAW_RFC_DIR = rfcDir;
  });
  afterEach(() => {
    rmSync(rfcDir, { recursive: true, force: true });
    if (savedRfcDir === undefined) delete process.env.MAW_RFC_DIR;
    else process.env.MAW_RFC_DIR = savedRfcDir;
  });

  test("fresh clearing marker: letter goes to the inbox only, no keystrokes", async () => {
    writeFileSync(join(rfcDir, "clearing", "oracle"), "");

    await runCmd();

    expect(exitCode).toBeUndefined();
    expect(order).toEqual(["receiverInbox"]);
    expect(stripAnsi(logs.join("\n"))).toContain("held: oracle is being cleared by rfc");
    expect(stripAnsi(logs.at(-1) ?? "")).toStartWith("✓ QUEUED → ");
    expect(logMessageCalls).toContainEqual(["sender", "oracle", "[test-node:sender] hello", "inbox"]);
  });

  test("no clearing marker: normal delivery", async () => {
    await runCmd();
    expect(order).toEqual(["receiverInbox", "sendKeys"]);
  });
});

describe("cmdSend holds a letter while the target's input box has typed text (ora101-oracle#31)", () => {
  // `tmux capture-pane -e` shape: Claude's input line, a dim suggestion, a statusline below.
  const box = (inputLine: string) => `some chat\n──────\n${inputLine}\n──────\n  statusline`;

  test("typed text: letter goes to the inbox only, no keystrokes", async () => {
    await runCmd({ captureFn: async () => box("❯\u00a0// half-typed by Pleam") });

    expect(exitCode).toBeUndefined();
    expect(order).toEqual(["receiverInbox"]);
    expect(stripAnsi(logs.join("\n"))).toContain(
      "held: oracle's input box has typed text (someone is typing) — letter is in its ψ/inbox",
    );
    expect(stripAnsi(logs.at(-1) ?? "")).toStartWith("✓ QUEUED → ");
    expect(logMessageCalls).toContainEqual(["sender", "oracle", "[test-node:sender] hello", "inbox"]);
  });

  test("dim suggestion only: normal delivery", async () => {
    await runCmd({ captureFn: async () => box("❯\u00a0\x1b[2mrun the tests\x1b[0m") });
    expect(order).toEqual(["receiverInbox", "sendKeys"]);
  });

  test("capture throws: normal delivery (fail open)", async () => {
    await runCmd({ captureFn: async () => { throw new Error("no such pane"); } });
    expect(order).toEqual(["receiverInbox", "sendKeys"]);
  });

  test("typed text but the inbox write fails: falls through to normal delivery", async () => {
    await runCmd({
      captureFn: async () => box("❯ typing"),
      receiverInbox: false,
    });
    expect(order).toEqual(["sendKeys"]);
  });
});

const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, "");

describe("cmdSend types only letters with a wake label (wake-label.ts)", () => {
  const plain = { wake: false };

  // Known-bad first: on the code before this rule, these letters were typed.
  test("unlabelled letter: inbox only, nothing typed, one downgrade line", async () => {
    await runCmd(plain, "hello");
    expect(exitCode).toBeUndefined();
    expect(order).toEqual(["receiverInbox"]);
    const out = stripAnsi(logs.join("\n"));
    expect(out).toContain("⤷ no wake label (🔨/💬/🔔/done/PASS/FIX) — delivered to inbox only; use --wake to type it");
    expect(stripAnsi(logs.at(-1) ?? "")).toStartWith("✓ QUEUED → ");
    expect(logMessageCalls).toContainEqual(["sender", "oracle", "[test-node:sender] hello", "inbox"]);
  });

  test("📄 FYI letter: inbox only, nothing typed", async () => {
    await runCmd(plain, "📄 FYI the build is green");
    expect(order).toEqual(["receiverInbox"]);
  });

  test("a 🔨 quoted deep inside a long FYI: inbox only", async () => {
    await runCmd(plain, "FYI: under the new rule, a letter that starts with 🔨 DO wakes the house");
    expect(order).toEqual(["receiverInbox"]);
  });

  for (const msg of ["🔨 DO restart", "💬 DISCUSS this", "🔔 disk full", "done — merged", "PASS on abc", "FIX: two holes", "ended", "[main:alpha] done", "[main:alpha] 💬 PASS", "[main:alpha] 🔨 DO x"]) {
    test(`wakes: ${msg}`, async () => {
      await runCmd(plain, msg);
      expect(order).toEqual(["receiverInbox", "sendKeys"]);
      expect(stripAnsi(logs.join("\n"))).not.toContain("no wake label");
    });
  }

  test("--wake forces typing of an unlabelled letter", async () => {
    await runCmd({ wake: true }, "hello");
    expect(order).toEqual(["receiverInbox", "sendKeys"]);
  });

  test("--inbox still forces file only, even for a 🔨 letter", async () => {
    await runCmd({ wake: false, inboxOnly: true }, "🔨 DO restart");
    expect(order).toEqual(["receiverInbox"]);
    expect(stripAnsi(logs.join("\n"))).toContain("--inbox requested; pane injection skipped");
  });

  test("unlabelled letter whose inbox write fails is typed, never lost", async () => {
    const origWarn = console.warn;
    const warns: string[] = [];
    console.warn = (...args: unknown[]) => { warns.push(args.map(String).join(" ")); };
    try {
      await runCmd({ wake: false, receiverInbox: false }, "hello");
    } finally {
      console.warn = origWarn;
    }
    expect(order).toEqual(["sendKeys"]);
    expect(warns.join("\n")).toContain("no wake label but receiver inbox is unavailable");
  });

  test("a labelled letter still meets the typed-box hold", async () => {
    await runCmd({ wake: false, captureFn: async () => "chat\n──────\n❯ half-typed\n──────\n  status" }, "🔨 DO x");
    expect(order).toEqual(["receiverInbox"]);
    expect(stripAnsi(logs.join("\n"))).toContain("input box has typed text");
  });
});
