/**
 * whole-suite isolation: no test may write under the real
 * ~/.oracle/private-inbox or read the host's teams/private.yaml. Loaded by
 * bunfig.toml [test] preload before every test file.
 */
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

const dir = mkdtempSync(join(tmpdir(), "maw-test-private-"));
const yaml = join(dir, "private.yaml");
writeFileSync(yaml, "name: private\nmembers: [alpha, beta, gamma, delta, epsilon]\n");
process.env.MAW_PRIVATE_TEAM_YAML = yaml;
process.env.MAW_PRIVATE_INBOX_ROOT = join(dir, "private-inbox");
process.env.MAW_TEST_PRIVATE_DIR = dir;
// resting houses: an empty list, so no test reads the host's config `rest.file`.
const resting = join(dir, "resting.txt");
writeFileSync(resting, "");
process.env.MAW_RESTING_FILE = resting;
