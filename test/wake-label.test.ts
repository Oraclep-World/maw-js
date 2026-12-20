import { describe, expect, test } from "bun:test";
import { decideInboxOnly, hasWakeLabel, labelHead, WAKE_LABEL_WINDOW } from "../src/commands/shared/wake-label";

describe("hasWakeLabel", () => {
  const sig = "[main:alpha] ";

  for (const label of ["🔨 DO restart it", "💬 DISCUSS the plan", "🔔 alarm: disk full"]) {
    test(`wakes: ${label}`, () => {
      expect(hasWakeLabel(label)).toBe(true);
      expect(hasWakeLabel(sig + label)).toBe(true);
      expect(hasWakeLabel(`  \n${sig}  ${label}`)).toBe(true);
    });
  }

  for (const reply of ["done — merged", "Done.", "DONE", "ended: helper closed", "Ended", "PASS on abc123", "PASS", "FIX: two holes", "💬 done, see PR", "💬 PASS", "💬FIX x"]) {
    test(`reply word wakes: ${reply}`, () => {
      expect(hasWakeLabel(reply)).toBe(true);
      expect(hasWakeLabel(sig + reply)).toBe(true);
    });
  }

  for (const text of ["pass the salt", "fix later", "Pass", "Fix it", "doneness check", "endedness", "PASSED", "FIXES", "finished — done"]) {
    test(`not a reply word: ${text}`, () => {
      expect(hasWakeLabel(text)).toBe(false);
      expect(hasWakeLabel(sig + text)).toBe(false);
    });
  }

  test("📄 FYI and plain text do not wake", () => {
    expect(hasWakeLabel("📄 FYI build is green")).toBe(false);
    expect(hasWakeLabel(sig + "📄 FYI build is green")).toBe(false);
    expect(hasWakeLabel("hello there")).toBe(false);
    expect(hasWakeLabel(sig + "hello there")).toBe(false);
    expect(hasWakeLabel("")).toBe(false);
  });

  test("📄 at the start wins over a wake emoji close behind it", () => {
    expect(hasWakeLabel("📄 FYI (no 🔨 needed)")).toBe(false);
  });

  test("a label quoted deep in a long FYI does not wake", () => {
    const body = "FYI: the new rule says a letter that starts with 🔨 DO wakes the house";
    expect(body.indexOf("🔨")).toBeGreaterThan(WAKE_LABEL_WINDOW);
    expect(hasWakeLabel(body)).toBe(false);
    expect(hasWakeLabel(sig + body)).toBe(false);
  });

  test("window edge: an emoji starting at code point 39 wakes, at 40 does not", () => {
    expect(hasWakeLabel("x".repeat(WAKE_LABEL_WINDOW - 1) + "🔨")).toBe(true);
    expect(hasWakeLabel("x".repeat(WAKE_LABEL_WINDOW) + "🔨")).toBe(false);
    // the window counts after the signature
    expect(hasWakeLabel(sig + "x".repeat(WAKE_LABEL_WINDOW - 1) + "🔨")).toBe(true);
  });

  test("only ONE signature is skipped; a bracket with spaces is not a signature", () => {
    expect(labelHead("[a:b] [c:d] done")).toBe("[c:d] done");
    expect(hasWakeLabel("[a:b] [c:d] done")).toBe(false);
    expect(hasWakeLabel("[10 30] done")).toBe(false);
  });

  test("a reply word must be at the start, not later", () => {
    expect(hasWakeLabel("the job is done")).toBe(false);
    expect(hasWakeLabel(sig + "status: PASS")).toBe(false);
  });
});

describe("decideInboxOnly", () => {
  test("--inbox always wins, also over --wake and a label", () => {
    expect(decideInboxOnly("🔨 DO x", { inboxOnly: true, wake: true })).toEqual({ inboxOnly: true, downgraded: false });
  });
  test("--wake forces typing for an unlabelled letter", () => {
    expect(decideInboxOnly("hello", { wake: true })).toEqual({ inboxOnly: false, downgraded: false });
  });
  test("no flag: label decides", () => {
    expect(decideInboxOnly("hello", {})).toEqual({ inboxOnly: true, downgraded: true });
    expect(decideInboxOnly("🔨 DO", {})).toEqual({ inboxOnly: false, downgraded: false });
  });
});
