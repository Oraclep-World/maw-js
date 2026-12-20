import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, statSync, writeFileSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import {
  decidePrivateRoute, formatPrivatePointer, parsePrivateMembers, persistPrivateLetter, privateNameKey, readPrivateMembers,
} from "../src/commands/shared/private-letter";

describe("parsePrivateMembers", () => {
  test("flow list (the real file shape)", () => {
    const r = parsePrivateMembers("name: private\nlead: alpha  # x\nmembers: [alpha, beta, gamma, delta, epsilon]\nroles:\n  alpha: head\n");
    expect(r.ok && [...r.members].sort()).toEqual(["alpha", "beta", "delta", "epsilon", "gamma"]);
  });
  test("block list + quotes + comment", () => {
    const r = parsePrivateMembers("members:   # who\n  - 'alpha'\n  - beta-oracle\n\nroles: x\n");
    expect(r.ok && [...r.members].sort()).toEqual(["alpha", "beta"]);
  });
  test("indented members (under roles) is not the top-level key", () => {
    expect(parsePrivateMembers("roles:\n  members: [a]\n").ok).toBe(false);
  });
  test("garbage / empty / unclosed", () => {
    expect(parsePrivateMembers("\u0000\u0001 nonsense").ok).toBe(false);
    expect(parsePrivateMembers("members: []\n").ok).toBe(false);
    expect(parsePrivateMembers("members: [a, b\n").ok).toBe(false);
    expect(parsePrivateMembers("members: alpha\n").ok).toBe(false);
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
      writeFileSync(join(dir, "p.yaml"), "members: [epsilon]\n");
      process.env.MAW_PRIVATE_TEAM_YAML = join(dir, "p.yaml");
      const r = readPrivateMembers(require("../src/commands/shared/private-letter").privateTeamYamlPath(), undefined, join(dir, "c.json"));
      expect(r.ok && r.members.has("epsilon")).toBe(true);
    } finally {
      if (prev === undefined) delete process.env.MAW_PRIVATE_TEAM_YAML; else process.env.MAW_PRIVATE_TEAM_YAML = prev;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("decidePrivateRoute", () => {
  const m = parsePrivateMembers("members: [alpha, epsilon]\n");
  test("private → outside", () => expect(decidePrivateRoute(["main:epsilon"], "main:outsider", m).private).toBe(true));
  test("private → private unchanged", () => expect(decidePrivateRoute(["epsilon"], "08-alpha-oracle", m).private).toBe(false));
  test("outside sender unchanged", () => expect(decidePrivateRoute(["other"], "outsider", m).private).toBe(false));
  test("any sender name counts", () => expect(decidePrivateRoute(["other", "epsilon"], "outsider", m).private).toBe(true));
  test("unreadable list → fail safe", () => {
    const d = decidePrivateRoute(["other"], "outsider", { ok: false, reason: "x" });
    expect(d.private).toBe(true);
    expect(d.failSafe).toBe("x");
  });
  test("name key", () => expect(privateNameKey("main:08-epsilon-oracle.0")).toBe("epsilon"));
});

describe("persistPrivateLetter", () => {
  test("700 dir, 600 file, same frontmatter, collision suffix", () => {
    const root = mkdtempSync(join(tmpdir(), "priv-"));
    try {
      const now = () => new Date("2026-12-20T13:37:00Z");
      const a = persistPrivateLetter({ receiver: "outsider", from: "main:epsilon", message: "hi there" }, { root, now, randomId: () => "abc123" });
      const b = persistPrivateLetter({ receiver: "outsider", from: "main:epsilon", message: "hi there" }, { root, now, randomId: () => "abc123" });
      expect(a.ok && b.ok).toBe(true);
      if (!a.ok || !b.ok) return;
      expect(a.filename).toBe("2026-12-20_13-37_main-epsilon_to-outsider_abc123.md");
      expect(b.filename).toBe("2026-12-20_13-37_main-epsilon_to-outsider_abc123-2.md");
      expect(statSync(a.path).mode & 0o777).toBe(0o600);
      expect(statSync(a.inboxDir).mode & 0o777).toBe(0o700);
      expect(statSync(root).mode & 0o777).toBe(0o700);
      expect(a.private).toBe(true);
      expect(readFileSync(a.path, "utf-8")).toBe("---\nfrom: main:epsilon\nto: outsider\ntimestamp: 2026-12-20T13:37:00.000Z\nread: false\nprivate: true\n---\n\nhi there\n");
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
  test("pointer is one line, no body", () => {
    const p = formatPrivatePointer("main:epsilon", "/x/y.md");
    expect(p.includes("\n")).toBe(false);
    expect(p).toBe("[main:epsilon] private letter → /x/y.md (body not shown here; read that file)");
  });
});

import { formatInboxNotification } from "../src/commands/shared/live-inbox-notify";
test("status-line notice for a private letter names the private path", () => {
  expect(formatInboxNotification({ ok: true, oracle: "k", inboxDir: "/p/k", path: "/p/k/a.md", filename: "a.md", private: true }, "main:epsilon", 3))
    .toBe("📬 private letter from main:epsilon — /p/k/a.md");
});

test("privateNameKey strips herdr-NN- and NN- after an optional node prefix", () => {
  for (const n of ["herdr-40-alpha", "40-alpha", "main:herdr-40-alpha", "main:40-alpha-oracle", "HERDR-40-alpha"]) expect(privateNameKey(n)).toBe("alpha");
  expect(privateNameKey("herdr-43-stranger")).toBe("stranger");
});

test("ACL pending records are 600 in a 700 dir", async () => {
  const home = mkdtempSync(join(tmpdir(), "mawhome-"));
  const prev = process.env.MAW_HOME;
  process.env.MAW_HOME = home;
  try {
    const { savePending, pendingDir } = await import("../src/commands/shared/queue-store");
    const r = savePending({ sender: "epsilon", target: "outsider", message: "x" });
    expect(statSync(pendingDir()).mode & 0o777).toBe(0o700);
    expect(statSync(join(pendingDir(), `${r.id}.json`)).mode & 0o777).toBe(0o600);
  } finally {
    if (prev === undefined) delete process.env.MAW_HOME; else process.env.MAW_HOME = prev;
    rmSync(home, { recursive: true, force: true });
  }
});

describe("last-known-good members cache", () => {
  test("good parse writes cache 600; yaml missing → cache used with warning; both missing → not ok", () => {
    const dir = mkdtempSync(join(tmpdir(), "privcache-"));
    try {
      const yaml = join(dir, "p.yaml");
      const cache = join(dir, "root", ".members-cache.json");
      writeFileSync(yaml, "members: [alpha, epsilon]\n");
      expect(readPrivateMembers(yaml, undefined, cache).ok).toBe(true);
      expect(statSync(cache).mode & 0o777).toBe(0o600);
      expect(statSync(join(dir, "root")).mode & 0o777).toBe(0o700);
      const warns: string[] = [];
      rmSync(yaml);
      const r = readPrivateMembers(yaml, undefined, cache, (m) => warns.push(m));
      expect(r.ok && [...r.members].sort()).toEqual(["alpha", "epsilon"]);
      expect(warns.join("")).toContain("last-known-good");
      writeFileSync(yaml, "garbage: yes\n");
      expect(readPrivateMembers(yaml, undefined, cache, () => {}).ok).toBe(true);
      rmSync(cache);
      const none = readPrivateMembers(yaml, undefined, cache, () => {});
      expect(none.ok).toBe(false);
      expect(decidePrivateRoute(["other"], "outsider", none).private).toBe(true);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("cache is tied to its yaml path", () => {
  test("cache from path A is not used for path B", () => {
    const dir = mkdtempSync(join(tmpdir(), "privAB-"));
    try {
      const a = join(dir, "a.yaml"); const b = join(dir, "b.yaml"); const cache = join(dir, "c.json");
      writeFileSync(a, "members: [epsilon]\n");
      expect(readPrivateMembers(a, undefined, cache).ok).toBe(true);
      expect(JSON.parse(readFileSync(cache, "utf-8")).yamlPath).toBe(a);
      expect(readPrivateMembers(b, undefined, cache, () => {}).ok).toBe(false);
      rmSync(a);
      expect(readPrivateMembers(a, undefined, cache, () => {}).ok).toBe(true);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test("cache file is per yaml path; a fixture yaml never overwrites another path's copy", () => {
    const { defaultMembersCachePath } = require("../src/commands/shared/private-letter");
    const dir = mkdtempSync(join(tmpdir(), "privper-"));
    try {
      const env = { MAW_PRIVATE_INBOX_ROOT: join(dir, "root") } as NodeJS.ProcessEnv;
      const a = join(dir, "a.yaml"); const b = join(dir, "b.yaml");
      expect(defaultMembersCachePath(a, env)).not.toBe(defaultMembersCachePath(b, env));
      writeFileSync(a, "members: [alpha, beta]\n"); writeFileSync(b, "members: [alpha]\n");
      readPrivateMembers(a, undefined, defaultMembersCachePath(a, env));
      readPrivateMembers(b, undefined, defaultMembersCachePath(b, env));
      rmSync(a);
      const r = readPrivateMembers(a, undefined, defaultMembersCachePath(a, env), () => {});
      expect(r.ok && [...r.members].sort()).toEqual(["alpha", "beta"]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test("not configured (no env, no config) → feature off, silent, no files", () => {
    const { privateTeamYamlPath } = require("../src/commands/shared/private-letter");
    expect(privateTeamYamlPath({}, {})).toBeNull();
    const warns: string[] = [];
    const r = readPrivateMembers(null, undefined, undefined, (m) => warns.push(m));
    expect(r.ok && r.members.size).toBe(0);
    expect(warns.length).toBe(0);
    expect(decidePrivateRoute(["alpha"], "outsider", r).private).toBe(false);
  });
  test("path: env wins over config; config used when env empty; ~ expands", () => {
    const { privateTeamYamlPath } = require("../src/commands/shared/private-letter");
    expect(privateTeamYamlPath({ MAW_PRIVATE_TEAM_YAML: "/e.yaml" }, { privateTeam: { yaml: "/c.yaml" } })).toBe("/e.yaml");
    expect(privateTeamYamlPath({}, { privateTeam: { yaml: "/c.yaml" } })).toBe("/c.yaml");
    expect(privateTeamYamlPath({}, { privateTeam: { yaml: "~/t.yaml" } })).toBe(join(require("os").homedir(), "t.yaml"));
  });
  test("config validation keeps privateTeam.yaml", () => {
    const { validateConfig } = require("../src/config/validate-ext");
    const v = validateConfig({ privateTeam: { yaml: " /c.yaml " } });
    expect(v.privateTeam).toEqual({ yaml: "/c.yaml" });
  });
  test("preload isolates the suite from the real home", () => {
    expect(process.env.MAW_PRIVATE_INBOX_ROOT?.startsWith(require("os").tmpdir())).toBe(true);
    expect(process.env.MAW_PRIVATE_TEAM_YAML?.startsWith(require("os").tmpdir())).toBe(true);
  });
});
