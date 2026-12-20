import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { heyWakeSkipReason, isResting, parseRestingList, restingFilePath } from "../src/commands/shared/resting";

describe("resting houses", () => {
  const dir = mkdtempSync(join(tmpdir(), "maw-resting-unit-"));
  const file = join(dir, "resting.txt");
  writeFileSync(file, "# list\nalpha\n  07-Beta-oracle   # note\n\n#gamma\n");

  test("parse: one name per line, # comments, blanks skipped", () => {
    expect(parseRestingList("# x\nalpha\n beta # c\n\n#gamma\n")).toEqual(["alpha", "beta"]);
  });

  test("names compared with the oracle-name normalisation", () => {
    expect(isResting("alpha", file)).toBe(true);
    expect(isResting("ALPHA-oracle", file)).toBe(true);
    expect(isResting("12-alpha", file)).toBe(true);
    expect(isResting("beta", file)).toBe(true);
    expect(isResting("gamma", file)).toBe(false);
    expect(isResting("alphabet", file)).toBe(false);
  });

  test("no path or unreadable file → nobody resting", () => {
    expect(isResting("alpha", null)).toBe(false);
    expect(isResting("alpha", join(dir, "missing.txt"))).toBe(false);
  });

  test("path: env wins, then config rest.file, else off", () => {
    expect(restingFilePath({ MAW_RESTING_FILE: "/a" }, { rest: { file: "/b" } })).toBe("/a");
    expect(restingFilePath({}, { rest: { file: "/b" } })).toBe("/b");
    expect(restingFilePath({}, {})).toBeNull();
  });

  test("skip reason: --wake wins, then inbox-only, then resting", () => {
    expect(heyWakeSkipReason("alpha", { wake: true, inboxOnly: true, restingFile: file })).toBeNull();
    expect(heyWakeSkipReason("gamma", { inboxOnly: true, restingFile: file })).toContain("not woken");
    expect(heyWakeSkipReason("alpha", { inboxOnly: false, restingFile: file })).toBe("alpha is resting — letter left in its inbox, not woken");
    expect(heyWakeSkipReason("gamma", { inboxOnly: false, restingFile: file })).toBeNull();
  });
});
