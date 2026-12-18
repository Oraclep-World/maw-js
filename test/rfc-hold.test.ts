import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { rfcHoldReason } from "../src/commands/shared/rfc-hold";

const NOW = Date.UTC(2026, 11, 18, 5, 0, 0); // fixed "now" (ms)
// Times in the files are LOCAL time, same as rfc writes them.
const fmt = (ms: number) => {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

let dir: string;

/** Write the ready flag for `house`, `ageS` seconds old, content time = its mtime. */
function flag(house: string, ageS: number, content?: string) {
  const at = NOW - ageS * 1000;
  const path = join(dir, "ready", house);
  writeFileSync(path, content ?? `${fmt(at)}\tabc123\ttopic\n`);
  utimesSync(path, at / 1000, at / 1000);
}
function clearLog(...rows: string[]) {
  writeFileSync(join(dir, "clear-log.tsv"), rows.join("\n") + "\n");
}
const row = (time: string, house: string, status: string) =>
  `${time}\t${house}\twXT:p1\tdeadbeef\t${status}\tnote`;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "rfc-hold-"));
  mkdirSync(join(dir, "ready"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("rfcHoldReason", () => {
  test("fresh flag, no clear-log row → held", () => {
    flag("ferris", 30);
    clearLog(row(fmt(NOW - 3600_000), "ferris", "ABORT"));
    const why = rfcHoldReason("ferris", NOW, dir);
    expect(why).toContain("held: ferris is being cleared by rfc (ready flag 30s old)");
    expect(why).toContain("/recap");
  });

  test("flag older than 120 s → not held", () => {
    flag("ferris", 121);
    clearLog();
    expect(rfcHoldReason("ferris", NOW, dir)).toBeNull();
  });

  test("flag exactly 120 s old → still held", () => {
    flag("ferris", 120);
    clearLog();
    expect(rfcHoldReason("ferris", NOW, dir)).not.toBeNull();
  });

  test("OK clear at the flag time or later → not held", () => {
    flag("ferris", 60);
    clearLog(row(fmt(NOW - 60_000), "ferris", "OK"));
    expect(rfcHoldReason("ferris", NOW, dir)).toBeNull();
    clearLog(row(fmt(NOW - 10_000), "ferris", "OK"));
    expect(rfcHoldReason("ferris", NOW, dir)).toBeNull();
  });

  test("OK clear BEFORE the flag → still held", () => {
    flag("ferris", 60);
    clearLog(row(fmt(NOW - 600_000), "ferris", "OK"));
    expect(rfcHoldReason("ferris", NOW, dir)).not.toBeNull();
  });

  test("OK row for ANOTHER house → still held", () => {
    flag("ferris", 60);
    clearLog(row(fmt(NOW - 10_000), "foodyqa", "OK"));
    expect(rfcHoldReason("ferris", NOW, dir)).not.toBeNull();
  });

  test("ABORT row after the flag is not a clear → still held", () => {
    flag("ferris", 60);
    clearLog(row(fmt(NOW - 10_000), "ferris", "ABORT"));
    expect(rfcHoldReason("ferris", NOW, dir)).not.toBeNull();
  });

  test("no flag for this house → not held", () => {
    flag("ferris", 10);
    clearLog();
    expect(rfcHoldReason("aegis", NOW, dir)).toBeNull();
  });

  test("garbage flag content → not held (fail open)", () => {
    flag("ferris", 10, "not a time\tx\ty\n");
    clearLog();
    expect(rfcHoldReason("ferris", NOW, dir)).toBeNull();
  });

  test("empty flag → not held (fail open)", () => {
    flag("ferris", 10, "");
    clearLog();
    expect(rfcHoldReason("ferris", NOW, dir)).toBeNull();
  });

  test("clear-log missing → not held (fail open)", () => {
    flag("ferris", 10);
    expect(rfcHoldReason("ferris", NOW, dir)).toBeNull();
  });

  test("missing rfc dir → not held", () => {
    expect(rfcHoldReason("ferris", NOW, join(dir, "nope"))).toBeNull();
  });

  test("flag mtime in the future (clock skew) → not held", () => {
    flag("ferris", -300);
    clearLog();
    expect(rfcHoldReason("ferris", NOW, dir)).toBeNull();
  });

  test("house name that could leave the ready dir → not held", () => {
    flag("ferris", 10);
    clearLog();
    expect(rfcHoldReason("../ready/ferris", NOW, dir)).toBeNull();
    expect(rfcHoldReason("", NOW, dir)).toBeNull();
  });
});
