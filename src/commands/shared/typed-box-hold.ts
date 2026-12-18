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
 * FAIL OPEN: no input line (null), empty box, dim-only box → null = deliver as
 * before. A letter held with nobody to wake is worse than a merged line.
 */

import { agentInputLineText } from "../../core/transport/tmux-class";

/** How many pane lines to read: the input box + a multi-line statusline under it. */
export const TYPED_BOX_CAPTURE_LINES = 20;

/** Why a letter to `house` must be held, or null to deliver normally. */
export function typedBoxHoldReason(house: string, paneContent: string): string | null {
  let text: string | null;
  try {
    text = agentInputLineText(paneContent);
  } catch {
    return null;
  }
  if (!text || !text.trim()) return null;
  return `held: ${house}'s input box has typed text (someone is typing) — letter is in its ψ/inbox`;
}
