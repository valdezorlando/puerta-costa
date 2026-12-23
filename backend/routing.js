"use strict";

const DEFAULT_BASE_URL = "https://api.heigit.org/openrouteservice/v2/directions";
const MAX_WAYPOINTS = 50;
const DEFAULT_TIMEOUT_MS = 12_000;

function validateCoordinates(coordinates) {
  if (!Array.isArray(coordinates) || coordinates.length < 2 || coordinates.length > MAX_WAYPOINTS) {
    throw new Error("La ruta debe incluir entre 2 y 50 puntos");
  }
  return coordinates.map((point) => {
    if (!Array.isArray(point) || point.length !== 2) throw new Error("Coordenada inválida");
    const [lng, lat] = point.map(Number);
    if (!Number.isFinite(lng) || !Number.isFinite(lat) ||
        lng < -180 || lng > 180 || lat < -90 || lat > 90) {
      throw new Error("Coordenada fuera de rango");
    }
    return [lng, lat];
  });
}

function createRoutingClient({
  apiKey = process.env.ORS_API_KEY,
  fetchImpl = globalThis.fetch,
  baseUrl = DEFAULT_BASE_URL,
  timeoutMs = DEFAULT_TIMEOUT_MS
} = {}) {
  async function route(coordinates) {
    if (!apiKey) {
      const error = new Error("El cálculo de rutas no está configurado");
      error.code = "ROUTING_NOT_CONFIGURED";
      throw error;
    }
    if (typeof fetchImpl !== "function") throw new Error("Este entorno no dispone de fetch");
    const points = validateCoordinates(coordinates);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(baseUrl + "/driving-car", {
        method: "POST",
        headers: {
          Authorization: apiKey,
          "Content-Type": "application/json",
          Accept: "application/json"
        },
        body: JSON.stringify({ coordinates: points, instructions: false }),
        signal: controller.signal
      });
      if (!response.ok) {
        const error = new Error("El proveedor de rutas no pudo calcular el recorrido");
        error.code = "ROUTING_PROVIDER_ERROR";
        error.status = response.status;
        throw error;
      }
      const payload = await response.json();
      const summary = payload && payload.routes && payload.routes[0] && payload.routes[0].summary;
      if (!summary || !Number.isFinite(summary.duration) || !Number.isFinite(summary.distance) ||
          summary.duration < 0 || summary.distance < 0) {
        const error = new Error("El proveedor devolvió una ruta incompleta");
        error.code = "ROUTING_INVALID_RESPONSE";
        throw error;
      }
      return {
        durationSeconds: summary.duration,
        distanceMeters: summary.distance
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  async function assessDetour(originalCoordinates, proposedCoordinates, thresholdMinutes) {
    if (!Number.isFinite(thresholdMinutes) || thresholdMinutes < 1 || thresholdMinutes > 240) {
      throw new Error("Umbral de desvío inválido");
    }
    const [original, proposed] = await Promise.all([
      route(originalCoordinates),
      route(proposedCoordinates)
    ]);
    const extraSeconds = Math.max(0, proposed.durationSeconds - original.durationSeconds);
    const extraMinutes = Math.ceil(extraSeconds / 60);
    return {
      originalDurationSeconds: original.durationSeconds,
      proposedDurationSeconds: proposed.durationSeconds,
      extraMinutes,
      requiresPassengerConsent: extraMinutes >= thresholdMinutes,
      thresholdMinutes
    };
  }

  return { route, assessDetour };
}

function getDetourConsentThreshold(value = process.env.DETOUR_CONSENT_THRESHOLD_MINUTES) {
  if (typeof value !== "string" || !/^[0-9]+$/.test(value.trim())) return null;
  const minutes = Number(value);
  return Number.isInteger(minutes) && minutes >= 1 && minutes <= 240 ? minutes : null;
}

module.exports = { createRoutingClient, validateCoordinates, getDetourConsentThreshold, DEFAULT_BASE_URL };
