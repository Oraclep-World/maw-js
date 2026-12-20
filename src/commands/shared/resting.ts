/**
 * resting.ts — houses that are resting must not be woken by `maw hey`.
 *
 * The list is a plain file: one house name per line, `#` starts a comment.
 * Its path comes from env MAW_RESTING_FILE, else maw config `rest.file`;
 * neither set = feature off. An unreadable file counts as "nobody resting"
 * (fail open: the letter is still delivered as before).
 */
import { readFileSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import { isSameOracleName } from "./oracle-name-key";

export const RESTING_FILE_ENV = "MAW_RESTING_FILE";

export function restingFilePath(
  env: NodeJS.ProcessEnv = process.env,
  config?: { rest?: { file?: string } } | null,
): string | null {
  const raw = env[RESTING_FILE_ENV]?.trim() || config?.rest?.file?.trim();
  if (!raw) return null;
  return raw.startsWith("~/") ? join(homedir(), raw.slice(2)) : raw;
}

export function parseRestingList(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.replace(/#.*$/, "").trim())
    .filter(Boolean);
}

export function isResting(house: string, path: string | null): boolean {
  if (!path) return false;
  let text: string;
  try { text = readFileSync(path, "utf-8"); } catch { return false; }
  return parseRestingList(text).some((name) => isSameOracleName(name, house));
}

/**
 * Why `maw hey` must not auto-wake `house`, or null to wake as before.
 * `--wake` always wakes; an inbox-only letter or a resting house does not.
 */
export function heyWakeSkipReason(
  house: string,
  opts: { wake?: boolean; inboxOnly: boolean; restingFile: string | null },
): string | null {
  if (opts.wake) return null;
  if (opts.inboxOnly) return `${house} is not live — inbox-only letter left in its inbox, not woken`;
  if (isResting(house, opts.restingFile)) return `${house} is resting — letter left in its inbox, not woken`;
  return null;
}
