/**
 * typed-box-hold.ts — do not type a `maw hey` letter into an input box that
 * already holds someone's half-typed text (ora101-oracle#31).
 *
 * Case: 18 Dec 2026, a letter was typed into rfc's pane while Pleam had a
 * half-typed line in its box; the two merged. The reader is agentInputLineText
 * (it strips faint spans = Claude's prompt suggestion, which is NOT human input),
 * so the capture handed in here MUST carry escape codes (`capture-pane -e`,
 * which Tmux.capture does).
 *
 * Text in the box is not always a person (ferris FIX, measured on live panes): maw's own
 * wake-inbox prompt sits unsent in some boxes, and a maw letter whose submit failed stays
 * there too. Neither is "someone typing" — holding on them would leave those houses with
 * nobody to wake them. They return null.
 *
 * FAIL OPEN: no input line (null), empty box, dim-only box → null = deliver as
 * before. A letter held with nobody to wake is worse than a merged line.
 */

import { agentInputLineText } from "../../core/transport/tmux-class";
import { WAKE_INBOX_PROMPT_HEAD, WAKE_INBOX_PROMPT_TAIL } from "./wake-inbox-drain";

/** How many pane lines to read: the input box + a multi-line statusline under it. */
export const TYPED_BOX_CAPTURE_LINES = 20;

/**
 * The real `[node:agent]` signature (formatSignedMessage in comm-send.ts writes it): both
 * names start with a letter and have no spaces, and the bracket is followed by whitespace
 * or the end. Tighter than formatSignedMessage's own "already signed" test on purpose —
 * a person's "[10:30] meeting" or "[note: check] …" must still count as typing.
 */
const MAW_SIGNATURE_RE = /^\[[A-Za-z][\w.-]*:[A-Za-z][\w.-]*\](?:\s|$)/;

/**
 * True when `text` is the wake-inbox prompt, possibly cut off where the row ends
 * (the input line is one terminal row; a longer prompt wraps below it). The number must be
 * there, so a human's "You have " alone is not mistaken for it.
 */
function isWakeInboxPrompt(text: string): boolean {
  if (!text.startsWith(WAKE_INBOX_PROMPT_HEAD)) return false;
  const m = text.slice(WAKE_INBOX_PROMPT_HEAD.length).match(/^(\d+)([\s\S]*)$/);
  return m !== null && WAKE_INBOX_PROMPT_TAIL.startsWith(m[2]);
}

/** Why a letter to `house` must be held, or null to deliver normally. */
export function typedBoxHoldReason(house: string, paneContent: string): string | null {
  let text: string | null;
  try {
    text = agentInputLineText(paneContent);
  } catch {
    return null;
  }
  const typed = text?.trim();
  if (!typed) return null;
  if (isWakeInboxPrompt(typed) || MAW_SIGNATURE_RE.test(typed)) return null; // maw wrote it, not a person
  return `held: ${house}'s input box has typed text (someone is typing) — letter is in its ψ/inbox`;
}
