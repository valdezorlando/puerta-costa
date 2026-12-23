"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const repositoryRoot = path.resolve(__dirname, "../..");

const frontendScripts = [
  "admin.js",
  "app.js",
  "bootstrap.js",
  "chofer.js",
  "opinar.js",
  "pagar.js",
  "recorrido.js"
];

const frontendPages = [
  "index.html",
  "admin.html",
  "bootstrap.html",
  "chofer.html",
  "opinar.html",
  "pagar.html",
  "privacidad.html",
  "recorrido.html"
];

test("frontend scripts avoid HTML injection sinks", () => {
  for (const relativePath of frontendScripts) {
    const source = fs.readFileSync(path.join(repositoryRoot, relativePath), "utf8");
    assert.doesNotMatch(
      source,
      /\\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\\.write)\\b/,
      relativePath + " must render untrusted values with safe DOM APIs"
    );
  }
});

test("frontend pages avoid inline event-handler attributes", () => {
  for (const relativePath of frontendPages) {
    const source = fs.readFileSync(path.join(repositoryRoot, relativePath), "utf8");
    assert.doesNotMatch(
      source,
      /\\son[a-z]+\\s*=/i,
      relativePath + " must register events from JavaScript"
    );
  }
});
