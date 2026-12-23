"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const config = JSON.parse(fs.readFileSync(path.join(root, "wrangler.jsonc"), "utf8"));
const assetsIgnore = fs.readFileSync(path.join(root, ".assetsignore"), "utf8");
const gitIgnore = fs.readFileSync(path.join(root, ".gitignore"), "utf8");
const worker = fs.readFileSync(path.join(root, "worker.mjs"), "utf8");
const serverSource = fs.readFileSync(path.join(root, "backend/server-postgres.js"), "utf8");

test("Cloudflare staging binds only the verified Hyperdrive and routes assets through the Worker", () => {
  assert.equal(config.name, "puerta-costa-staging");
  assert.equal(config.account_id, "bac4a1a0d5ebf74b9134fa6c659bade7");
  assert.equal(config.main, "./worker.mjs");
  assert.equal(config.workers_dev, true);
  assert.equal(config.preview_urls, false);
  assert.equal(config.vars.PC_WORKERS_RUNTIME, "1");
  assert.equal(config.assets.binding, "ASSETS");
  assert.equal(config.assets.run_worker_first, true);
  assert.equal(config.hyperdrive.length, 1);
  assert.equal(config.hyperdrive[0].binding, "HYPERDRIVE");
  assert.equal(config.hyperdrive[0].id, "cb13cde7552246aa9bd4f0e33c7610fc");
});

test("static bundle is allowlisted and excludes backend and private project files", () => {
  for (const file of [
    "index.html", "admin.html", "bootstrap.html", "chofer.html",
    "opinar.html", "pagar.html", "privacidad.html", "recorrido.html",
    "admin.js", "app.js", "estilo.css", "favicon.png"
  ]) {
    assert.match(assetsIgnore, new RegExp("^!" + file.replace(".", "\\.") + "$", "m"));
  }
  assert.match(assetsIgnore, /^\*$/m);
  assert.doesNotMatch(assetsIgnore, /^!backend/m);
  assert.doesNotMatch(assetsIgnore, /^!.*(?:\.env|\.sql|\.md|package\.json)/m);
});

test("local Wrangler secrets and generated state are excluded from Git", () => {
  assert.match(gitIgnore, /^\.dev\.vars$/m);
  assert.match(gitIgnore, /^\.dev\.vars\.\*$/m);
  assert.match(gitIgnore, /^\.wrangler\/$/m);
});

test("Worker binds request-scoped PostgreSQL and protected static assets", () => {
  assert.match(worker, /const connectionString = env\.HYPERDRIVE\.connectionString/);
  assert.match(worker, /withRequestClient\(connectionString/);
  assert.match(worker, /handleAsNodeRequest\(PORT, request\)/);
  assert.match(worker, /setStaticAssetsBinding\(env\.ASSETS\)/);
  assert.match(worker, /process\.env\.PC_WORKERS_RUNTIME !== "1"/);
  assert.match(serverSource, /typeof __dirname === "string"/);
});
