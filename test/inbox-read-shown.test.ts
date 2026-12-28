// maw inbox read refuses to close a letter whose text was never on screen in the house's session.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import handler from "../src/vendor/mpr-plugins/inbox/index";
import { transcriptDir, wasShown } from "../src/vendor/mpr-plugins/inbox/shown";

const cwdBefore = process.cwd();
const configBefore = process.env.CLAUDE_CONFIG_DIR;
const SENT = Date.parse("2026-01-10T10:00:00Z");
const ID = "2026-01-10_10-00_a_order";
const TEXT = "[node:alpha] Please count the \"blue\" boxes in room four,\nthen write the number down; ขอบคุณครับ 📦 " + "and one more sentence so that the letter is long enough. ".repeat(8);
let root = "", inbox = "", sessions = "";

const at = (min: number) => new Date(SENT + min * 60_000).toISOString();
const typed = (text: string, min = 1) => ({ type: "user", timestamp: at(min), message: { role: "user", content: text } });
const queued = (prompt: unknown, min = 1) => ({ type: "attachment", timestamp: at(min), attachment: { type: "queued_command", prompt } });
const tool = (text: string, min = 1) => ({ type: "user", timestamp: at(min), message: { role: "user", content: [{ type: "tool_result", content: [{ type: "text", text }] }] } });
const session = (name: string, ...records: unknown[]) => writeFileSync(join(sessions, `${name}.jsonl`), records.map(r => JSON.stringify(r)).join("\n") + "\n");
const letter = (id: string, body: string, min = 0) => writeFileSync(join(inbox, `${id}.md`), `---\nfrom: a\nto: b\ntimestamp: ${at(min)}\nread: false\n---\n\n${body}\n`);
const isRead = (id = ID) => /^read:\s*true\s*$/m.test(readFileSync(join(inbox, `${id}.md`), "utf-8"));
const run = async (...args: string[]) => { const r: any = await handler({ source: "cli", args } as any); process.exitCode = 0; return { out: r.output ?? "", code: r.ok ? 0 : r.exitCode ?? 1 }; };

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "maw-inbox-shown-")));
  process.env.CLAUDE_CONFIG_DIR = join(root, "claude");
  inbox = join(root, "house.one", "ψ", "inbox");
  mkdirSync(inbox, { recursive: true });
  sessions = transcriptDir(inbox);
  mkdirSync(sessions, { recursive: true });
  letter(ID, TEXT);
  process.chdir(join(root, "house.one"));
});
afterEach(() => {
  process.chdir(cwdBefore);
  if (configBefore === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = configBefore;
  process.exitCode = 0;
  rmSync(root, { recursive: true, force: true });
});

describe("maw inbox read: closed only when it was on screen", () => {
  test("the folder is named the way Claude Code names it", () => {
    expect(sessions.endsWith("-house-one")).toBe(true);
    expect(transcriptDir("/srv/code/github.com/Org/x_y-z/ψ/inbox").endsWith("/-srv-code-github-com-Org-x-y-z")).toBe(true);
  });

  test("never shown: stays unread, exit 1, the text is printed, the reason is the last line and names the letter", async () => {
    session("s1", typed("something else"));
    const r = await run("read", ID);
    expect(isRead()).toBe(false);
    expect(r.code).toBe(1);
    expect(r.out).toContain("then write the number down");
    const last = r.out.trimEnd().split("\n").pop()!;
    expect(last).toContain("not closed");
    expect(last).toContain(`${ID}.md`);
    expect(last).toContain("--unseen");
  });

  test("what the refusal printed counts: the next try closes it", async () => {
    session("s1", typed("something else"));
    const first = await run("read", ID);
    session("s1", typed("something else"), tool(first.out));
    expect((await run("read", ID)).code).toBe(0);
    expect(isRead()).toBe(true);
  });

  test("--unseen closes it, before or after the name", async () => {
    session("s1", typed("something else"));
    letter("2026-01-10_10-01_a_second", "Another letter with other words in it, nobody has seen it.");
    await run("read", ID, "--unseen");
    await run("read", "--unseen", "2026-01-10_10-01_a_second");
    expect(isRead()).toBe(true);
    expect(isRead("2026-01-10_10-01_a_second")).toBe(true);
  });

  const seen: Record<string, () => unknown> = {
    "typed into the pane": () => typed(TEXT),
    "typed with another sender tag": () => typed(TEXT.replace("[node:alpha]", "[node:pane-3-alpha]")),
    "typed, line breaks turned into blanks": () => typed(TEXT.replace(/\s+/g, " ")),
    "came in while it worked": () => queued(TEXT),
    "came in while it worked, as parts": () => queued([{ type: "text", text: TEXT }]),
    "opened with cat": () => tool(`---\nfrom: a\nread: false\n---\n\n${TEXT}\n`),
    "opened with cat two days later": () => tool(TEXT, 2 * 24 * 60),
    "opened with a tool that numbers the lines": () => tool(TEXT.split("\n").map((l, i) => `     ${i + 9}\t${l}`).join("\n")),
  };
  for (const [name, record] of Object.entries(seen)) test(`shown: ${name}`, async () => {
    session("s1", typed("something else"), record());
    expect((await run("read", ID)).code).toBe(0);
    expect(isRead()).toBe(true);
  });

  const unseen: Record<string, () => unknown> = {
    "a listing with the first 50 characters": () => tool(`● a 1m ago ${TEXT.replace(/\n/g, " ").slice(0, 50)}`),
    "the first 200 characters": () => tool(TEXT.slice(0, 200)),
    "a preview that a hook added": () => ({ type: "attachment", timestamp: at(1), attachment: { type: "hook_additional_context", content: [TEXT] } }),
    "the house's own answer": () => ({ type: "assistant", timestamp: at(1), message: { content: [{ type: "text", text: TEXT }] } }),
    "typed, another letter with the same first 200 characters": () => typed(TEXT.slice(0, 213) + " something else altogether, in another place"),
    "an earlier letter that starts alike": () => typed(TEXT, -30),
    "a later letter that starts alike": () => typed(TEXT, 7 * 60),
  };
  for (const [name, record] of Object.entries(unseen)) test(`not shown: ${name}`, async () => {
    session("s1", typed("something else"), record());
    expect((await run("read", ID)).code).toBe(1);
    expect(isRead()).toBe(false);
  });

  test("an older session of the same house counts, another house's does not", async () => {
    session("new", typed("something else"));
    session("old", typed(TEXT));
    utimesSync(join(sessions, "old.jsonl"), new Date(SENT + 3600_000), new Date(SENT + 3600_000));
    expect((await run("read", ID)).code).toBe(0);
    letter("2026-01-10_10-02_a_third", "A third letter, with words of its own, shown elsewhere only.");
    const other = transcriptDir(join(root, "house.two", "ψ", "inbox"));
    mkdirSync(other, { recursive: true });
    writeFileSync(join(other, "s.jsonl"), JSON.stringify(typed("A third letter, with words of its own, shown elsewhere only.")) + "\n");
    expect((await run("read", "2026-01-10_10-02_a_third")).code).toBe(1);
  });

  test("through the real command line: exit code 1 when it is refused, 0 when it is closed", () => {
    session("s1", typed("something else"));
    const plugins = join(root, "plugins");
    mkdirSync(plugins);
    symlinkSync(join(import.meta.dir, "../src/vendor/mpr-plugins/inbox"), join(plugins, "inbox"));
    const maw = (...args: string[]) => {
      const env: Record<string, string | undefined> = { ...process.env, HOME: root, MAW_HOME: join(root, "maw"), MAW_PLUGINS_DIR: plugins, TMUX: undefined, MAW_TEST_MODE: "1" };
      const r = Bun.spawnSync({ cmd: [process.execPath, join(import.meta.dir, "../src/cli.ts"), "inbox", ...args], cwd: join(root, "house.one"), env, stdout: "pipe", stderr: "pipe", timeout: 20_000 });
      return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
    };
    const refused = maw("read", ID);
    expect(refused.out).toContain("not closed");
    expect(refused.code).toBe(1);
    expect(isRead()).toBe(false);
    letter("2026-01-10_10-00_a_order-2", "Another one with nearly the same name.");
    expect(maw("read", "a_order").code).toBe(1);                        // two letters fit: nothing closed
    const closed = maw("read", ID, "--unseen");
    expect(closed.out).toContain("marked read");
    expect(closed.code).toBe(0);
    expect(isRead()).toBe(true);
    expect(maw("read", ID).code).toBe(0);                               // already read
  }, 60_000);

  test("nobody can tell: closed as before", async () => {
    expect((await run("read", ID)).code).toBe(0);                       // no session at all (another agent, a script)
    expect(isRead()).toBe(true);
    const old = { body: TEXT, timestamp: new Date(SENT) };
    session("s1", typed("something else"));
    utimesSync(join(sessions, "s1.jsonl"), new Date(SENT - 86400_000), new Date(SENT - 86400_000));
    expect(wasShown(inbox, old)).toBe(null);                            // the last session ended before the letter came
    session("s1", ...Array.from({ length: 2000 }, () => typed("Please room boxes")));
    expect(wasShown(inbox, old, -1)).toBe(null);                        // out of time
    expect(wasShown(inbox, { body: "", timestamp: new Date(SENT) })).toBe(null);
  });

  test("a line still being written and a broken line do no harm", () => {
    writeFileSync(join(sessions, "s1.jsonl"), `{"type":"user","boxes\n${JSON.stringify(typed(TEXT))}\n{"type":"user","message":{"content":"Please count the`);
    expect(wasShown(inbox, { body: TEXT, timestamp: new Date(SENT) })).toBe(true);
  });
});
