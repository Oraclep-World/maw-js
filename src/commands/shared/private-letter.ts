/**
 * Letters from a private team never land in a non-private house's repo.
 *
 * A house in team private that sends `maw hey <house outside private>`:
 *   - the letter goes to ~/.oracle/private-inbox/<receiver>/ (dir 700, file 600),
 *     outside every git repo, so no Stop-hook auto-save can commit it;
 *   - the receiver's pane gets ONE pointer line (sender + path), never the body,
 *     because pane text lands in the receiver's session transcript (indexed fleet-wide).
 * private → private and every other sender: unchanged.
 *
 * Members are read at send time from a team yaml (`members:` key). Its path comes from
 * env MAW_PRIVATE_TEAM_YAML, else maw config `privateTeam.yaml`; neither set = feature
 * OFF (no private team configured; silent). When configured but unreadable: the
 * last-known-good copy saved from that same path, else fail closed (every letter takes
 * the private route, with a warning).
 */
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "fs";
import { homedir } from "os";
import { createHash, randomBytes } from "crypto";
import { dirname, join, resolve } from "path";
import type { ReceiverInboxResult } from "./receiver-inbox";

export const PRIVATE_TEAM_YAML_ENV = "MAW_PRIVATE_TEAM_YAML";
export const PRIVATE_INBOX_ROOT_ENV = "MAW_PRIVATE_INBOX_ROOT";

/** Configured team yaml path, or null = no private team (feature off). */
export function privateTeamYamlPath(
  env: NodeJS.ProcessEnv = process.env,
  config?: { privateTeam?: { yaml?: string } } | null,
): string | null {
  const raw = env[PRIVATE_TEAM_YAML_ENV]?.trim() || config?.privateTeam?.yaml?.trim();
  if (!raw) return null;
  return raw.startsWith("~/") ? join(homedir(), raw.slice(2)) : raw;
}

export function defaultPrivateInboxRoot(env: NodeJS.ProcessEnv = process.env): string {
  return env[PRIVATE_INBOX_ROOT_ENV] || join(homedir(), ".oracle", "private-inbox");
}

export type PrivateMembers = { ok: true; members: Set<string>; off?: true } | { ok: false; reason: string };

/** Same key as receiver-inbox / live-inbox: drop node prefix, NN- ordinal, -oracle suffix; lowercase. */
export function privateNameKey(raw: string | undefined | null): string {
  let value = (raw ?? "").trim();
  if (value.includes(":")) {
    const parts = value.split(":").filter(Boolean);
    value = parts.length >= 3 ? parts[2]! : parts[1] ?? parts[0] ?? "";
  }
  return value
    .replace(/\.[0-9]+$/, "")
    .replace(/^.*\//, "")
    // herdr panes name sessions herdr-NN-<house>; tmux uses NN-<house>
    .replace(/^herdr-\d+-/i, "")
    .replace(/^\d+-/, "")
    .replace(/-oracle$/i, "")
    .toLowerCase();
}

function cleanItem(item: string): string {
  return item.trim().replace(/^['"]|['"]$/g, "").trim();
}

/** Parse the top-level `members:` key — flow list `[a, b]` or block list `- a`. */
export function parsePrivateMembers(text: string): PrivateMembers {
  const lines = text.split(/\r?\n/);
  const idx = lines.findIndex((l) => /^members\s*:/.test(l));
  if (idx < 0) return { ok: false, reason: "no top-level 'members:' key" };
  const rest = lines[idx]!.replace(/^members\s*:/, "").replace(/\s+#.*$/, "").trim();
  let items: string[];
  if (rest.startsWith("[")) {
    if (!rest.endsWith("]")) return { ok: false, reason: "members: flow list not closed on one line" };
    items = rest.slice(1, -1).split(",").map(cleanItem).filter(Boolean);
  } else if (rest === "") {
    items = [];
    for (const line of lines.slice(idx + 1)) {
      if (/^\s*(#.*)?$/.test(line)) continue;
      const m = line.match(/^\s+-\s*(.+?)\s*(#.*)?$/);
      if (!m) break;
      items.push(cleanItem(m[1]!));
    }
  } else {
    return { ok: false, reason: `members: unexpected value '${rest}'` };
  }
  const keys = items.map(privateNameKey).filter(Boolean);
  if (keys.length === 0) return { ok: false, reason: "members: list is empty" };
  return { ok: true, members: new Set(keys) };
}

/** One cache file per yaml path, so a fixture yaml can never overwrite another path's copy. */
export function defaultMembersCachePath(yamlPath: string, env: NodeJS.ProcessEnv = process.env): string {
  const id = createHash("sha256").update(resolve(yamlPath)).digest("hex").slice(0, 16);
  return join(defaultPrivateInboxRoot(env), `.members-cache-${id}.json`);
}

interface MembersCacheFile { yamlPath: string; members: string[]; savedAt: string }

function writeMembersCache(cachePath: string, yamlPath: string, members: Set<string>): void {
  try {
    const dir = dirname(cachePath);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
    const tmp = `${cachePath}.${process.pid}.tmp`;
    const data: MembersCacheFile = { yamlPath: resolve(yamlPath), members: [...members].sort(), savedAt: new Date().toISOString() };
    writeFileSync(tmp, JSON.stringify(data) + "\n", { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, cachePath);
  } catch { /* cache is best effort; the live yaml already answered */ }
}

/** Only a cache saved from this same yaml path counts. */
function readMembersCache(cachePath: string, yamlPath: string): Set<string> | null {
  try {
    const data = JSON.parse(readFileSync(cachePath, "utf-8")) as Partial<MembersCacheFile>;
    if (data.yamlPath !== resolve(yamlPath) || !Array.isArray(data.members)) return null;
    const keys = data.members.filter((m): m is string => typeof m === "string").map(privateNameKey).filter(Boolean);
    return keys.length ? new Set(keys) : null;
  } catch {
    return null;
  }
}

/**
 * Members from the yaml; every good parse refreshes a last-known-good cache (600).
 * Yaml missing/unparseable → cache (with a warning); no cache either → not ok (fail closed).
 */
export function readPrivateMembers(
  path: string | null = privateTeamYamlPath(),
  read: (p: string) => string = (p) => readFileSync(p, "utf-8"),
  cachePath?: string,
  warn: (msg: string) => void = (m) => console.warn(m),
): PrivateMembers {
  if (!path) return { ok: true, members: new Set(), off: true };
  cachePath ??= defaultMembersCachePath(path);
  let failure: string;
  try {
    const parsed = parsePrivateMembers(read(path));
    if (parsed.ok) {
      writeMembersCache(cachePath, path, parsed.members);
      return parsed;
    }
    failure = `${path}: ${parsed.reason}`;
  } catch (error) {
    failure = `cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`;
  }
  const cached = readMembersCache(cachePath, path);
  if (cached) {
    warn(`warn: team private list unreadable (${failure}) — using last-known-good copy ${cachePath}`);
    return { ok: true, members: cached };
  }
  return { ok: false, reason: `${failure}; no last-known-good copy at ${cachePath}` };
}

export interface PrivateRouteDecision {
  private: boolean;
  receiver: string;
  /** Set when the yaml could not be read and the fail-safe route was taken. */
  failSafe?: string;
}

/**
 * Private route when ANY of the sender names is a member (the signed name and the
 * local auto identity are both checked, so `--from` cannot talk a private house out
 * of the rule) and the receiver is not.
 */
export function decidePrivateRoute(
  senderNames: Array<string | undefined | null>,
  receiver: string,
  members: PrivateMembers,
): PrivateRouteDecision {
  const receiverKey = privateNameKey(receiver);
  if (!members.ok) return { private: true, receiver: receiverKey || "unknown", failSafe: members.reason };
  const senderIsPrivate = senderNames.some((n) => {
    const key = privateNameKey(n);
    return key !== "" && members.members.has(key);
  });
  return { private: senderIsPrivate && !members.members.has(receiverKey), receiver: receiverKey };
}

function safeSegment(value: string): string {
  return value.trim().replace(/[^a-zA-Z0-9_.-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 64) || "unknown";
}

export interface PrivateLetterInput {
  receiver: string;
  from: string;
  message: string;
}

/** Same frontmatter as receiver-inbox.ts; filename = date_time_sender_to-receiver_<random id>, never body text. */
export function persistPrivateLetter(
  input: PrivateLetterInput,
  deps: { root?: string; now?: () => Date; randomId?: () => string } = {},
): ReceiverInboxResult {
  const oracle = safeSegment(privateNameKey(input.receiver) || "unknown");
  const root = deps.root ?? defaultPrivateInboxRoot();
  const inboxDir = join(root, oracle);
  const timestamp = (deps.now?.() ?? new Date()).toISOString();
  // No text from the body: this name is shown in the pane, log and feed.
  const id = (deps.randomId ?? (() => randomBytes(4).toString("hex")))();
  const base = `${timestamp.slice(0, 10)}_${timestamp.slice(11, 16).replace(":", "-")}_${safeSegment(input.from)}_to-${oracle}_${safeSegment(id)}.md`;
  const body = ["---", `from: ${input.from}`, `to: ${oracle}`, `timestamp: ${timestamp}`, "read: false", "private: true", "---", "", input.message, ""].join("\n");
  try {
    mkdirSync(root, { recursive: true, mode: 0o700 });
    chmodSync(root, 0o700);
    mkdirSync(inboxDir, { recursive: true, mode: 0o700 });
    chmodSync(inboxDir, 0o700);
    for (let attempt = 1; attempt <= 1000; attempt += 1) {
      const filename = attempt === 1 ? base : base.replace(/\.md$/, `-${attempt}.md`);
      const path = join(inboxDir, filename);
      try {
        writeFileSync(path, body, { flag: "wx", mode: 0o600 });
        chmodSync(path, 0o600);
        return { ok: true, oracle, inboxDir, path, filename, private: true };
      } catch (error) {
        if ((error as { code?: string })?.code === "EEXIST") continue;
        throw error;
      }
    }
    return { ok: false, oracle, reason: `private inbox filename collision limit reached for ${base}` };
  } catch (error) {
    return { ok: false, oracle, reason: error instanceof Error ? error.message : String(error) };
  }
}

/** The only text typed into the receiver's pane for a private letter. One line, no body. */
export function formatPrivatePointer(from: string, path: string): string {
  return `[${from}] private letter → ${path} (body not shown here; read that file)`;
}
