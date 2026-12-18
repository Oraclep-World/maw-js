/**
 * rfc-hold.ts — hold `maw hey` keystrokes while rfc is about to clear a house.
 *
 * rfc's clear script aborts when the house gets busy; a letter typed into the
 * pane in that window makes it busy. So while the house's ready flag is fresh
 * and no later OK clear is logged, the letter goes to ψ/inbox only
 * (ora101-oracle#30).
 *
 * Flag:      <dir>/ready/<house>   "<YYYY-MM-DD HH:MM:SS>\t<sha>\t<topic>"
 * Clear log: <dir>/clear-log.tsv   "<time>\t<house>\t<pane>\t<sha>\t<status>\t<note>"
 *
 * FAIL OPEN: any error or oddity returns null (= deliver as before). A letter
 * held with nobody to wake is worse than one aborted clear, which can retry.
 */

import { readFileSync, statSync } from "fs";
import { homedir } from "os";
import { join } from "path";

export const RFC_HOLD_WINDOW_MS = 120_000;

export function rfcDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.MAW_RFC_DIR || join(homedir(), ".oracle", "rfc");
}

/** "YYYY-MM-DD HH:MM:SS" (local time) → epoch ms, or null if it is not that. */
function parseLocalTime(text: string | undefined): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec((text ?? "").trim());
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number) as [number, number, number, number, number, number];
  const ms = new Date(y, mo - 1, d, h, mi, s).getTime();
  return Number.isNaN(ms) ? null : ms;
}

/** Why a letter to `house` must be held right now, or null to deliver normally. */
export function rfcHoldReason(house: string, nowMs: number, dir: string = rfcDir()): string | null {
  try {
    // house becomes a file name: refuse anything that could leave the ready dir
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(house) || house.includes("..")) return null;

    const flagPath = join(dir, "ready", house);
    const ageMs = nowMs - statSync(flagPath).mtimeMs;
    if (!(ageMs >= 0 && ageMs <= RFC_HOLD_WINDOW_MS)) return null;

    const flagTime = parseLocalTime(readFileSync(flagPath, "utf8").split("\t")[0]);
    if (flagTime === null) return null;

    for (const line of readFileSync(join(dir, "clear-log.tsv"), "utf8").split("\n")) {
      const cols = line.split("\t");
      if (cols[1] !== house || cols[4] !== "OK") continue;
      const clearedAt = parseLocalTime(cols[0]);
      if (clearedAt !== null && clearedAt >= flagTime) return null; // the clear already happened
    }

    return `held: ${house} is being cleared by rfc (ready flag ${Math.round(ageMs / 1000)}s old) — letter is in its ψ/inbox, it reads it at /recap`;
  } catch {
    return null;
  }
}
