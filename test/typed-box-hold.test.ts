import { describe, expect, test } from "bun:test";
import { typedBoxHoldReason } from "../src/commands/shared/typed-box-hold";
import { formatWakeInboxPrompt } from "../src/commands/shared/wake-inbox-drain";

// Shapes of `tmux capture-pane -e -p` for a Claude Code pane: chat, input box, statusline below.
const ESC = "\x1b";
const pane = (inputLine: string) => `earlier chat\n❯ old turn echoed in history\n──────\n${inputLine}\n──────\n  statusline 1\n  statusline 2`;

describe("typedBoxHoldReason (ora101-oracle#31)", () => {
  test("typed text on the input line → held, names the house", () => {
    const why = typedBoxHoldReason("rfc", pane("❯ // half-typed line"));
    expect(why).toBe("held: rfc's input box has typed text (someone is typing) — letter is in its ψ/inbox");
  });

  test("typed text followed by a dim suggestion tail still counts as typed", () => {
    expect(typedBoxHoldReason("rfc", pane(`❯ hello ${ESC}[2mghost${ESC}[0m`))).not.toBeNull();
  });

  test("dim suggestion only (reset with ESC[0m) → null", () => {
    expect(typedBoxHoldReason("rfc", pane(`❯ ${ESC}[2mrun the tests${ESC}[0m`))).toBeNull();
  });

  test("dim suggestion only (reset with ESC[22m) → null", () => {
    expect(typedBoxHoldReason("rfc", pane(`❯ ${ESC}[2mrun the tests${ESC}[22m`))).toBeNull();
  });

  test("empty ❯ box → null", () => {
    expect(typedBoxHoldReason("rfc", pane("❯ "))).toBeNull();
    expect(typedBoxHoldReason("rfc", pane("❯"))).toBeNull();
  });

  test("empty box with a block cursor cell → null", () => {
    expect(typedBoxHoldReason("rfc", pane(`❯ ${ESC}[7m ${ESC}[27m`))).toBeNull();
  });

  test("no input line at all (shell pane) → null", () => {
    expect(typedBoxHoldReason("rfc", "agent@host:~$ unsent command text\n")).toBeNull();
  });

  test("empty capture → null", () => {
    expect(typedBoxHoldReason("rfc", "")).toBeNull();
  });

  // ferris FIX on c65b83c2: text in the box is not always a person.
  describe("maw-generated box text is not someone typing", () => {
    const wake = formatWakeInboxPrompt([{ filename: "a.md", content: "x" } as any, { filename: "b.md", content: "x" } as any], 1).trim();

    test("the real wake-inbox-drain prompt (N=3) → null", () => {
      expect(wake).toContain("You have 3 unread messages");
      expect(typedBoxHoldReason("beta", pane(`❯\u00a0${wake}`))).toBeNull();
      expect(typedBoxHoldReason("beta", pane("❯ You have 12 unread messages in inbox. Run maw inbox --unread to review."))).toBeNull();
    });

    test("wake prompt cut off at the row end → null", () => {
      for (const cut of ["You have 3 unread mess", "You have 3 unread messages in inbox. Run maw inb", "You have 3", "You have 3 "]) {
        expect(typedBoxHoldReason("beta", pane(`❯\u00a0${cut}`))).toBeNull();
      }
    });

    test("a maw signature [node:agent] at the start → null", () => {
      expect(typedBoxHoldReason("rfc", pane("❯\u00a0[main:other] 📄 FYI the build is done"))).toBeNull();
      expect(typedBoxHoldReason("rfc", pane("❯\u00a0[main:herdr-02-other] 💬 DISCUSS new case"))).toBeNull();
    });

    test("the real signatures followed by text → null", () => {
      for (const sig of ["[main:other]", "[main:herdr-02-other]", "[main:Ferris]", "[main:rfc-watch]", "[main:ora101]"]) {
        expect(typedBoxHoldReason("rfc", pane(`❯\u00a0${sig} 🔨 DO something`))).toBeNull();
      }
    });

    test("a person's bracket that only looks like a signature → held (stranger FIX on 2af684ea)", () => {
      for (const text of ["[10:30] meeting", "[note: check] x", "[a:b]x", "[main:other", "[:x] y", "[a b:c] d"]) {
        expect(typedBoxHoldReason("rfc", pane(`❯\u00a0${text}`))).not.toBeNull();
      }
    });

    test("human text → held", () => {
      expect(typedBoxHoldReason("rfc", pane("❯\u00a0// เพราะเดี๋ยวเขาก็ส่งตาม"))).toContain("held: rfc's input box has typed text");
    });

    test("human text that merely contains 'unread messages' → held", () => {
      expect(typedBoxHoldReason("rfc", pane("❯\u00a0why do I have 3 unread messages in inbox?"))).not.toBeNull();
      expect(typedBoxHoldReason("rfc", pane("❯\u00a0You have 3 unread messages but I am typing something else"))).not.toBeNull();
      expect(typedBoxHoldReason("rfc", pane("❯\u00a0see [main:other] above"))).not.toBeNull();
    });
  });
});
