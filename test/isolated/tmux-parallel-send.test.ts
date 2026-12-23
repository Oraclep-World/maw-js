/**
 * Two sends at the same moment must not swap their text.
 *
 * sendText put long/multiline text into tmux's one unnamed buffer (load-buffer, then paste-buffer): a second sender
 * could load in between, and both panes got the second text. Real tmux on a private socket; panes run `cat`.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Tmux } from "../../src/core/transport/tmux-class";

const hasTmux = spawnSync("tmux", ["-V"]).status === 0;
const dir = mkdtempSync(join(tmpdir(), "maw-buf-"));
const socket = join(dir, "s");
const tm = (...a: string[]) => spawnSync("tmux", ["-S", socket, ...a], { encoding: "utf8" });
const PANES = 6;

/** The real load + paste; only the submit loop (Enter + screen reading) is left out. */
class PasteOnly extends Tmux {
  constructor() { super(undefined, socket); }
  async sendKeys(): Promise<void> {}
  async capture(): Promise<string> { return ""; }
}

describe.skipIf(!hasTmux)("parallel sendText", () => {
  beforeAll(() => {
    for (let i = 0; i < PANES; i++) tm("new-session", "-d", "-s", `p${i}`, "-x", "120", "-y", "40", "cat");
  });
  afterAll(() => {
    tm("kill-server");
    rmSync(dir, { recursive: true, force: true });
  });

  test("every pane gets its own text, only its own", async () => {
    for (let round = 0; round < 4; round++) {
      await Promise.all(Array.from({ length: PANES }, (_, i) =>
        new PasteOnly().sendText(`p${i}`, `r${round} for-pane-${i}\nsecond line`)));
    }
    for (let i = 0; i < PANES; i++) {
      const seen = new Set(tm("capture-pane", "-p", "-S", "-", "-t", `p${i}`).stdout.match(/for-pane-\d/g) ?? []);
      expect([...seen]).toEqual([`for-pane-${i}`]);
    }
  }, 30_000);

  test("the text does not stay behind in tmux's buffers", async () => {
    expect(tm("list-buffers").stdout).toBe("");
    await expect(new PasteOnly().pasteBuffer("no-such-pane", "x")).rejects.toThrow();
    const t = new PasteOnly();
    await t.loadBuffer("left over?", "maw-gone");
    await expect(t.pasteBuffer("no-such-pane", "maw-gone")).rejects.toThrow();
    expect(tm("list-buffers").stdout).toBe("");
  });
});
