import { describe, expect, test } from "bun:test";
import { decideInboxOnly, isFyiLetter, labelHead } from "../src/commands/shared/wake-label";

describe("isFyiLetter", () => {
  const sig = "[main:alpha] ";

  test("📄 at the start, with or without a signature", () => {
    expect(isFyiLetter("📄 FYI build is green")).toBe(true);
    expect(isFyiLetter(sig + "📄 FYI build is green")).toBe(true);
    expect(isFyiLetter(`  \n${sig}  📄FYI`)).toBe(true);
  });

  for (const text of ["hello", "🔨 DO restart", "💬 DISCUSS", "🔔 disk full", "done", "PASS", "FIX: x", ""]) {
    test(`not FYI: ${JSON.stringify(text)}`, () => {
      expect(isFyiLetter(text)).toBe(false);
      expect(isFyiLetter(sig + text)).toBe(false);
    });
  }

  test("📄 later in the letter does not count", () => {
    expect(isFyiLetter("note: 📄 FYI quoted")).toBe(false);
    expect(isFyiLetter(sig + "🔨 DO read the 📄 file")).toBe(false);
  });

  test("only ONE signature is skipped; a bracket with spaces is not a signature", () => {
    expect(labelHead("[a:b] [c:d] 📄")).toBe("[c:d] 📄");
    expect(isFyiLetter("[a:b] [c:d] 📄 x")).toBe(false);
    expect(isFyiLetter("[10 30] 📄 x")).toBe(false);
  });
});

describe("decideInboxOnly", () => {
  test("--inbox always wins", () => {
    expect(decideInboxOnly("🔨 DO x", { inboxOnly: true, wake: true })).toEqual({ inboxOnly: true, downgraded: false });
  });
  test("--wake types a 📄 letter", () => {
    expect(decideInboxOnly("📄 FYI", { wake: true })).toEqual({ inboxOnly: false, downgraded: false });
  });
  test("no flag: only 📄 is inbox-only", () => {
    expect(decideInboxOnly("📄 FYI", {})).toEqual({ inboxOnly: true, downgraded: true });
    expect(decideInboxOnly("hello", {})).toEqual({ inboxOnly: false, downgraded: false });
  });
});
