import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  chooseUpdateAction,
  getProjectStatusEntries,
  isLegacyMutablePath,
  isProjectUpdatePath,
  parseGitDivergence,
  parseGitStatusEntries
} from "../scripts/start-with-update.js";

test("git divergence output is parsed as ahead and behind counts", () => {
  assert.deepEqual(parseGitDivergence("2\t5"), { ahead: 2, behind: 5 });
});

test("startup updater only fast-forwards a clean branch that is behind", () => {
  assert.equal(chooseUpdateAction({ clean: true, ahead: 0, behind: 2 }), "fast-forward");
  assert.equal(chooseUpdateAction({ clean: true, ahead: 0, behind: 0 }), "current");
  assert.equal(chooseUpdateAction({ clean: false, ahead: 0, behind: 2 }), "skip-dirty");
  assert.equal(chooseUpdateAction({ clean: true, ahead: 1, behind: 0 }), "skip-ahead");
  assert.equal(chooseUpdateAction({ clean: true, ahead: 1, behind: 1 }), "skip-diverged");
});

test("legacy user-owned defaults are recognized separately from code changes", () => {
  assert.equal(isLegacyMutablePath("defaults/app-defaults.json"), true);
  assert.equal(isLegacyMutablePath("defaults/novelai-defaults.json"), true);
  assert.equal(isLegacyMutablePath("prompts/modular/multi.json"), true);
  assert.equal(isLegacyMutablePath("src/index.js"), false);
});

test("git porcelain entries preserve index and worktree status", () => {
  assert.deepEqual(
    parseGitStatusEntries(" M defaults/app-defaults.json\nM  src/index.js\n"),
    [
      { indexStatus: " ", worktreeStatus: "M", path: "defaults/app-defaults.json" },
      { indexStatus: "M", worktreeStatus: " ", path: "src/index.js" }
    ]
  );
});

test("startup update scope ignores server manager runtime files", () => {
  assert.equal(isProjectUpdatePath(".server-manager/logs/deepseek-bot.log"), false);
  assert.equal(isProjectUpdatePath(".server-manager/runtime.json"), false);
  assert.equal(isProjectUpdatePath("src/index.js"), true);
  assert.equal(isProjectUpdatePath("docs/DETAILS.md"), true);
  assert.equal(isProjectUpdatePath("new-project-file.js"), true);

  assert.deepEqual(
    getProjectStatusEntries(
      " M .server-manager/logs/deepseek-bot.log\n" +
      "?? .server-manager/runtime.json\n" +
      " M src/index.js\n" +
      "?? new-project-file.js\n"
    ),
    [
      { indexStatus: " ", worktreeStatus: "M", path: "src/index.js" },
      { indexStatus: "?", worktreeStatus: "?", path: "new-project-file.js" }
    ]
  );
});

test("startup preserves edited author defaults in a working tree or an existing installation", t => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "tavern-startup-presets-"));
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true }));
  for (const scenario of ["source-edit", "existing-install", "legacy-first-start"]) {
    const directory = path.join(temporary, scenario);
    const write = (file, value) => fs.writeFileSync(path.join(directory, file), value);
    const read = file => JSON.parse(fs.readFileSync(path.join(directory, file), "utf8"));
    const git = (...args) => execFileSync("git", args, { cwd: directory, stdio: "pipe" });
    for (const folder of ["scripts", "src", "defaults", "data"]) {
      fs.mkdirSync(path.join(directory, folder), { recursive: true });
    }
    for (const file of ["scripts/start-with-update.js", "src/environment-backup.js"]) {
      fs.copyFileSync(path.join(root, file), path.join(directory, file));
    }
    fs.symlinkSync(path.join(root, "node_modules"), path.join(directory, "node_modules"), "dir");
    write(".gitignore", "node_modules/\ndata/\n");
    write("package.json", '{"type":"module"}');
    const authorDefaults = "defaults/app-defaults.json";
    const localDefaults = "data/app-defaults.json";
    write(authorDefaults, '{"marker":"bundled"}');
    git("init", "-q");
    git("add", ".");
    git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "test fixture");
    write(authorDefaults, '{"marker":"edited"}');
    if (scenario === "source-edit") write("src/untracked-change.js", "export {};");
    if (scenario === "existing-install") write(localDefaults, '{"marker":"mine"}');
    execFileSync(process.execPath, ["--input-type=module", "-e",
      'import { updateFromTrackedGitBranch } from "./scripts/start-with-update.js"; updateFromTrackedGitBranch();'
    ], { cwd: directory, env: { ...process.env, TIME_TAVERN_AUTO_UPDATE: "1" }, stdio: "pipe" });
    assert.equal(read(authorDefaults).marker, scenario === "legacy-first-start" ? "bundled" : "edited", scenario);
    assert.equal(read(localDefaults).marker, scenario === "existing-install" ? "mine" : "edited", scenario);
  }
});

test("platform launchers install newly required runtime dependencies", () => {
  const macLauncher = fs.readFileSync(new URL("../start-mac.command", import.meta.url), "utf8");
  const windowsLauncher = fs.readFileSync(new URL("../start-win.bat", import.meta.url), "utf8");

  assert.match(macLauncher, /node_modules\/opencc-js/u);
  assert.match(windowsLauncher, /node_modules\\opencc-js/u);
});
