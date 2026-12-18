import { describe, expect, test } from "bun:test";
import { typedBoxHoldReason } from "../src/commands/shared/typed-box-hold";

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
});
