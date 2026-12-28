import { existsSync, readFileSync, readdirSync, statSync } from "fs";
import { homedir } from "os";
import { dirname, join } from "path";

// Was the text of a letter ever on screen in the house that owns the inbox? Asked before `maw inbox read` closes it.
// Evidence is the Claude Code transcript of that repo: a user turn, a message that came in while it worked (queued_command),
// or a tool result (cat, `maw inbox show`). What a hook adds beside a prompt is a preview, not the letter: it does not count.

export interface Letter { body: string; timestamp: Date }

const BEFORE_MS = 10_000;            // the file is written before the text is typed; allowance for clocks
const TYPED_WITHIN_MS = 6 * 3600_000; // a turn later than this that starts alike is another letter; a file may be opened any time
const BUDGET_MS = 3_000;

const squeeze = (s: string) => s.replace(/\s+/g, " ").trim();
const textOf = (c: unknown): string =>
  typeof c === "string" ? c
    : Array.isArray(c) ? c.filter((x: any) => x?.type === "text").map((x: any) => x.text ?? "").join(" ") : "";

/** Claude Code keeps the sessions of a folder under its path with every other character turned into "-". */
export function transcriptDir(inboxDir: string): string {
  const repo = dirname(dirname(inboxDir));
  return join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "projects", repo.replace(/[^A-Za-z0-9]/g, "-"));
}

function carries(record: any, core: string, sent: number): boolean {
  const queued = record?.type === "attachment" && record.attachment?.type === "queued_command";
  if (!queued && record?.type !== "user") return false;
  const at = Date.parse(record.timestamp ?? "");
  if (at < sent - BEFORE_MS) return false;
  const content = queued ? record.attachment.prompt : record.message?.content;
  const start = squeeze(core.slice(0, 300));                 // a listing shows about 50 characters: that is not reading
  if (!(at > sent + TYPED_WITHIN_MS) && squeeze(textOf(content)).includes(start)) return true;
  if (!Array.isArray(content)) return false;
  return content.some((x: any) => {
    if (x?.type !== "tool_result") return false;
    const text = textOf(x.content);
    return squeeze(text).includes(start) || squeeze(text.replace(/^ *\d+[\t→]/gm, "")).includes(start);   // the Read tool numbers the lines
  });
}

/** true / false, or null when nobody can tell: no session of this repo since the letter came, or it took too long. */
export function wasShown(inboxDir: string, letter: Letter, budgetMs = BUDGET_MS): boolean | null {
  const core = letter.body.replace(/^\s*\[[^\]]{1,80}\]\s*/, "").trim();
  const sent = letter.timestamp.getTime();
  const dir = transcriptDir(inboxDir);
  if (!core || !Number.isFinite(sent) || !existsSync(dir)) return null;
  // the longest word at the start stands in the file as it is (no blank, quote or backslash): find it first, then parse only that line
  const word = core.slice(0, 40).split(/[\s"\\\u0000-\u001f]+/).sort((a, b) => b.length - a.length)[0];
  if (!word) return null;
  const needle = Buffer.from(word.replace(/[\ud800-\udbff]$/, ""));
  if (!needle.length) return null;
  const started = Date.now();
  try {
    const files = readdirSync(dir).filter(f => f.endsWith(".jsonl")).map(f => join(dir, f))
      .map(path => ({ path, at: statSync(path).mtimeMs })).filter(f => f.at >= sent - BEFORE_MS).sort((a, b) => b.at - a.at);
    if (!files.length) return null;
    for (const { path } of files) {
      const buf = readFileSync(path);
      for (let i = buf.indexOf(needle); i >= 0;) {
        if (Date.now() - started > budgetMs) return null;
        const from = buf.lastIndexOf(10, i) + 1;
        const to = buf.indexOf(10, i) < 0 ? buf.length : buf.indexOf(10, i);
        let record: any;
        try { record = JSON.parse(buf.toString("utf-8", from, to)); } catch { /* a line still being written */ }
        if (record && carries(record, core, sent)) return true;
        i = buf.indexOf(needle, to);
      }
      if (Date.now() - started > budgetMs) return null;
    }
    return false;
  } catch {
    return null;
  }
}
