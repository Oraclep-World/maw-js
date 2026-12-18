import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { rfcHoldReason } from "../src/commands/shared/rfc-hold";

const NOW = Date.UTC(2026, 11, 18, 5, 0, 0); // fixed "now" (ms)

let dir: string;

function stamp(path: string, atMs: number) {
  utimesSync(path, atMs / 1000, atMs / 1000);
}
/** Marker for `house`, `ageS` seconds old at NOW. */
function marker(house: string, ageS: number) {
  const path = join(dir, "clearing", house);
  writeFileSync(path, "");
  stamp(path, NOW - ageS * 1000);
}
function readyFlag(house: string, atMs: number) {
  const path = join(dir, "ready", house);
  writeFileSync(path, "2026-12-18 11:56:17\tabc123\ttopic\n");
  stamp(path, atMs);
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "rfc-hold-"));
  mkdirSync(join(dir, "clearing"));
  mkdirSync(join(dir, "ready"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("rfcHoldReason (clearing marker)", () => {
  test("fresh marker → held", () => {
    marker("ferris", 30);
    const why = rfcHoldReason("ferris", NOW, dir);
    expect(why).toContain("held: ferris is being cleared by rfc right now (marker 30s old)");
    expect(why).toContain("/recap");
  });

  test("marker exactly 120 s old → held; 121 s old → delivered", () => {
    marker("ferris", 120);
    expect(rfcHoldReason("ferris", NOW, dir)).not.toBeNull();
    marker("ferris", 121);
    expect(rfcHoldReason("ferris", NOW, dir)).toBeNull();
  });

  test("marker for another house → delivered", () => {
    marker("foodyqa", 5);
    expect(rfcHoldReason("ferris", NOW, dir)).toBeNull();
  });

  test("no marker but a fresh ready flag → delivered", () => {
    readyFlag("ferris", NOW - 10_000);
    expect(rfcHoldReason("ferris", NOW, dir)).toBeNull();
  });

  test("marker is a directory → delivered", () => {
    mkdirSync(join(dir, "clearing", "ferris"));
    expect(rfcHoldReason("ferris", NOW, dir)).toBeNull();
  });

  test("marker is a symlink (even to a fresh file) → delivered", () => {
    const real = join(dir, "real");
    writeFileSync(real, "");
    stamp(real, NOW - 5_000);
    symlinkSync(real, join(dir, "clearing", "ferris"));
    expect(rfcHoldReason("ferris", NOW, dir)).toBeNull();
  });

  test("marker mtime in the future (clock skew) → delivered", () => {
    marker("ferris", -300);
    expect(rfcHoldReason("ferris", NOW, dir)).toBeNull();
  });

  test("missing dir → delivered", () => {
    expect(rfcHoldReason("ferris", NOW, join(dir, "nope"))).toBeNull();
  });

  test("bad house names → delivered", () => {
    marker("ferris", 10);
    for (const bad of ["", "..", "../clearing/ferris", "a/b", ".hidden", "fer ris"]) {
      expect(rfcHoldReason(bad, NOW, dir)).toBeNull();
    }
  });

  test("real timings: flag 11:56:17, marker 12:04:26, now 12:04:56 → held; no marker → delivered", () => {
    const at = (hms: string) => new Date(`2026-12-18T${hms}`).getTime(); // local time
    const now = at("12:04:56");
    readyFlag("ferris", at("11:56:17"));
    // what 0c0f1d4a got wrong: the flag is 8.6 min old, so a flag-based window holds nothing
    expect(rfcHoldReason("ferris", now, dir)).toBeNull();
    const path = join(dir, "clearing", "ferris");
    writeFileSync(path, "");
    stamp(path, at("12:04:26"));
    expect(rfcHoldReason("ferris", now, dir)).toContain("marker 30s old");
  });
});
