"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createRoutingClient, validateCoordinates, getDetourConsentThreshold, DEFAULT_BASE_URL } = require("../routing");

test("valida coordenadas [longitud, latitud] y límites", () => {
  assert.deepEqual(validateCoordinates([[-58.4, -34.6], [-57.5, -37.1]]), [[-58.4, -34.6], [-57.5, -37.1]]);
  assert.throws(() => validateCoordinates([[-58.4, -34.6]]));
  assert.throws(() => validateCoordinates([[-181, -34.6], [-57, -37]]));
});

test("no hace llamadas sin clave ORS", async () => {
  const client = createRoutingClient({ apiKey: "", fetchImpl: async () => { throw new Error("No debe llamar"); } });
  await assert.rejects(client.route([[-58.4, -34.6], [-57.5, -37.1]]), { code: "ROUTING_NOT_CONFIGURED" });
});

test("envía únicamente coordenadas al endpoint oficial y extrae métricas", async () => {
  let request;
  const client = createRoutingClient({
    apiKey: "test-key",
    fetchImpl: async (url, options) => {
      request = { url, options };
      return { ok: true, json: async () => ({ routes: [{ summary: { duration: 3600, distance: 120000 } }] }) };
    }
  });
  const result = await client.route([[-58.4, -34.6], [-57.5, -37.1]]);
  assert.equal(request.url, DEFAULT_BASE_URL + "/driving-car");
  assert.equal(request.options.headers.Authorization, "test-key");
  assert.deepEqual(JSON.parse(request.options.body), {
    coordinates: [[-58.4, -34.6], [-57.5, -37.1]],
    instructions: false
  });
  assert.deepEqual(result, { durationSeconds: 3600, distanceMeters: 120000 });
});

test("no inventa un umbral de consentimiento si no está configurado", () => {
  assert.equal(getDetourConsentThreshold(undefined), null);
  assert.equal(getDetourConsentThreshold(""), null);
  assert.equal(getDetourConsentThreshold("0"), null);
  assert.equal(getDetourConsentThreshold("241"), null);
  assert.equal(getDetourConsentThreshold("15.5"), null);
  assert.equal(getDetourConsentThreshold("15"), 15);
});

test("el motor de rutas rechaza evaluar sin umbral explícito", async () => {
  const client = createRoutingClient({
    apiKey: "test-key",
    fetchImpl: async () => { throw new Error("No debe consultar al proveedor"); }
  });
  await assert.rejects(
    client.assessDetour([[-58.4, -34.6], [-57.5, -37.1]], [[-58.4, -34.6], [-57.5, -37.1]]),
    /Umbral de desvío inválido/
  );
});

test("activa consentimiento al alcanzar el umbral explícito", async () => {
  const durations = [3600, 4490];
  const client = createRoutingClient({
    apiKey: "test-key",
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ routes: [{ summary: { duration: durations.shift(), distance: 1000 } }] })
    })
  });
  const result = await client.assessDetour([[-58.4, -34.6], [-57.5, -37.1]], [[-58.4, -34.6], [-57.5, -37.1]], 15);
  assert.equal(result.extraMinutes, 15);
  assert.equal(result.requiresPassengerConsent, true);
  assert.equal(result.thresholdMinutes, 15);
});

test("rechaza respuestas inválidas del proveedor", async () => {
  const client = createRoutingClient({
    apiKey: "test-key",
    fetchImpl: async () => ({ ok: true, json: async () => ({ routes: [] }) })
  });
  await assert.rejects(client.route([[-58.4, -34.6], [-57.5, -37.1]]), { code: "ROUTING_INVALID_RESPONSE" });
});
