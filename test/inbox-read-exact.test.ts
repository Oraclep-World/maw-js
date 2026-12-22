// maw inbox read <id> must mark the exact letter, not the first filename containing the id.
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { cmdInboxMarkRead, cmdInboxRead } from "../src/vendor/mpr-plugins/inbox/impl";

const cwdBefore = process.cwd();
const BASE = "2026-12-21_06-09_x-ended";
let root = "";
let inbox = "";
let errs: string[] = [];
let logs: string[] = [];
let errSpy: ReturnType<typeof spyOn>;
let logSpy: ReturnType<typeof spyOn>;

const isRead = (id: string) => /^read:\s*true\s*$/m.test(readFileSync(join(inbox, `${id}.md`), "utf-8"));
const raw = (id: string) => readFileSync(join(inbox, `${id}.md`), "utf-8");

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "maw-inbox-exact-"));
  inbox = join(root, "ψ", "inbox");
  mkdirSync(inbox, { recursive: true });
  // newer suffixes sort first, so a substring match would hit -3 before the base letter
  const stamps: Record<string, string> = { [BASE]: "06:09:00", [`${BASE}-2`]: "06:10:00", [`${BASE}-3`]: "06:11:00", "2026-12-21_07-00_y-unique": "07:00:00" };
  for (const id of Object.keys(stamps)) {
    writeFileSync(join(inbox, `${id}.md`), `---\nfrom: a\nto: b\ntimestamp: 2026-12-21T${stamps[id]}Z\nread: false\n---\n\nbody ${id}\n`);
  }
  process.chdir(root);
  errs = []; logs = [];
  errSpy = spyOn(console, "error").mockImplementation((...a: any[]) => { errs.push(a.join(" ")); });
  logSpy = spyOn(console, "log").mockImplementation((...a: any[]) => { logs.push(a.join(" ")); });
  process.exitCode = 0;
});

afterEach(() => {
  errSpy.mockRestore(); logSpy.mockRestore();
  process.chdir(cwdBefore);
  process.exitCode = 0;
  rmSync(root, { recursive: true, force: true });
});

describe("maw inbox read — exact letter", () => {
  test("(a) base id marks only the base letter", async () => {
    await cmdInboxMarkRead(BASE);
    expect(isRead(BASE)).toBe(true);
    expect(isRead(`${BASE}-2`)).toBe(false);
    expect(isRead(`${BASE}-3`)).toBe(false);
  });

  test("(a2) base id with trailing .md also exact", async () => {
    await cmdInboxMarkRead(`${BASE}.md`);
    expect(isRead(BASE)).toBe(true);
    expect(isRead(`${BASE}-2`)).toBe(false);
  });

  test("(b) -3 id marks only -3", async () => {
    await cmdInboxMarkRead(`${BASE}-3`);
    expect(isRead(`${BASE}-3`)).toBe(true);
    expect(isRead(BASE)).toBe(false);
    expect(isRead(`${BASE}-2`)).toBe(false);
  });

  test("(c) ambiguous fragment changes nothing, lists both, exit non-zero", async () => {
    const before = [BASE, `${BASE}-2`, `${BASE}-3`].map(raw);
    await cmdInboxMarkRead("x-ended-");
    expect([BASE, `${BASE}-2`, `${BASE}-3`].map(raw)).toEqual(before);
    const err = errs.join("\n");
    expect(err).toContain(`${BASE}-2.md`);
    expect(err).toContain(`${BASE}-3.md`);
    expect(process.exitCode).toBe(1);
  });

  test("(d) unique fragment still works", async () => {
    await cmdInboxMarkRead("y-unique");
    expect(isRead("2026-12-21_07-00_y-unique")).toBe(true);
    expect(isRead(BASE)).toBe(false);
    expect(process.exitCode).toBe(0);
  });

  test("(e) not found keeps old behaviour", async () => {
    await cmdInboxMarkRead("nope-zzz");
    expect(errs.join("\n")).toContain("message not found");
  });

  test("(f) show path: exact id wins, ambiguous errors", async () => {
    await cmdInboxRead(BASE);
    expect(logs.join("\n")).toContain(`body ${BASE}\n`.trim());
    expect(logs.join("\n")).not.toContain(`body ${BASE}-2`);
    logs = []; errs = [];
    await cmdInboxRead("x-ended-");
    expect(errs.join("\n")).toContain(`${BASE}-2.md`);
    expect(process.exitCode).toBe(1);
  });
});
