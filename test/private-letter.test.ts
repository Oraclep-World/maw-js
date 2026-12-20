import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, statSync, writeFileSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import {
  decidePrivateRoute, formatPrivatePointer, parsePrivateMembers, persistPrivateLetter, privateNameKey, readPrivateMembers,
} from "../src/commands/shared/private-letter";

describe("parsePrivateMembers", () => {
  test("flow list (the real file shape)", () => {
    const r = parsePrivateMembers("name: private\nlead: sommai  # x\nmembers: [sommai, mobi, newhouse, prklada, homemate]\nroles:\n  sommai: head\n");
    expect(r.ok && [...r.members].sort()).toEqual(["homemate", "mobi", "newhouse", "prklada", "sommai"]);
  });
  test("block list + quotes + comment", () => {
    const r = parsePrivateMembers("members:   # who\n  - 'sommai'\n  - mobi-oracle\n\nroles: x\n");
    expect(r.ok && [...r.members].sort()).toEqual(["mobi", "sommai"]);
  });
  test("indented members (under roles) is not the top-level key", () => {
    expect(parsePrivateMembers("roles:\n  members: [a]\n").ok).toBe(false);
  });
  test("garbage / empty / unclosed", () => {
    expect(parsePrivateMembers("\u0000\u0001 nonsense").ok).toBe(false);
    expect(parsePrivateMembers("members: []\n").ok).toBe(false);
    expect(parsePrivateMembers("members: [a, b\n").ok).toBe(false);
    expect(parsePrivateMembers("members: sommai\n").ok).toBe(false);
  });
});

describe("readPrivateMembers", () => {
  test("missing file → not ok with reason", () => {
    const r = readPrivateMembers("/nonexistent/private.yaml", undefined, "/nonexistent/cache.json");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain("cannot read");
  });
  test("default path honours MAW_PRIVATE_TEAM_YAML (no host file used)", () => {
    const dir = mkdtempSync(join(tmpdir(), "privyaml-"));
    const prev = process.env.MAW_PRIVATE_TEAM_YAML;
    try {
      writeFileSync(join(dir, "p.yaml"), "members: [homemate]\n");
      process.env.MAW_PRIVATE_TEAM_YAML = join(dir, "p.yaml");
      const r = readPrivateMembers();
      expect(r.ok && r.members.has("homemate")).toBe(true);
    } finally {
      if (prev === undefined) delete process.env.MAW_PRIVATE_TEAM_YAML; else process.env.MAW_PRIVATE_TEAM_YAML = prev;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("decidePrivateRoute", () => {
  const m = parsePrivateMembers("members: [sommai, homemate]\n");
  test("private → outside", () => expect(decidePrivateRoute(["main:homemate"], "main:kestrel", m).private).toBe(true));
  test("private → private unchanged", () => expect(decidePrivateRoute(["homemate"], "08-sommai-oracle", m).private).toBe(false));
  test("outside sender unchanged", () => expect(decidePrivateRoute(["tinky"], "kestrel", m).private).toBe(false));
  test("any sender name counts", () => expect(decidePrivateRoute(["tinky", "homemate"], "kestrel", m).private).toBe(true));
  test("unreadable list → fail safe", () => {
    const d = decidePrivateRoute(["tinky"], "kestrel", { ok: false, reason: "x" });
    expect(d.private).toBe(true);
    expect(d.failSafe).toBe("x");
  });
  test("name key", () => expect(privateNameKey("main:08-Homemate-oracle.0")).toBe("homemate"));
});

describe("persistPrivateLetter", () => {
  test("700 dir, 600 file, same frontmatter, collision suffix", () => {
    const root = mkdtempSync(join(tmpdir(), "priv-"));
    try {
      const now = () => new Date("2026-12-20T13:37:00Z");
      const a = persistPrivateLetter({ receiver: "kestrel", from: "main:homemate", message: "hi there" }, { root, now, randomId: () => "abc123" });
      const b = persistPrivateLetter({ receiver: "kestrel", from: "main:homemate", message: "hi there" }, { root, now, randomId: () => "abc123" });
      expect(a.ok && b.ok).toBe(true);
      if (!a.ok || !b.ok) return;
      expect(a.filename).toBe("2026-12-20_13-37_main-homemate_to-kestrel_abc123.md");
      expect(b.filename).toBe("2026-12-20_13-37_main-homemate_to-kestrel_abc123-2.md");
      expect(statSync(a.path).mode & 0o777).toBe(0o600);
      expect(statSync(a.inboxDir).mode & 0o777).toBe(0o700);
      expect(statSync(root).mode & 0o777).toBe(0o700);
      expect(a.private).toBe(true);
      expect(readFileSync(a.path, "utf-8")).toBe("---\nfrom: main:homemate\nto: kestrel\ntimestamp: 2026-12-20T13:37:00.000Z\nread: false\nprivate: true\n---\n\nhi there\n");
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
  test("pointer is one line, no body", () => {
    const p = formatPrivatePointer("main:homemate", "/x/y.md");
    expect(p.includes("\n")).toBe(false);
    expect(p).toBe("[main:homemate] private letter → /x/y.md (body not shown here; read that file)");
  });
});

import { formatInboxNotification } from "../src/commands/shared/live-inbox-notify";
test("status-line notice for a private letter names the private path", () => {
  expect(formatInboxNotification({ ok: true, oracle: "k", inboxDir: "/p/k", path: "/p/k/a.md", filename: "a.md", private: true }, "main:homemate", 3))
    .toBe("📬 private letter from main:homemate — /p/k/a.md");
});

test("privateNameKey strips herdr-NN- and NN- after an optional node prefix", () => {
  for (const n of ["herdr-40-sommai", "40-sommai", "main:herdr-40-sommai", "main:40-sommai-oracle", "HERDR-40-Sommai"]) expect(privateNameKey(n)).toBe("sommai");
  expect(privateNameKey("herdr-43-aegis")).toBe("aegis");
});

test("ACL pending records are 600 in a 700 dir", async () => {
  const home = mkdtempSync(join(tmpdir(), "mawhome-"));
  const prev = process.env.MAW_HOME;
  process.env.MAW_HOME = home;
  try {
    const { savePending, pendingDir } = await import("../src/commands/shared/queue-store");
    const r = savePending({ sender: "homemate", target: "kestrel", message: "x" });
    expect(statSync(pendingDir()).mode & 0o777).toBe(0o700);
    expect(statSync(join(pendingDir(), `${r.id}.json`)).mode & 0o777).toBe(0o600);
  } finally {
    if (prev === undefined) delete process.env.MAW_HOME; else process.env.MAW_HOME = prev;
    rmSync(home, { recursive: true, force: true });
  }
});

describe("last-known-good members cache (ferris FIX)", () => {
  test("good parse writes cache 600; yaml missing → cache used with warning; both missing → not ok", () => {
    const dir = mkdtempSync(join(tmpdir(), "privcache-"));
    try {
      const yaml = join(dir, "p.yaml");
      const cache = join(dir, "root", ".members-cache.json");
      writeFileSync(yaml, "members: [sommai, homemate]\n");
      expect(readPrivateMembers(yaml, undefined, cache).ok).toBe(true);
      expect(statSync(cache).mode & 0o777).toBe(0o600);
      expect(statSync(join(dir, "root")).mode & 0o777).toBe(0o700);
      const warns: string[] = [];
      rmSync(yaml);
      const r = readPrivateMembers(yaml, undefined, cache, (m) => warns.push(m));
      expect(r.ok && [...r.members].sort()).toEqual(["homemate", "sommai"]);
      expect(warns.join("")).toContain("last-known-good");
      writeFileSync(yaml, "garbage: yes\n");
      expect(readPrivateMembers(yaml, undefined, cache, () => {}).ok).toBe(true);
      rmSync(cache);
      const none = readPrivateMembers(yaml, undefined, cache, () => {});
      expect(none.ok).toBe(false);
      expect(decidePrivateRoute(["tinky"], "kestrel", none).private).toBe(true);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("cache is tied to its yaml path (ora101 poisoned-cache FIX)", () => {
  test("cache from path A is not used for path B", () => {
    const dir = mkdtempSync(join(tmpdir(), "privAB-"));
    try {
      const a = join(dir, "a.yaml"); const b = join(dir, "b.yaml"); const cache = join(dir, "c.json");
      writeFileSync(a, "members: [homemate]\n");
      expect(readPrivateMembers(a, undefined, cache).ok).toBe(true);
      expect(JSON.parse(readFileSync(cache, "utf-8")).yamlPath).toBe(a);
      expect(readPrivateMembers(b, undefined, cache, () => {}).ok).toBe(false);
      rmSync(a);
      expect(readPrivateMembers(a, undefined, cache, () => {}).ok).toBe(true);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test("override yaml + default cache path → real cache not written", () => {
    const { existsSync } = require("fs");
    const { defaultMembersCachePath } = require("../src/commands/shared/private-letter");
    const real = defaultMembersCachePath({});
    const before = existsSync(real) ? readFileSync(real, "utf-8") + statSync(real).mtimeMs : "absent";
    const dir = mkdtempSync(join(tmpdir(), "privover-"));
    try {
      writeFileSync(join(dir, "x.yaml"), "members: [homemate]\n");
      expect(readPrivateMembers(join(dir, "x.yaml"), undefined, real).ok).toBe(true);
      const after = existsSync(real) ? readFileSync(real, "utf-8") + statSync(real).mtimeMs : "absent";
      expect(after).toBe(before);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test("preload isolates the suite from the real home", () => {
    expect(process.env.MAW_PRIVATE_INBOX_ROOT?.startsWith(require("os").tmpdir())).toBe(true);
    expect(process.env.MAW_PRIVATE_TEAM_YAML?.startsWith(require("os").tmpdir())).toBe(true);
  });
});
