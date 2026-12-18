/**
 * rfc-hold.ts — hold `maw hey` keystrokes while rfc is clearing a house.
 *
 * rfc's clear script aborts when the house gets busy; a letter typed into the
 * pane in that window makes it busy. The clear script touches
 * `<dir>/clearing/<house>` at the start of each attempt and removes it on exit.
 * While that marker is a regular file 0..120 s old, the letter goes to ψ/inbox
 * only (ora101-oracle#30). maw only reads the marker, never writes it.
 *
 * (The earlier ready-flag + clear-log rule never held anything: the flag is
 * written 3.5-8.7 min before the clear attempt. ferris, PR #3.)
 *
 * FAIL OPEN: any error or oddity returns null (= deliver as before). A letter
 * held with nobody to wake is worse than one aborted clear, which can retry.
 */

import { lstatSync } from "fs";
import { homedir } from "os";
import { join } from "path";

export const RFC_HOLD_WINDOW_MS = 120_000;

export function rfcDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.MAW_RFC_DIR || join(homedir(), ".oracle", "rfc");
}

/** Why a letter to `house` must be held right now, or null to deliver normally. */
export function rfcHoldReason(house: string, nowMs: number, dir: string = rfcDir()): string | null {
  try {
    // house becomes a file name: refuse anything that could leave the clearing dir
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(house) || house.includes("..")) return null;

    const st = lstatSync(join(dir, "clearing", house)); // lstat: a symlink is not a marker
    if (!st.isFile()) return null;
    const ageMs = nowMs - st.mtimeMs;
    if (!(ageMs >= 0 && ageMs <= RFC_HOLD_WINDOW_MS)) return null;

    return `held: ${house} is being cleared by rfc right now (marker ${Math.round(ageMs / 1000)}s old) — letter is in its ψ/inbox, it reads it at /recap`;
  } catch {
    return null;
  }
}
