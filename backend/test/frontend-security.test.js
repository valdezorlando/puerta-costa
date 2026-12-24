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
      /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write)\b/,
      relativePath + " must render untrusted values with safe DOM APIs"
    );
  }
});

test("frontend pages avoid inline event-handler attributes", () => {
  for (const relativePath of frontendPages) {
    const source = fs.readFileSync(path.join(repositoryRoot, relativePath), "utf8");
    assert.doesNotMatch(
      source,
      /\son[a-z]+\s*=/i,
      relativePath + " must register events from JavaScript"
    );
  }
});

test("new invitation clients keep bearer tokens out of request URLs", () => {
  const payment = fs.readFileSync(path.join(repositoryRoot, "pagar.js"), "utf8");
  const review = fs.readFileSync(path.join(repositoryRoot, "opinar.js"), "utf8");
  const route = fs.readFileSync(path.join(repositoryRoot, "recorrido.js"), "utf8");

  for (const [name, source] of [["payment", payment], ["review", review], ["route", route]]) {
    assert.match(source, /window\.location\.hash/, name + " must read new tokens from URL fragments");
  }

  assert.match(payment, /fetch\("\/pagos\/detalle",\s*\{\s*method:\s*"POST"/);
  assert.match(route, /fetch\("\/recorridos\/consentimiento\/detalle",\s*\{\s*method:\s*"POST"/);
  assert.doesNotMatch(payment, /fetch\("\/pagos\/detalle\?token=/);
  assert.doesNotMatch(route, /fetch\("\/recorridos\/consentimiento\?token=/);
});


test("homepage displays only reviews approved by the administration", () => {
  const homepage = fs.readFileSync(path.join(repositoryRoot, "index.html"), "utf8");
  const app = fs.readFileSync(path.join(repositoryRoot, "app.js"), "utf8");
  assert.match(homepage, /id="tarjetas-resenas"/);
  assert.doesNotMatch(homepage, /María Gómez|Juan Pérez|Lucía Ramírez/);
  assert.doesNotMatch(homepage, /Nos pasaron a buscar puntual|Viajé con mi perro|Repito seguro/);
  assert.match(app, /fetch\("\/resenas"/);
  assert.match(app, /review\.respuesta/);
  assert.match(app, /textContent\s*=\s*review\.comentario/);
});


test("reservation form requires explicit origin, destination, passenger name and trip mode", () => {
  const homepage = fs.readFileSync(path.join(repositoryRoot, "index.html"), "utf8");
  assert.match(homepage, /<select name="zona" id="zona" required>/);
  assert.match(homepage, /<option value="" disabled selected>Elegí tu zona de origen<\/option>/);
  assert.match(homepage, /<select name="destino" id="destino" required>/);
  assert.match(homepage, /<option value="" disabled selected>Elegí tu destino<\/option>/);
  assert.match(homepage, /id="nombre_pasajero" required/);
  assert.match(homepage, /name="tipo_viaje" id="ida" value="ida" required/);
  assert.match(homepage, /name="tipo_contratacion" id="butaca" value="butaca" required/);
});


test("reservation form never displays unapproved legacy tariffs or surcharges", () => {
  const app = fs.readFileSync(path.join(repositoryRoot, "app.js"), "utf8");
  assert.doesNotMatch(app, /const precioBase\\s*=\\s*\\{/);
  assert.doesNotMatch(app, /const recargoZona\\s*=\\s*\\{/);
  assert.doesNotMatch(app, /Precio orientativo:/);
  assert.match(app, /window\\.totalNumerico\\s*=\\s*null/);
  assert.match(app, /Precio pendiente de cotización y confirmación de administración/);
});


test("every destination carousel image points to an existing local asset", () => {
  const homepage = fs.readFileSync(path.join(repositoryRoot, "index.html"), "utf8");
  const carousel = homepage.match(/<section class="carrusel">([\\s\\S]*?)<\\/section>/);
  assert.ok(carousel, "destination carousel must exist");
  const imagePaths = [...carousel[1].matchAll(/<img\\s+src="([^"]+)"/g)].map(match => decodeURIComponent(match[1]));
  assert.ok(imagePaths.length > 0, "destination carousel must contain images");
  for (const imagePath of imagePaths) {
    assert.ok(fs.existsSync(path.join(repositoryRoot, imagePath)), "missing destination image: " + imagePath);
  }
});
