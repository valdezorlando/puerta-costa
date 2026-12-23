"use strict";

const DEFAULT_WINDOW_MS = 60_000;
const DEFAULT_MAX_ENTRIES = 10_000;

function positiveInteger(value, name) {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new TypeError(name + " debe ser un entero positivo");
  }
}

function createRateLimiter(options = {}) {
  const authLimit = options.authLimit === undefined ? 12 : options.authLimit;
  const generalLimit = options.generalLimit === undefined ? 240 : options.generalLimit;
  const windowMs = options.windowMs === undefined ? DEFAULT_WINDOW_MS : options.windowMs;
  const maxEntries = options.maxEntries === undefined ? DEFAULT_MAX_ENTRIES : options.maxEntries;
  const now = options.now === undefined ? Date.now : options.now;
  const isAuthRequest = options.isAuthRequest;

  positiveInteger(authLimit, "authLimit");
  positiveInteger(generalLimit, "generalLimit");
  positiveInteger(windowMs, "windowMs");
  positiveInteger(maxEntries, "maxEntries");
  if (typeof now !== "function") throw new TypeError("now debe ser una función");
  if (isAuthRequest !== undefined && typeof isAuthRequest !== "function") {
    throw new TypeError("isAuthRequest debe ser una función");
  }

  const store = new Map();

  const middleware = (req, res, next) => {
    const requestPath = typeof req.path === "string" ? req.path : "/";
    const isAuthPath = isAuthRequest
      ? Boolean(isAuthRequest(req))
      : requestPath === "/auth" || requestPath.startsWith("/auth/");
    const clientIp = req.ip || (req.socket && req.socket.remoteAddress) || "unknown";
    const key = String(clientIp) + ":" + (isAuthPath ? "auth" : "general");
    const currentTime = now();

    let entry = store.get(key);
    if (!entry || currentTime - entry.start >= windowMs) {
      entry = { start: currentTime, count: 0 };
    }
    entry.count += 1;

    // Map conserva el orden de inserción. Reinsertar mueve la clave al final,
    // por lo que, al alcanzar el límite, se expulsa la entrada menos reciente.
    if (store.has(key)) {
      store.delete(key);
    } else if (store.size >= maxEntries) {
      const oldestKey = store.keys().next().value;
      if (oldestKey !== undefined) store.delete(oldestKey);
    }
    store.set(key, entry);

    const limit = isAuthPath ? authLimit : generalLimit;
    if (entry.count > limit) {
      const secondsUntilReset = Math.max(1, Math.ceil((windowMs - (currentTime - entry.start)) / 1000));
      res.setHeader("Retry-After", String(secondsUntilReset));
      return res.status(429).json({
        error: "Demasiadas solicitudes. Intentá nuevamente en un minuto."
      });
    }
    return next();
  };

  Object.defineProperty(middleware, "storeSize", {
    enumerable: false,
    get: () => store.size
  });

  return middleware;
}

module.exports = { createRateLimiter };
