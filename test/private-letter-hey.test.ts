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
let typed: string[] = [];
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
    typed.push(text);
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
const { persistReceiverInbox } = await import("../src/commands/shared/receiver-inbox");
import { execFileSync } from "child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "fs";

// integration: team private sender → outside house.
// Known-bad first: on 0746bac4 (no private route) the letter shows up in the
// receiver repo's `git status --porcelain` and the body is typed into the pane.

const preloadYaml = process.env.MAW_PRIVATE_TEAM_YAML;
const preloadRoot = process.env.MAW_PRIVATE_INBOX_ROOT;
let tmp: string;
let repos: Record<string, string>;
let privRoot: string;
let yamlPath: string;
const SECRET = "secret-word-xyz";

function gitStatus(repo: string): string {
  return execFileSync("git", ["-c", "core.quotePath=false", "-C", repo, "status", "--porcelain", "--untracked-files=all"], { encoding: "utf-8" });
}

function writer(input: any) {
  return persistReceiverInbox(input, {
    loadManifest: () => Object.entries(repos).map(([name, localPath]) => ({ name, localPath } as any)),
    resolveTargetCwd: () => null as any,
    ghqFindSync: () => null as any,
  });
}

// These tests cover the typed path, so they force it with `wake: true`;
// pass `wake: false` to test the label rule.
async function send(sender: string, to: string, extra: Record<string, unknown> = {}, message = SECRET) {
  process.env.CLAUDE_AGENT_NAME = sender;
  console.log = (...args: unknown[]) => { logs.push(args.map(String).join(" ")); };
  console.error = (...args: unknown[]) => { errs.push(args.map(String).join(" ")); };
  const origWarn = console.warn;
  console.warn = (...args: unknown[]) => { errs.push(args.map(String).join(" ")); };
  (process as unknown as { exit: (code?: number) => never }).exit = (code?: number): never => {
    exitCode = code ?? 0;
    throw new Error(`__exit__:${exitCode}`);
  };
  try {
    await cmdSend(to, message, false, { noVerifySubmit: true, receiverInbox: writer, wake: true, ...extra });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!message.startsWith("__exit__")) throw error;
  } finally {
    console.log = origLog;
    console.error = origErr;
    console.warn = origWarn;
    (process as unknown as { exit: typeof origExit }).exit = origExit;
  }
}

function listPrivate(house: string): string[] {
  const dir = join(privRoot, house);
  return existsSync(dir) ? readdirSync(dir) : [];
}

beforeEach(() => {
  mockActive = true;
  delete process.env.SSH_CLIENT;
  delete process.env.SSH_CONNECTION;
  delete process.env.SSH_TTY;
  order = []; typed = []; logs = []; errs = []; exitCode = undefined;
  runHookCalls = []; logMessageCalls = []; emitFeedCalls = [];
  tmp = mkdtempSync(join(tmpdir(), "maw-private-inbox-"));
  repos = {};
  for (const h of ["outsider", "alpha"]) {
    const r = join(tmp, `${h}-oracle`);
    mkdirSync(r, { recursive: true });
    execFileSync("git", ["init", "-q", r]);
    repos[h] = r;
  }
  privRoot = join(tmp, "private-inbox");
  yamlPath = join(tmp, "private.yaml");
  writeFileSync(yamlPath, "name: private\nmembers: [alpha, beta, gamma, delta, epsilon]\n");
  process.env.MAW_PRIVATE_TEAM_YAML = yamlPath;
  process.env.MAW_PRIVATE_INBOX_ROOT = privRoot;
});

afterEach(() => {
  mockActive = false;
  rmSync(tmp, { recursive: true, force: true });
  process.env.MAW_PRIVATE_TEAM_YAML = preloadYaml;
  process.env.MAW_PRIVATE_INBOX_ROOT = preloadRoot;
});

afterAll(() => {
  if (origAgentName === undefined) delete process.env.CLAUDE_AGENT_NAME;
  else process.env.CLAUDE_AGENT_NAME = origAgentName;
  if (origSshClient !== undefined) process.env.SSH_CLIENT = origSshClient;
  if (origSshConnection !== undefined) process.env.SSH_CONNECTION = origSshConnection;
  if (origSshTty !== undefined) process.env.SSH_TTY = origSshTty;
});

describe("team private letters", () => {
  test("private → outside: nothing in the receiver repo, file 600 in private inbox, pane gets pointer only", async () => {
    await send("epsilon", "outsider");
    expect(exitCode).toBeUndefined();
    expect(gitStatus(repos.outsider!)).toBe("");
    expect(existsSync(join(repos.outsider!, "ψ"))).toBe(false);
    const files = listPrivate("outsider");
    expect(files.length).toBe(1);
    const path = join(privRoot, "outsider", files[0]!);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(statSync(join(privRoot, "outsider")).mode & 0o777).toBe(0o700);
    expect(readFileSync(path, "utf-8")).toContain(SECRET);
    expect(typed.length).toBe(1);
    expect(typed[0]).not.toContain(SECRET);
    expect(typed[0]).toContain(path);
    expect(typed[0]).toContain("private letter");
    expect(typed[0]).toContain("epsilon");
    expect(typed[0]!.includes("\n")).toBe(false);
    // logs/feed carry the pointer, not the body
    expect(JSON.stringify(logMessageCalls)).not.toContain(SECRET);
    expect(JSON.stringify(emitFeedCalls)).not.toContain(SECRET);
    expect(logs.join("\n")).not.toContain(SECRET);
    // no body word anywhere visible: pane, pointer, log, feed, filename
    for (const word of ["secret-word-xyz", "secret", "xyz"]) {
      expect(files[0]!.toLowerCase()).not.toContain(word.toLowerCase());
      expect(typed.join("\n").toLowerCase()).not.toContain(word.toLowerCase());
      expect(JSON.stringify(logMessageCalls).toLowerCase()).not.toContain(word.toLowerCase());
      expect(JSON.stringify(emitFeedCalls).toLowerCase()).not.toContain(word.toLowerCase());
      expect(logs.join("\n").toLowerCase()).not.toContain(word.toLowerCase());
    }
    expect(files[0]).toMatch(/^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}_test-node-epsilon_to-outsider_[0-9a-f]{8}\.md$/);
    const header = readFileSync(path, "utf-8").split("\n---\n")[0]!;
    expect(header.toLowerCase()).not.toContain("secret");
  });

  test("private → outside with --inbox: private file, nothing typed, nothing in repo", async () => {
    await send("epsilon", "outsider", { inboxOnly: true });
    expect(gitStatus(repos.outsider!)).toBe("");
    expect(listPrivate("outsider").length).toBe(1);
    expect(typed.length).toBe(0);
  });

  test("private → outside, unlabelled: private file, nothing typed, nothing in repo", async () => {
    await send("epsilon", "outsider", { wake: false });
    expect(gitStatus(repos.outsider!)).toBe("");
    expect(listPrivate("outsider").length).toBe(1);
    expect(typed.length).toBe(0);
    expect(logs.join("\n")).not.toContain(SECRET);
    expect(logs.join("\n")).toContain("no wake label");
  });

  test("private → outside, 🔨 label: pointer typed, body never", async () => {
    await send("epsilon", "outsider", { wake: false }, `🔨 DO ${SECRET}`);
    expect(listPrivate("outsider").length).toBe(1);
    expect(typed.length).toBe(1);
    expect(typed[0]).toContain("private letter");
    expect(typed[0]).not.toContain(SECRET);
  });

  test("--from cannot talk a private house out of the rule", async () => {
    await send("epsilon", "outsider", { from: "test-node:other" });
    expect(gitStatus(repos.outsider!)).toBe("");
    expect(listPrivate("outsider").length).toBe(1);
    expect(typed.join("\n")).not.toContain(SECRET);
  });

  test("private → private: unchanged (repo inbox + body typed)", async () => {
    await send("epsilon", "alpha");
    expect(gitStatus(repos.alpha!)).toContain("ψ/inbox/");
    expect(listPrivate("alpha").length).toBe(0);
    expect(typed[0]).toContain(SECRET);
  });

  test("non-private sender: unchanged", async () => {
    await send("other", "outsider");
    expect(gitStatus(repos.outsider!)).toContain("ψ/inbox/");
    expect(listPrivate("outsider").length + listPrivate("alpha").length).toBe(0);
    expect(typed[0]).toContain(SECRET);
  });

  test("yaml missing → fail safe: private route even for a non-member sender", async () => {
    process.env.MAW_PRIVATE_TEAM_YAML = join(tmp, "nope.yaml");
    await send("other", "outsider");
    expect(gitStatus(repos.outsider!)).toBe("");
    expect(listPrivate("outsider").length).toBe(1);
    expect(typed.join("\n")).not.toContain(SECRET);
    expect(errs.join("\n")).toContain("fail safe");
  });

  test("yaml garbage → fail safe", async () => {
    writeFileSync(yamlPath, "this: is\nnot: a team\n");
    await send("epsilon", "alpha");
    expect(gitStatus(repos.alpha!)).toBe("");
    expect(listPrivate("alpha").length).toBe(1);
    expect(typed.join("\n")).not.toContain(SECRET);
  });

  test("private write fails → not sent, nothing typed, nothing in repo", async () => {
    await send("epsilon", "outsider", { persistPrivateLetter: () => ({ ok: false, reason: "disk full" }) });
    expect(exitCode).toBe(1);
    expect(typed.length).toBe(0);
    expect(gitStatus(repos.outsider!)).toBe("");
  });

  for (const name of ["herdr-40-alpha", "40-alpha", "herdr-39-epsilon"]) {
    test(`herdr/tmux session name ${name} counts as private`, async () => {
      await send(name, "outsider");
      expect(gitStatus(repos.outsider!)).toBe("");
      expect(listPrivate("outsider").length).toBe(1);
      expect(typed.join("\n")).not.toContain(SECRET);
    });
  }

  test("main:herdr-40-alpha as signed sender counts as private", async () => {
    await send("other", "outsider", { from: "main:herdr-40-alpha" });
    expect(gitStatus(repos.outsider!)).toBe("");
    expect(listPrivate("outsider").length).toBe(1);
    expect(typed.join("\n")).not.toContain(SECRET);
  });

  test("non-member herdr-43-stranger stays normal", async () => {
    await send("herdr-43-stranger", "outsider");
    expect(gitStatus(repos.outsider!)).toContain("ψ/inbox/");
    expect(listPrivate("outsider").length + listPrivate("alpha").length).toBe(0);
    expect(typed[0]).toContain(SECRET);
  });

  test("receiver herdr-40-alpha counts as private (private → private unchanged)", async () => {
    repos["herdr-40-alpha"] = repos.alpha!;
    await send("herdr-39-epsilon", "herdr-40-alpha");
    expect(listPrivate("alpha").length).toBe(0);
    expect(listPrivate("outsider").length + listPrivate("alpha").length).toBe(0);
    expect(typed[0]).toContain(SECRET);
  });
});

test("yaml missing + cache present → cache members used (non-member stays normal)", async () => {
  mockActive = true;
  await send("epsilon", "outsider"); // good parse writes the cache under privRoot
  rmSync(join(privRoot, "outsider"), { recursive: true, force: true });
  rmSync(yamlPath); // same yaml path, now missing
  typed = [];
  await send("other", "outsider");
  expect(typed[0]).toContain(SECRET);
  expect(gitStatus(repos.outsider!)).toContain("ψ/inbox/");
  typed = [];
  await send("epsilon", "outsider");
  expect(typed.join("\n")).not.toContain(SECRET);
  expect(listPrivate("outsider").length).toBe(1);
});

test("sender house from cwd counts (env name says other, cwd is epsilon-oracle)", async () => {
  mockActive = true;
  await send("other", "outsider", { senderCwd: join(tmp, "epsilon-oracle", "src"), ancestorCwd: () => undefined });
  expect(listPrivate("outsider").length).toBe(1);
  expect(typed.join("\n")).not.toContain(SECRET);
});

test("sender house from Claude ancestor cwd counts", async () => {
  mockActive = true;
  await send("other", "outsider", { senderCwd: tmp, ancestorCwd: () => join(tmp, "beta-oracle") });
  expect(listPrivate("outsider").length).toBe(1);
  expect(typed.join("\n")).not.toContain(SECRET);
});

test("non-member cwd + ancestor stay normal", async () => {
  mockActive = true;
  await send("other", "outsider", { senderCwd: join(tmp, "other-oracle"), ancestorCwd: () => join(tmp, "other-oracle") });
  expect(listPrivate("outsider").length).toBe(0);
  expect(typed[0]).toContain(SECRET);
});

test("no private team configured (no env, no config key) → feature off, member name sends normally", async () => {
  mockActive = true;
  delete process.env.MAW_PRIVATE_TEAM_YAML;
  await send("epsilon", "outsider");
  expect(typed[0]).toContain(SECRET);
  expect(gitStatus(repos.outsider!)).toContain("ψ/inbox/");
  expect(errs.join("\n")).not.toContain("private");
});
