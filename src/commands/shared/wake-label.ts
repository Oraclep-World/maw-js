/**
 * wake-label.ts — a `maw hey` letter that starts with 📄 (FYI) is delivered
 * like `--inbox`: file written, nothing typed into the receiver's pane.
 * Every other letter is typed as before.
 *
 * "Start" = after leading whitespace and ONE optional signature `[node:name]`
 * (bracketed, no spaces, ≤ 80 chars) plus the whitespace after it.
 */

const SIGNATURE = /^\[[^\]\s]{1,80}\]\s*/u;

/** The text the label is read from: message minus leading space and one signature. */
export function labelHead(message: string): string {
  return message.trimStart().replace(SIGNATURE, "");
}

export function isFyiLetter(message: string): boolean {
  return labelHead(message).startsWith("📄");
}

export const FYI_INBOX_REASON = "📄 FYI — delivered to inbox only; use --wake to type it";

/**
 * Final inbox-only decision for one send.
 * `--inbox` always wins; `--wake` forces typing; otherwise only a 📄 letter is inbox-only.
 */
export function decideInboxOnly(message: string, opts: { inboxOnly?: boolean; wake?: boolean }): {
  inboxOnly: boolean;
  downgraded: boolean;
} {
  if (opts.inboxOnly) return { inboxOnly: true, downgraded: false };
  if (opts.wake) return { inboxOnly: false, downgraded: false };
  const downgraded = isFyiLetter(message);
  return { inboxOnly: downgraded, downgraded };
}
