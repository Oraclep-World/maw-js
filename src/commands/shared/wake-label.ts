/**
 * wake-label.ts — decide whether a `maw hey` letter may be typed into the
 * receiver's pane (= wake it) or only written to its inbox.
 *
 * A letter wakes the receiver only when its START carries a wake label:
 *   - 🔨 (do), 💬 (discuss) or 🔔 (alarm) within the first WAKE_LABEL_WINDOW
 *     characters (code points), or
 *   - a reply word at the very start: `done` / `ended` (any case) or
 *     `PASS` / `FIX` (exact case), optionally preceded by `💬 `.
 * "Start" is measured after leading whitespace and ONE optional signature
 * `[node:name]` (bracketed, no spaces, ≤ 80 chars) plus the whitespace after it.
 * A letter whose start is `📄` is FYI and never wakes, even if a wake emoji
 * follows inside the window.
 *
 * Everything else (📄 FYI, no label, a label quoted deep in the body) is
 * delivered like `--inbox`: file written, nothing typed.
 */

export const WAKE_LABEL_WINDOW = 40;
export const WAKE_EMOJIS = ["🔨", "💬", "🔔"] as const;

const SIGNATURE = /^\[[^\]\s]{1,80}\]\s*/u;
const REPLY_WORD_ANY_CASE = /^(?:💬\s*)?(?:done|ended)(?![\p{L}\p{N}_])/iu;
const REPLY_WORD_EXACT = /^(?:💬\s*)?(?:PASS|FIX)(?![\p{L}\p{N}_])/u;

/** The text a label is looked for in: message minus leading space and one signature. */
export function labelHead(message: string): string {
  return message.trimStart().replace(SIGNATURE, "");
}

/** True when the letter carries a wake label at its start (see module doc). */
export function hasWakeLabel(message: string): boolean {
  const head = labelHead(message);
  if (head.startsWith("📄")) return false;
  if (REPLY_WORD_ANY_CASE.test(head) || REPLY_WORD_EXACT.test(head)) return true;
  const window = Array.from(head).slice(0, WAKE_LABEL_WINDOW).join("");
  return WAKE_EMOJIS.some((emoji) => window.includes(emoji));
}

export const NO_WAKE_LABEL_REASON =
  "no wake label (🔨/💬/🔔/done/PASS/FIX) — delivered to inbox only; use --wake to type it";

/**
 * Final inbox-only decision for one send.
 * `--inbox` always wins; `--wake` forces typing; otherwise the label decides.
 */
export function decideInboxOnly(message: string, opts: { inboxOnly?: boolean; wake?: boolean }): {
  inboxOnly: boolean;
  downgraded: boolean;
} {
  if (opts.inboxOnly) return { inboxOnly: true, downgraded: false };
  if (opts.wake) return { inboxOnly: false, downgraded: false };
  const downgraded = !hasWakeLabel(message);
  return { inboxOnly: downgraded, downgraded };
}
