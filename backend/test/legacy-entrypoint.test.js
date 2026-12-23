"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const backendRoot = path.resolve(__dirname, "..");

test("npm start uses the PostgreSQL server entrypoint", () => {
  const packageJson = JSON.parse(fs.readFileSync(path.join(backendRoot, "package.json"), "utf8"));
  assert.equal(packageJson.main, "server-postgres.js");
  assert.equal(packageJson.scripts.start, "node server-postgres.js");
});

test("the legacy SQLite entrypoint exits without opening a server", () => {
  const result = spawnSync(process.execPath, [path.join(backendRoot, "index.js")], {
    cwd: backendRoot,
    encoding: "utf8",
    timeout: 5000
  });

  assert.equal(result.error, undefined);
  assert.equal(result.signal, null);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /servidor SQLite heredado está deshabilitado/i);
});
