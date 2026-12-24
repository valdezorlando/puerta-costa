"use strict";

const express = require("express");
const cors = require("cors");
const crypto = require("node:crypto");
const path = require("node:path");
const { promisify } = require("node:util");
const { pool, withTransaction } = require("./db");
const { normalizeReservation, isIsoDate } = require("./domain");
const { createRoutingClient, validateCoordinates, getDetourConsentThreshold } = require("./routing");
const { createRateLimiter } = require("./rate-limit");

const scrypt = promisify(crypto.scrypt);
// Salt efímero para que un usuario inexistente recorra el mismo costo aproximado
// de derivación que una contraseña incorrecta de una cuenta existente.
const DUMMY_LOGIN_SALT = "7f4a9c2e6d1b8053a7e4c9f20b6d138a"; // Salt público fijo: sólo se usa para derivaciones ficticias.
const app = express();
const PORT = Number(process.env.PORT || 3000);
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const COOKIE_NAME = "pc_session";
const routingClient = createRoutingClient();
const allowedOrigins = new Set((process.env.ALLOWED_ORIGINS || "")
  .split(",").map((value) => value.trim()).filter(Boolean));

app.disable("x-powered-by");
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "geolocation=(self)");
  // CSP Report-Only no bloquea recursos; las violaciones se muestran en la
  // consola del navegador. No hay collector remoto configurado todavía.
  // La política contempla Leaflet, OpenStreetMap, Nominatim y estilos inline actuales.
  res.setHeader(
    "Content-Security-Policy-Report-Only",
    "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; " +
    "form-action 'self'; frame-src 'none'; " +
    "script-src 'self' https://unpkg.com; " +
    "style-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com https://unpkg.com; " +
    "img-src 'self' data: blob: https://tile.openstreetmap.org https://*.tile.openstreetmap.org https://unpkg.com; " +
    "font-src 'self' data: https://cdnjs.cloudflare.com; " +
    "connect-src 'self' https://nominatim.openstreetmap.org"
  );
  const privateApiRequest = [
    "/auth/", "/admin/", "/chofer/", "/pagos/", "/recorridos/", "/reservas/"
  ].some((prefix) => req.path.startsWith(prefix));

  if (!["GET", "HEAD", "OPTIONS"].includes(req.method) || privateApiRequest) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
  }
  if (["/bootstrap.html", "/pagar.html", "/opinar.html", "/recorrido.html"].includes(req.path)) {
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
  }
  if (process.env.NODE_ENV === "production") {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  next();
});
if (process.env.TRUST_PROXY === "true") app.set("trust proxy", 1);

const stagingMode = process.env.APP_STAGE === "staging";
const stagingCredentialsConfigured = !stagingMode || (
  typeof process.env.STAGING_BASIC_USER === "string" && process.env.STAGING_BASIC_USER.length > 0 &&
  typeof process.env.STAGING_BASIC_PASSWORD === "string" && process.env.STAGING_BASIC_PASSWORD.length >= 24
);

function hasValidStagingAuthorization(req) {
  if (stagingMode && !stagingCredentialsConfigured) return false;
  const header = req.get("authorization") || "";
  const match = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(header);
  if (!match) return false;
  try {
    const decoded = Buffer.from(match[1], "base64").toString("utf8");
    const separator = decoded.indexOf(":");
    if (separator < 0) return false;
    const suppliedUser = decoded.slice(0, separator);
    const suppliedPassword = decoded.slice(separator + 1);
    return safeEqualText(suppliedUser, process.env.STAGING_BASIC_USER) &&
      safeEqualText(suppliedPassword, process.env.STAGING_BASIC_PASSWORD);
  } catch (_) {
    return false;
  }
}

const rateLimiter = createRateLimiter({
  isAuthRequest(req) {
    const authPath = req.path === "/auth" || req.path.startsWith("/auth/");
    const failedStagingAuth = stagingMode && req.path !== "/health" &&
      !(req.path === "/reservas" && req.method === "POST") &&
      !hasValidStagingAuthorization(req);
    return authPath || failedStagingAuth;
  }
});
app.use(rateLimiter);
// Límite específico para evitar spam en el formulario público: 5 solicitudes por IP cada 15 minutos.
// Límite público razonable para hogares/grupos que envían varias solicitudes desde una misma IP.
const reservationRateLimiter = createRateLimiter({
  authLimit: 20,
  generalLimit: 20,
  windowMs: 15 * 60 * 1000
});

function isPublicStagingPreviewRequest(req) {
  // El formulario público puede crear solicitudes en staging; las demás mutaciones siguen cerradas.
  if (req.method === "POST" && req.path === "/reservas") return true;
  if (!["GET", "HEAD"].includes(req.method)) return false;
  // Las opiniones publicadas son contenido público de sólo lectura; nunca se expone la cola de moderación.
  if (["/", "/index.html", "/app.js", "/estilo.css", "/favicon.png", "/privacidad.html", "/resenas"].includes(req.path)) {
    return true;
  }
  return req.path.startsWith("/imagenes/") && isAllowedPublicAsset(req.path);
}

app.use((req, res, next) => {
  // La vista pública permite portada, lectura de disponibilidad y envío limitado de solicitudes.
  // Paneles, cuentas, operaciones de chofer y pagos siguen protegidos.
  if (!stagingMode || req.path === "/health" ||
      req.path === "/disponibilidad" && ["GET", "HEAD"].includes(req.method) ||
      isPublicStagingPreviewRequest(req)) return next();
  if (!stagingCredentialsConfigured) {
    res.setHeader("Cache-Control", "no-store");
    return res.status(503).send("Staging bloqueado: faltan credenciales Basic Auth.");
  }
  if (hasValidStagingAuthorization(req)) return next();
  res.setHeader("WWW-Authenticate", 'Basic realm="Puerta Costa staging", charset="UTF-8"');
  res.setHeader("Cache-Control", "no-store");
  return res.status(401).send("Entorno de pruebas protegido.");
});

app.use(express.json({ limit: "32kb" }));

const NO_STORE_PAGES = new Set([
  "/admin.html",
  "/bootstrap.html",
  "/chofer.html",
  "/opinar.html",
  "/pagar.html",
  "/recorrido.html"
]);
app.use((req, res, next) => {
  if (NO_STORE_PAGES.has(req.path)) {
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
  }
  next();
});

// Publicamos únicamente las páginas y recursos que forman parte del frontend.
// Evita que documentación, migraciones, código del backend o archivos auxiliares
// alojados en la raíz del repositorio se conviertan accidentalmente en recursos web.
const PUBLIC_STATIC_FILES = new Set([
  "/",
  "/index.html",
  "/admin.html",
  "/bootstrap.html",
  "/chofer.html",
  "/opinar.html",
  "/pagar.html",
  "/privacidad.html",
  "/recorrido.html",
  "/admin.js",
  "/app.js",
  "/bootstrap.js",
  "/chofer.js",
  "/opinar.js",
  "/pagar.js",
  "/recorrido.js",
  "/estilo.css",
  "/favicon.png"
]);

function isAllowedPublicAsset(requestPath) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(requestPath);
  } catch (_) {
    return false;
  }

  if (
    decodedPath.includes("\0") ||
    decodedPath.includes("\\") ||
    path.posix.normalize(decodedPath) !== decodedPath
  ) {
    return false;
  }

  if (PUBLIC_STATIC_FILES.has(decodedPath)) return true;
  if (!decodedPath.startsWith("/imagenes/")) return false;

  const imagePath = decodedPath.slice("/imagenes/".length);
  if (!imagePath || imagePath.includes("/")) return false;
  return /\.(?:avif|jpe?g|jfif|png|ico|webp|webmanifest)$/i.test(imagePath);
}

let staticAssetsBinding = null;

function setStaticAssetsBinding(binding) {
  if (!binding || typeof binding.fetch !== "function") {
    throw new TypeError("El binding ASSETS de Cloudflare no es válido");
  }
  staticAssetsBinding = binding;
}

const publicRoot = typeof __dirname === "string" ? path.join(__dirname, "..") : ".";
const publicFrontend = express.static(publicRoot, {
  index: "index.html",
  dotfiles: "deny",
  setHeaders(res, filePath) {
    if (["pagar.html", "opinar.html", "recorrido.html"].includes(path.basename(filePath))) {
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("Referrer-Policy", "no-referrer");
    }
  }
});

async function serveWorkerAsset(req, res, next) {
  try {
    const assetRequest = new Request(new URL(req.originalUrl, "https://assets.puertacosta.invalid"), {
      method: req.method,
      headers: {
        accept: req.get("accept") || "*/*",
        ...(req.get("if-none-match") ? { "if-none-match": req.get("if-none-match") } : {}),
        ...(req.get("if-modified-since") ? { "if-modified-since": req.get("if-modified-since") } : {})
      }
    });
    const response = await staticAssetsBinding.fetch(assetRequest);
    res.status(response.status);
    response.headers.forEach((value, name) => {
      if (!["content-length", "connection", "transfer-encoding"].includes(name.toLowerCase()) &&
          !res.hasHeader(name)) res.setHeader(name, value);
    });
    if (req.method === "HEAD" || response.status === 304 || response.status === 204) {
      return res.end();
    }
    return res.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    return next(error);
  }
}

app.use((req, res, next) => {
  if (!["GET", "HEAD"].includes(req.method) || !isAllowedPublicAsset(req.path)) {
    return next();
  }
  if (staticAssetsBinding) return serveWorkerAsset(req, res, next);
  return publicFrontend(req, res, next);
});

// Autoriza el origen exacto de la propia solicitud además de los orígenes
// explícitos configurados. Esto permite el uso same-origin en workers.dev sin
// abrir CORS a dominios arbitrarios.
app.use((req, res, next) => {
  const origin = req.get("origin");
  if (origin) {
    try {
      const parsedOrigin = new URL(origin);
      const sameOrigin = parsedOrigin.origin === req.protocol + "://" + req.get("host");
      if (sameOrigin) allowedOrigins.add(parsedOrigin.origin);
    } catch (_) {}
  }
  next();
});

app.use(cors({
  credentials: true,
  origin(origin, callback) {
    if (!origin || allowedOrigins.has(origin)) return callback(null, true);
    const error = new Error("Origen no permitido"); error.status = 403; return callback(error);
  }
}));

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}
function safeEqualText(left, right) {
  const a = Buffer.from(String(left || ""));
  const b = Buffer.from(String(right || ""));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function readCookie(req, name) {
  const header = req.headers.cookie || "";
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) {
      try {
        return decodeURIComponent(part.slice(index + 1).trim());
      } catch (_) {
        return null;
      }
    }
  }
  return null;
}
function setSessionCookie(res, token) {
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_MS
  });
}
function clearSessionCookie(res) {
  res.clearCookie(COOKIE_NAME, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/" });
}
function requireCsrf(req, res, next) {
  const origin = req.get("origin");
  if (!origin || !allowedOrigins.has(origin)) {
    return res.status(403).json({ error: "Se requiere un origen permitido para esta operación" });
  }
  const supplied = req.get("x-csrf-token");
  if (!supplied || !safeEqualText(sha256(supplied), req.auth.csrf_hash)) {
    return res.status(403).json({ error: "Token CSRF inválido" });
  }
  next();
}
async function requireAuth(req, res, next) {
  try {
    const token = readCookie(req, COOKIE_NAME);
    if (!token || token.length < 32) return res.status(401).json({ error: "Iniciá sesión" });
    const result = await pool.query(
      `SELECT s.id AS session_id, s.csrf_hash, s.expira_en,
              u.id AS user_id, u.username, u.rol, u.activo
       FROM sesiones s JOIN usuarios u ON u.id = s.usuario_id
       WHERE s.token_hash = $1 AND s.expira_en > NOW() AND u.activo = TRUE`,
      [sha256(token)]
    );
    if (!result.rowCount) {
      clearSessionCookie(res);
      return res.status(401).json({ error: "La sesión venció o fue revocada" });
    }
    res.setHeader("Cache-Control", "private, no-store");
    req.auth = {
      session_id: result.rows[0].session_id,
      csrf_hash: result.rows[0].csrf_hash,
      user: { id: result.rows[0].user_id, username: result.rows[0].username, rol: result.rows[0].rol }
    };
    await pool.query("UPDATE sesiones SET ultimo_uso_en = NOW() WHERE id = $1", [req.auth.session_id]);
    next();
  } catch (error) {
    next(error);
  }
}
function requireRole(...roles) {
  return (req, res, next) => roles.includes(req.auth.user.rol)
    ? next()
    : res.status(403).json({ error: "No tenés permiso para esta operación" });
}
async function createSession(user, res) {
  const token = crypto.randomBytes(32).toString("base64url");
  const csrf = crypto.randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + SESSION_TTL_MS);
  await pool.query(
    "INSERT INTO sesiones (token_hash, usuario_id, csrf_hash, expira_en) VALUES ($1, $2, $3, $4)",
    [sha256(token), user.id, sha256(csrf), expires]
  );
  setSessionCookie(res, token);
  return csrf;
}

app.get("/health", async (req, res, next) => {
  try {
    await pool.query("SELECT 1");
    res.json({ ok: true, storage: "postgresql" });
  } catch (error) { next(error); }
});

app.post("/auth/bootstrap", async (req, res, next) => {
  try {
    const bootstrapToken = process.env.ADMIN_BOOTSTRAP_TOKEN;
    if (!bootstrapToken) return res.status(404).json({ error: "Bootstrap deshabilitado" });
    const supplied = req.get("x-bootstrap-token");
    if (!safeEqualText(sha256(supplied || ""), sha256(bootstrapToken))) {
      return res.status(403).json({ error: "Token de inicialización inválido" });
    }
    const { username, password } = req.body || {};
    if (typeof username !== "string" || !/^[a-zA-Z0-9_.-]{3,40}$/.test(username) ||
        typeof password !== "string" || password.length < 12 || password.length > 200) {
      return res.status(400).json({ error: "Usuario inválido o contraseña menor a 12 caracteres" });
    }
    const salt = crypto.randomBytes(16).toString("hex");
    const hash = (await scrypt(password, salt, 64)).toString("hex");
    const created = await withTransaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext('puerta-costa:admin-bootstrap'))");
      const count = await client.query("SELECT COUNT(*)::int AS total FROM usuarios");
      if (count.rows[0].total !== 0) {
        const error = new Error("El administrador inicial ya fue creado"); error.status = 409; throw error;
      }
      const user = await client.query(
        "INSERT INTO usuarios (username, password_hash, password_salt, rol) VALUES ($1, $2, $3, 'admin') RETURNING id, username, rol",
        [username, hash, salt]
      );
      return user.rows[0];
    });
    delete process.env.ADMIN_BOOTSTRAP_TOKEN;
    const csrf = await createSession(created, res);
    res.status(201).json({ user: created, csrfToken: csrf });
  } catch (error) { next(error); }
});

app.post("/auth/login", async (req, res, next) => {
  try {
    const { username, password } = req.body || {};
    if (typeof username !== "string" || typeof password !== "string" || username.length > 40 || password.length > 200) {
      return res.status(400).json({ error: "Usuario o contraseña inválidos" });
    }
    const result = await pool.query(
      "SELECT id, username, password_hash, password_salt, rol FROM usuarios WHERE username = $1 AND activo = TRUE",
      [username]
    );
    if (!result.rowCount) {
      await scrypt(password, DUMMY_LOGIN_SALT, 64);
      return res.status(401).json({ error: "Usuario o contraseña incorrectos" });
    }
    const user = result.rows[0];
    const candidate = (await scrypt(password, user.password_salt, 64)).toString("hex");
    if (!safeEqualText(candidate, user.password_hash)) {
      return res.status(401).json({ error: "Usuario o contraseña incorrectos" });
    }
    const csrf = await createSession(user, res);
    res.json({ user: { id: user.id, username: user.username, rol: user.rol }, csrfToken: csrf });
  } catch (error) { next(error); }
});

app.get("/auth/me", requireAuth, (req, res) => res.json({ user: req.auth.user }));
app.get("/auth/csrf", requireAuth, async (req, res, next) => {
  try {
    const csrf = crypto.randomBytes(32).toString("base64url");
    await pool.query("UPDATE sesiones SET csrf_hash=$1 WHERE id=$2", [sha256(csrf), req.auth.session_id]);
    res.json({ csrfToken: csrf });
  } catch (error) { next(error); }
});
app.post("/auth/logout", requireAuth, requireCsrf, async (req, res, next) => {
  try {
    await pool.query("DELETE FROM sesiones WHERE id = $1", [req.auth.session_id]);
    clearSessionCookie(res);
    res.json({ ok: true });
  } catch (error) { next(error); }
});

app.post("/auth/change-password", requireAuth, requireCsrf, async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    if (typeof currentPassword !== "string" || typeof newPassword !== "string" ||
        newPassword.length < 12 || newPassword.length > 200) {
      return res.status(400).json({ error: "La nueva contraseña debe tener entre 12 y 200 caracteres" });
    }
    const result = await pool.query("SELECT password_hash, password_salt FROM usuarios WHERE id=$1 AND activo=TRUE", [req.auth.user.id]);
    if (!result.rowCount) return res.status(401).json({ error: "Cuenta no disponible" });
    const currentHash = (await scrypt(currentPassword, result.rows[0].password_salt, 64)).toString("hex");
    if (!safeEqualText(currentHash, result.rows[0].password_hash)) {
      return res.status(403).json({ error: "La contraseña actual es incorrecta" });
    }
    const salt = crypto.randomBytes(16).toString("hex");
    const hash = (await scrypt(newPassword, salt, 64)).toString("hex");
    await withTransaction(async (client) => {
      await client.query("UPDATE usuarios SET password_hash=$1, password_salt=$2, actualizado_en=NOW() WHERE id=$3", [hash, salt, req.auth.user.id]);
      await client.query("DELETE FROM sesiones WHERE usuario_id=$1 AND id<>$2", [req.auth.user.id, req.auth.session_id]);
    });
    res.json({ ok: true, mensaje: "Contraseña actualizada. Se cerraron las demás sesiones." });
  } catch (error) { next(error); }
});

app.get("/disponibilidad", (req, res) => {
  res.json({
    requiereRevision: true,
    hayDisponibilidad: null,
    mensaje: "La disponibilidad se confirma al revisar el recorrido, las salidas y las butacas. Esta consulta no bloquea lugares."
  });
});

app.post("/reservas", reservationRateLimiter, async (req, res, next) => {
  try {
    const booking = normalizeReservation(req.body);
    const id = (BigInt("0x" + crypto.randomBytes(8).toString("hex")) & ((1n << 62n) - 1n)).toString();
    const created = await pool.query(
      `INSERT INTO reservas
       (id, creado_en, auto, zona, destino, tipo_contratacion, cantidad_butacas,
        butacas_seleccionadas, fecha_ida, fecha_vuelta, mascota, total,
        nombre_pasajero, telefono_pasajero, direccion_origen, lat_origen, lng_origen,
        direccion_destino, lat_destino, lng_destino, estado_reserva, precio_confirmado, extras)
       VALUES ($1, NOW()::text, NULL, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, NULL,
        $10, $11, $12, $13, $14, $15, $16, $17, 'solicitud', FALSE, $18::jsonb)
       RETURNING id, estado_reserva`,
      [id, booking.zona, booking.destino, booking.tipoContratacion, booking.cantidadButacas,
        JSON.stringify(booking.butacasSeleccionadas), booking.fechaIda, booking.fechaVuelta,
        booking.mascota, booking.nombrePasajero, booking.telefonoPasajero,
        booking.direccionOrigen, booking.latOrigen, booking.lngOrigen,
        booking.direccionDestino, booking.latDestino, booking.lngDestino, JSON.stringify(booking.extras)]
    );
    res.status(201).json({
      id: created.rows[0].id,
      estado: created.rows[0].estado_reserva,
      mensaje: "Solicitud recibida. Todavía no está confirmada ni tiene vehículo asignado; Puerta Costa debe verificar recorrido, disponibilidad y precio."
    });
  } catch (error) {
    if (error.message && /inválid|obligatorio|seleccioná|anterior|coincide|exclusivo/i.test(error.message)) {
      return res.status(400).json({ error: error.message });
    }
    next(error);
  }
});

app.get("/admin/reservas", requireAuth, requireRole("admin"), async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT id, creado_en AS "creadoEn", auto, zona, destino,
        tipo_contratacion AS "tipoContratacion", cantidad_butacas AS "cantidadButacas",
        butacas_seleccionadas AS "butacasSeleccionadas", fecha_ida AS "fechaIda",
        fecha_vuelta AS "fechaVuelta", mascota, total, nombre_pasajero AS "nombrePasajero",
        telefono_pasajero AS "telefonoPasajero", direccion_origen AS "direccionOrigen",
        direccion_destino AS "direccionDestino", lat_origen AS "latOrigen", lng_origen AS "lngOrigen",
        lat_destino AS "latDestino", lng_destino AS "lngDestino", extras,
        acepta_recorrido_extendido AS "aceptaRecorridoExtendido",
        recorrido_extendido_minutos AS "recorridoExtendidoMinutos",
        desvio_estado AS "desvioEstado", fecha_alternativa_ofrecida AS "fechaAlternativaOfrecida",
        fecha_alternativa_confirmada AS "fechaAlternativaConfirmada", viaje_alternativo_id AS "viajeAlternativoId",
        alternativa_tipo AS "alternativaTipo", parada_alternativa_id AS "paradaAlternativaId",
        desvio_respuesta_en AS "desvioRespuestaEn",
        (SELECT localidad FROM viaje_paradas WHERE id=reservas.parada_alternativa_id) AS "destinoAlternativo",
        desvio_revision_manual_motivo AS "desvioRevisionManualMotivo",
        auto_vuelta AS "autoVuelta", viaje_id AS "viajeId", viaje_vuelta_id AS "viajeVueltaId",
        estado_reserva AS estado, precio_confirmado AS "precioConfirmado"
       FROM reservas ORDER BY creado_en DESC NULLS LAST LIMIT 500`
    );
    res.json(result.rows);
  } catch (error) { next(error); }
});

app.patch("/admin/reservas/:id", requireAuth, requireRole("admin"), requireCsrf, async (req, res, next) => {
  try {
    const id = req.params.id;
    const { estado, total, precioConfirmado } = req.body || {};
    const allowed = ["solicitud", "pendiente_confirmacion", "confirmada", "cancelada"];
    if (estado !== undefined && !allowed.includes(estado)) return res.status(400).json({ error: "Estado inválido" });
    if (total !== undefined && (!Number.isFinite(Number(total)) || Number(total) <= 0)) {
      return res.status(400).json({ error: "El precio debe ser mayor que cero" });
    }
    if (precioConfirmado !== undefined && typeof precioConfirmado !== "boolean") {
      return res.status(400).json({ error: "precioConfirmado debe ser verdadero o falso" });
    }
    await withTransaction(async (client) => {
      const current = await client.query(
        "SELECT id, total, precio_confirmado, fecha_ida, fecha_vuelta, viaje_id, viaje_vuelta_id, estado_reserva FROM reservas WHERE id=$1 FOR UPDATE",
        [id]
      );
      if (!current.rowCount) {
        const error = new Error("Reserva no encontrada"); error.status = 404; throw error;
      }
      const row = current.rows[0];
      const transitions = {
        solicitud: ["pendiente_confirmacion", "cancelada"],
        pendiente_confirmacion: ["confirmada", "cancelada"],
        confirmada: ["cancelada"],
        cancelada: [],
        finalizada: []
      };
      if (estado !== undefined && estado !== row.estado_reserva &&
          !(transitions[row.estado_reserva] || []).includes(estado)) {
        const error = new Error("La transición de estado no está permitida. Una reserva cancelada o finalizada no puede reabrirse."); error.status = 409; throw error;
      }
      const nextTotal = total === undefined ? row.total : Number(total);
      const nextConfirmed = precioConfirmado === undefined ? row.precio_confirmado : precioConfirmado;
      const priceChanged = total !== undefined && Number(total) !== Number(row.total);
      if (priceChanged) {
        const submittedPayment = await client.query(
          "SELECT 1 FROM pagos WHERE reserva_id=$1 AND (estado='aprobado' OR (estado='pendiente_revision' AND enviado_en IS NOT NULL)) LIMIT 1",
          [id]
        );
        if (submittedPayment.rowCount) {
          const error = new Error("No se puede cambiar el precio después de recibir o aprobar un comprobante. Primero debe resolverse el pago."); error.status = 409; throw error;
        }
      }
      if (estado === "confirmada" && (!nextTotal || !nextConfirmed)) {
        const error = new Error("Para confirmar, primero cargá un precio aprobado y marcá precioConfirmado"); error.status = 409; throw error;
      }
      if (estado === "confirmada" &&
          ((row.fecha_ida && !row.viaje_id) ||
           (row.fecha_vuelta && !row.viaje_vuelta_id))) {
        const error = new Error("Todavía falta asignar una salida para cada tramo solicitado"); error.status = 409; throw error;
      }
      if (estado === "confirmada") {
        const expectedDeposit = Math.round(Number(nextTotal) * 20) / 100;
        const payment = await client.query(
          "SELECT 1 FROM pagos WHERE reserva_id=$1 AND estado='aprobado' AND importe=$2 LIMIT 1",
          [id, expectedDeposit]
        );
        if (!payment.rowCount) {
          const error = new Error("No se puede confirmar: falta aprobar un comprobante por el importe exacto de la seña del 20%"); error.status = 409; throw error;
        }
      }
      if (estado === "cancelada") {
        const paid = await client.query("SELECT 1 FROM pagos WHERE reserva_id=$1 AND estado='aprobado' LIMIT 1", [id]);
        if (paid.rowCount) {
          const error = new Error("La reserva tiene un pago aprobado; antes de cancelarla debe registrarse la gestión del reintegro"); error.status = 409; throw error;
        }
        const rejected = await client.query(
          `UPDATE pagos SET estado='rechazado', revisado_por=$2, revisado_en=NOW(),
             motivo_revision='Reserva cancelada antes de aprobar el pago'
           WHERE reserva_id=$1 AND estado='pendiente_revision'
           RETURNING id`,
          [id, req.auth.user.id]
        );
        await client.query(
          `UPDATE pagos_invitaciones
           SET usado_en=COALESCE(usado_en,NOW()), expira_en=LEAST(expira_en,NOW())
           WHERE pago_id IN (SELECT id FROM pagos WHERE reserva_id=$1)`,
          [id]
        );
        for (const payment of rejected.rows) {
          await client.query(
            "INSERT INTO pagos_eventos (pago_id, actor_usuario_id, accion, detalle) VALUES ($1,$2,'rechazado',$3::jsonb)",
            [payment.id, req.auth.user.id, JSON.stringify({ motivo: "Reserva cancelada antes de aprobar el pago" })]
          );
        }
      }
      await client.query(
        "UPDATE reservas SET estado_reserva=COALESCE($1, estado_reserva), total=COALESCE($2, total), precio_confirmado=COALESCE($3, precio_confirmado) WHERE id=$4",
        [estado ?? null, total === undefined ? null : Number(total), precioConfirmado === undefined ? null : precioConfirmado, id]
      );
      if (priceChanged) {
        const deposit = Math.round(Number(nextTotal) * 20) / 100;
        await client.query(
          "UPDATE pagos SET importe=$2 WHERE reserva_id=$1 AND estado='pendiente_revision' AND enviado_en IS NULL",
          [id, deposit]
        );
      }
    });
    res.json({ ok: true });
  } catch (error) { next(error); }
});

app.get("/admin/flota", requireAuth, requireRole("admin"), async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT v.id AS "viajeId", v.auto, v.fecha_ida AS "fechaIda", v.tramo, v.estado,
        (SELECT COUNT(*)::int FROM reservas r WHERE (r.viaje_id=v.id OR r.viaje_vuelta_id=v.id) AND r.estado_reserva<>'cancelada') AS pasajeros,
        (SELECT COALESCE(json_agg(json_build_object('id', p.id, 'orden', p.orden, 'localidad', p.localidad, 'direccion', p.direccion, 'lat', p.lat, 'lng', p.lng)), '[]'::json)
          FROM viaje_paradas p WHERE p.viaje_id=v.id) AS paradas,
        (SELECT COALESCE(json_agg(json_build_object('id', r.id, 'destino', r.destino, 'estado', r.estado_reserva)), '[]'::json)
          FROM reservas r WHERE r.viaje_id=v.id OR r.viaje_vuelta_id=v.id) AS reservas
       FROM viajes v ORDER BY v.fecha_ida, v.auto`
    );
    res.json(result.rows);
  } catch (error) { next(error); }
});

app.get("/chofer/me", requireAuth, requireRole("chofer"), async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT a.auto, v.id AS viaje_id, v.fecha_ida, v.tramo, v.estado,
        COALESCE(json_agg(json_build_object('id', r.id,
          'destino', COALESCE(p.localidad, r.destino),
          'direccionDestino', COALESCE(p.direccion, r.direccion_destino),
          'nombrePasajero', r.nombre_pasajero,
          'estadoRecogida', CASE WHEN v.tramo='vuelta' THEN r.estado_recogida_vuelta ELSE r.estado_recogida END))
          FILTER (WHERE r.id IS NOT NULL), '[]'::json) AS reservas
       FROM asignaciones_chofer a
       LEFT JOIN viajes v ON v.auto = a.auto
       LEFT JOIN reservas r ON (r.viaje_id = v.id OR r.viaje_vuelta_id = v.id)
         AND r.estado_reserva <> 'cancelada'
       LEFT JOIN viaje_paradas p ON p.id = CASE WHEN r.viaje_vuelta_id = v.id THEN r.parada_vuelta_id ELSE r.parada_id END
       WHERE a.usuario_id = $1 AND a.activa = TRUE
       GROUP BY a.auto, v.id ORDER BY v.fecha_ida, v.tramo`,
      [req.auth.user.id]
    );
    res.json(result.rows);
  } catch (error) { next(error); }
});

app.get("/admin/ubicaciones", requireAuth, requireRole("admin"), async (req, res, next) => {
  try {
    const result = await pool.query("SELECT auto, lat, lng, actualizado FROM ubicaciones ORDER BY auto");
    res.json(result.rows);
  } catch (error) { next(error); }
});


app.post("/admin/choferes", requireAuth, requireRole("admin"), requireCsrf, async (req, res, next) => {
  try {
    const { username, password, auto } = req.body || {};
    const vehicle = Number(auto);
    if (typeof username !== "string" || !/^[a-zA-Z0-9_.-]{3,40}$/.test(username) ||
        typeof password !== "string" || password.length < 12 || password.length > 200 ||
        !Number.isInteger(vehicle) || vehicle < 1 || vehicle > 6) {
      return res.status(400).json({ error: "Usuario, contraseña (mínimo 12 caracteres) o vehículo inválidos" });
    }
    const salt = crypto.randomBytes(16).toString("hex");
    const hash = (await scrypt(password, salt, 64)).toString("hex");
    const created = await withTransaction(async (client) => {
      const user = await client.query(
        "INSERT INTO usuarios (username, password_hash, password_salt, rol) VALUES ($1,$2,$3,'chofer') RETURNING id, username, rol",
        [username, hash, salt]
      );
      await client.query("INSERT INTO asignaciones_chofer (usuario_id, auto, activa) VALUES ($1,$2,TRUE)", [user.rows[0].id, vehicle]);
      return user.rows[0];
    });
    res.status(201).json({ user: created, auto: vehicle });
  } catch (error) {
    if (error.code === "23505") return res.status(409).json({ error: "El usuario o el vehículo ya tiene una asignación activa" });
    next(error);
  }
});

app.post("/admin/viajes", requireAuth, requireRole("admin"), requireCsrf, async (req, res, next) => {
  try {
    const { auto, fechaIda, tramo, destino } = req.body || {};
    const vehicle = Number(auto);
    const todayArgentina = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(new Date());
    if (!Number.isInteger(vehicle) || vehicle < 1 || vehicle > 6 ||
        !isIsoDate(fechaIda) || fechaIda < todayArgentina ||
        !["ida", "vuelta"].includes(tramo) ||
        typeof destino !== "string" || !destino.trim() || destino.trim().length > 120) {
      return res.status(400).json({ error: "Datos de salida inválidos. La fecha debe ser real y no anterior a hoy." });
    }
    const result = await pool.query(
      `INSERT INTO viajes (auto, fecha_ida, tramo, destino)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (auto, fecha_ida, tramo) DO NOTHING
       RETURNING id, auto, fecha_ida AS "fechaIda", tramo, destino, estado`,
      [vehicle, fechaIda, tramo, destino.trim()]
    );
    if (!result.rowCount) return res.status(409).json({ error: "Ya existe una salida para ese vehículo, fecha y tramo. No se modificó la salida existente." });
    res.status(201).json(result.rows[0]);
  } catch (error) { next(error); }
});

app.post("/admin/viajes/:id/paradas", requireAuth, requireRole("admin"), requireCsrf, async (req, res, next) => {
  try {
    const stops = req.body && req.body.paradas;
    if (!Array.isArray(stops) || stops.length < 1 || stops.length > 30) {
      return res.status(400).json({ error: "Se requiere una lista de 1 a 30 paradas" });
    }
    for (const stop of stops) {
      if (!stop || typeof stop.localidad !== "string" || !stop.localidad.trim() ||
          !Number.isInteger(Number(stop.orden)) || Number(stop.orden) < 1 ||
          (stop.lat != null && (!Number.isFinite(Number(stop.lat)) || Number(stop.lat) < -90 || Number(stop.lat) > 90)) ||
          (stop.lng != null && (!Number.isFinite(Number(stop.lng)) || Number(stop.lng) < -180 || Number(stop.lng) > 180))) {
        return res.status(400).json({ error: "Una de las paradas tiene datos inválidos" });
      }
    }
    const result = await withTransaction(async (client) => {
      const trip = await client.query("SELECT id FROM viajes WHERE id=$1 FOR UPDATE", [req.params.id]);
      if (!trip.rowCount) { const error = new Error("Salida no encontrada"); error.status = 404; throw error; }
      const assigned = await client.query(
        "SELECT 1 FROM reservas WHERE viaje_id=$1 OR viaje_vuelta_id=$1 LIMIT 1",
        [req.params.id]
      );
      if (assigned.rowCount) {
        const error = new Error("No se pueden reordenar paradas después de asignar pasajeros. Primero reasigná las reservas."); error.status = 409; throw error;
      }
      await client.query("DELETE FROM viaje_paradas WHERE viaje_id=$1", [req.params.id]);
      const inserted = [];
      for (const stop of [...stops].sort((a,b) => Number(a.orden)-Number(b.orden))) {
        const row = await client.query(
          `INSERT INTO viaje_paradas (viaje_id, orden, localidad, direccion, lat, lng)
           VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, orden, localidad, direccion, lat, lng`,
          [req.params.id, Number(stop.orden), stop.localidad.trim().slice(0,120),
            typeof stop.direccion === "string" ? stop.direccion.trim().slice(0,300) : null,
            stop.lat == null ? null : Number(stop.lat), stop.lng == null ? null : Number(stop.lng)]
        );
        inserted.push(row.rows[0]);
      }
      return inserted;
    });
    res.json({ paradas: result });
  } catch (error) {
    if (error.code === "23505") return res.status(409).json({ error: "Los números de orden de las paradas deben ser únicos" });
    next(error);
  }
});


app.post("/admin/reservas/:id/evaluar-recorrido", requireAuth, requireRole("admin"), requireCsrf, async (req, res, next) => {
  try {
    const { originalCoordinates, proposedCoordinates } = req.body || {};
    // Las coordenadas deben ser explícitas y revisadas por administración.
    const original = validateCoordinates(originalCoordinates);
    const proposed = validateCoordinates(proposedCoordinates);
    const reservation = await pool.query(
      "SELECT id, estado_reserva FROM reservas WHERE id=$1",
      [req.params.id]
    );
    if (!reservation.rowCount || ["cancelada", "finalizada"].includes(reservation.rows[0].estado_reserva)) {
      return res.status(409).json({ error: "La solicitud no está disponible para evaluar un recorrido" });
    }
    const thresholdMinutes = getDetourConsentThreshold(process.env.DETOUR_CONSENT_THRESHOLD_MINUTES);
    if (thresholdMinutes === null) {
      await pool.query("UPDATE reservas SET desvio_estado='revision_manual' WHERE id=$1", [req.params.id]);
      return res.status(503).json({
        error: "El umbral de consentimiento por desvío no está configurado. La solicitud queda en revisión manual y no se enviará ninguna propuesta automática."
      });
    }
    const assessment = await routingClient.assessDetour(original, proposed, thresholdMinutes);
    if (!assessment.requiresPassengerConsent) {
      await pool.query(
        `UPDATE reservas SET recorrido_extendido_minutos=$1, acepta_recorrido_extendido=FALSE,
          desvio_estado='no_requerido', desvio_token_hash=NULL, desvio_token_expira_en=NULL,
          viaje_alternativo_id=NULL, fecha_alternativa_ofrecida=NULL,
          fecha_alternativa_confirmada=FALSE, alternativa_tipo=NULL, parada_alternativa_id=NULL,
          desvio_respuesta_en=NULL WHERE id=$2`,
        [assessment.extraMinutes, req.params.id]
      );
      return res.json({ ...assessment, estado: "no_requerido", mensaje: "El desvío calculado no alcanza el umbral configurado de " + thresholdMinutes + " minutos." });
    }
    const baseUrl = process.env.PUBLIC_BASE_URL;
    if (!baseUrl || !/^https:\/\//i.test(baseUrl)) {
      await pool.query("UPDATE reservas SET desvio_estado='revision_manual' WHERE id=$1", [req.params.id]);
      return res.status(503).json({ error: "Falta configurar la URL HTTPS para solicitar el consentimiento del pasajero. La asignación queda en revisión manual." });
    }
    const token = crypto.randomBytes(32).toString("base64url");
    await pool.query(
      `UPDATE reservas SET recorrido_extendido_minutos=$1, acepta_recorrido_extendido=FALSE,
        desvio_estado='pendiente', desvio_token_hash=$2,
        desvio_token_expira_en=NOW()+INTERVAL '48 hours',
        viaje_alternativo_id=NULL, fecha_alternativa_ofrecida=NULL,
        fecha_alternativa_confirmada=FALSE, alternativa_tipo=NULL, parada_alternativa_id=NULL,
        desvio_respuesta_en=NULL WHERE id=$3`,
      [assessment.extraMinutes, sha256(token), req.params.id]
    );
    res.status(201).json({
      ...assessment,
      estado: "pendiente",
      consentimientoUrl: baseUrl.replace(/\/$/, "") + "/recorrido.html#token=" + encodeURIComponent(token),
      mensaje: "Se requiere aceptación expresa del pasajero antes de asignar este recorrido."
    });
  } catch (error) {
    if (error.code === "ROUTING_NOT_CONFIGURED" || error.code === "ROUTING_PROVIDER_ERROR" ||
        error.code === "ROUTING_INVALID_RESPONSE" || error.name === "AbortError") {
      try { await pool.query("UPDATE reservas SET desvio_estado='revision_manual' WHERE id=$1", [req.params.id]); } catch (_) {}
      return res.status(503).json({ error: "No se pudo verificar el recorrido. La reserva queda en revisión manual; no se estimará un tiempo." });
    }
    if (error.message && /coordenad|puntos|umbral/i.test(error.message)) return res.status(400).json({ error: error.message });
    next(error);
  }
});

app.post("/admin/reservas/:id/confirmar-recorrido-directo", requireAuth, requireRole("admin"), requireCsrf, async (req, res, next) => {
  try {
    const { motivo } = req.body || {};
    if (typeof motivo !== "string" || motivo.trim().length < 20 || motivo.trim().length > 500) {
      return res.status(400).json({ error: "Explicá la revisión del recorrido en 20 a 500 caracteres" });
    }
    const result = await withTransaction(async (client) => {
      const current = await client.query(
        "SELECT id, desvio_estado, estado_reserva, viaje_id, viaje_vuelta_id FROM reservas WHERE id=$1 FOR UPDATE",
        [req.params.id]
      );
      if (!current.rowCount || ["cancelada", "finalizada"].includes(current.rows[0].estado_reserva) ||
          current.rows[0].desvio_estado !== "revision_manual" ||
          current.rows[0].viaje_id || current.rows[0].viaje_vuelta_id) {
        const error = new Error("La solicitud no está disponible para esta revisión manual"); error.status = 409; throw error;
      }
      const updated = await client.query(
        `UPDATE reservas SET desvio_estado='no_requerido', recorrido_extendido_minutos=0,
          acepta_recorrido_extendido=FALSE, desvio_token_hash=NULL, desvio_token_expira_en=NULL,
          viaje_alternativo_id=NULL, fecha_alternativa_ofrecida=NULL,
          fecha_alternativa_confirmada=FALSE, alternativa_tipo=NULL, parada_alternativa_id=NULL,
          desvio_respuesta_en=NULL, desvio_revision_manual_por=$1,
          desvio_revision_manual_en=NOW(), desvio_revision_manual_motivo=$2
         WHERE id=$3 RETURNING id, desvio_estado`,
        [req.auth.user.id, motivo.trim(), req.params.id]
      );
      return updated.rows[0];
    });
    res.json({ ...result, mensaje: "Recorrido revisado manualmente como directo. La asignación y la confirmación siguen pendientes." });
  } catch (error) { next(error); }
});

async function sendRouteConsentDetails(token, res, next) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  try {
    if (typeof token !== "string" || token.length < 32 || token.length > 128) {
      return res.status(400).json({ error: "Enlace de consentimiento inválido" });
    }
    const result = await pool.query(
      `SELECT r.desvio_estado AS estado, r.recorrido_extendido_minutos AS "minutosExtra",
        r.fecha_alternativa_ofrecida AS "fechaAlternativa", r.destino,
        r.alternativa_tipo AS "alternativaTipo", p.localidad AS "destinoAlternativo"
       FROM reservas r LEFT JOIN viaje_paradas p ON p.id=r.parada_alternativa_id
       WHERE r.desvio_token_hash=$1 AND r.desvio_token_expira_en>NOW()
         AND r.desvio_estado IN ('pendiente','alternativa_ofrecida')`,
      [sha256(token)]
    );
    if (!result.rowCount) return res.status(410).json({ error: "El enlace venció o ya fue utilizado" });
    const row = result.rows[0];
    return res.json({
      estado: row.estado,
      destino: row.destino,
      minutosExtra: row.minutosExtra,
      fechaAlternativa: row.fechaAlternativa,
      destinoAlternativo: row.destinoAlternativo,
      alternativaTipo: row.alternativaTipo
    });
  } catch (error) { return next(error); }
}

// GET se conserva temporalmente para enlaces anteriores. Los nuevos enlaces
// usan fragmentos (#token=), y el navegador envía el token en el cuerpo POST.
app.get("/recorridos/consentimiento", (req, res, next) =>
  sendRouteConsentDetails(req.query.token, res, next)
);
app.post("/recorridos/consentimiento/detalle", (req, res, next) =>
  sendRouteConsentDetails(req.body && req.body.token, res, next)
);

app.post("/recorridos/consentimiento", async (req, res, next) => {
  try {
    const { token, aceptar } = req.body || {};
    if (typeof token !== "string" || token.length < 32 || token.length > 128 || typeof aceptar !== "boolean") {
      return res.status(400).json({ error: "Respuesta de consentimiento inválida" });
    }
    const result = await withTransaction(async (client) => {
      const current = await client.query(
        `SELECT id, desvio_estado, alternativa_tipo FROM reservas
         WHERE desvio_token_hash=$1 AND desvio_token_expira_en>NOW()
           AND desvio_estado IN ('pendiente','alternativa_ofrecida') FOR UPDATE`,
        [sha256(token)]
      );
      if (!current.rowCount) {
        const error = new Error("El enlace venció o ya fue utilizado"); error.status = 410; throw error;
      }
      const isAlternative = current.rows[0].desvio_estado === "alternativa_ofrecida";
      const nextState = isAlternative
        ? (aceptar ? "alternativa_confirmada" : "rechazado")
        : (aceptar ? "aceptado" : "rechazado");
      const updated = await client.query(
        `UPDATE reservas SET desvio_estado=$1, acepta_recorrido_extendido=$2,
          fecha_alternativa_confirmada=$3, desvio_token_hash=NULL,
          desvio_token_expira_en=NULL, desvio_respuesta_en=NOW()
         WHERE id=$4 RETURNING desvio_respuesta_en`,
        [nextState, !isAlternative && aceptar, isAlternative && aceptar, current.rows[0].id]
      );
      return {
        estado: nextState,
        alternativaTipo: current.rows[0].alternativa_tipo,
        respondidaEn: updated.rows[0].desvio_respuesta_en
      };
    });
    res.json({
      ok: true,
      estado: result.estado,
      respondidaEn: result.respondidaEn,
      mensaje: result.estado === "aceptado"
        ? "Aceptaste expresamente el recorrido extendido. Administración todavía debe asignar y confirmar el viaje."
        : result.estado === "alternativa_confirmada" && result.alternativaTipo === "descenso"
          ? "Aceptaste bajar en la parada alternativa bajo tu responsabilidad y organizar por tu cuenta el tramo restante. Administración todavía debe asignar y confirmar el viaje."
          : result.estado === "alternativa_confirmada"
            ? "Confirmaste la salida directa alternativa. Administración todavía debe asignarla y confirmar el viaje."
            : "La propuesta fue rechazada. No se asignará ese recorrido; administración deberá ofrecer otra alternativa."
    });
  } catch (error) { next(error); }
});

app.post("/admin/reservas/:id/alternativa-directa", requireAuth, requireRole("admin"), requireCsrf, async (req, res, next) => {
  try {
    const { viajeId, paradaId } = req.body || {};
    if (!Number.isSafeInteger(Number(viajeId)) || Number(viajeId) <= 0 ||
        !Number.isSafeInteger(Number(paradaId)) || Number(paradaId) <= 0) {
      return res.status(400).json({ error: "Indicá una salida directa y su parada de destino" });
    }
    const baseUrl = process.env.PUBLIC_BASE_URL;
    if (!baseUrl || !/^https:\/\//i.test(baseUrl)) {
      return res.status(503).json({ error: "Falta configurar la URL HTTPS para ofrecer la alternativa" });
    }
    const token = crypto.randomBytes(32).toString("base64url");
    const offered = await withTransaction(async (client) => {
      const reservation = await client.query(
        "SELECT id, fecha_ida, destino, desvio_estado, estado_reserva, viaje_id FROM reservas WHERE id=$1 FOR UPDATE",
        [req.params.id]
      );
      if (!reservation.rowCount ||
          ["cancelada", "finalizada"].includes(reservation.rows[0].estado_reserva) ||
          reservation.rows[0].viaje_id ||
          !["rechazado", "alternativa_ofrecida"].includes(reservation.rows[0].desvio_estado)) {
        const error = new Error("La reserva no está esperando una alternativa directa"); error.status = 409; throw error;
      }
      const trip = await client.query(
        `SELECT v.id, v.auto, v.fecha_ida, v.tramo, p.id AS "paradaId", p.localidad
         FROM viajes v JOIN viaje_paradas p ON p.viaje_id=v.id
         WHERE v.id=$1 AND p.id=$2 AND v.tramo='ida' AND v.estado='no_iniciado'
           AND lower(p.localidad)=lower($3) AND v.fecha_ida>$4`,
        [viajeId, paradaId, reservation.rows[0].destino, reservation.rows[0].fecha_ida]
      );
      if (!trip.rowCount) {
        const error = new Error("La salida debe ser futura, directa al destino solicitado y todavía no iniciada"); error.status = 409; throw error;
      }
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1 || ':' || $2::text || ':ida', 0))",
        [trip.rows[0].fecha_ida, trip.rows[0].auto]
      );
      const conflict = await client.query(
        `SELECT 1 FROM reservas other
         JOIN reservas current ON current.id=$1
         WHERE other.id<>current.id AND other.auto=$2 AND other.fecha_ida=$3
           AND other.estado_reserva<>'cancelada'
           AND (
             other.tipo_contratacion='exclusivo' OR current.tipo_contratacion='exclusivo'
             OR (other.tipo_contratacion='butaca' AND current.tipo_contratacion='butaca'
               AND EXISTS (
                 SELECT 1 FROM jsonb_array_elements_text(other.butacas_seleccionadas) a(id)
                 JOIN jsonb_array_elements_text(current.butacas_seleccionadas) b(id) ON a.id=b.id
               ))
           ) LIMIT 1`,
        [req.params.id, trip.rows[0].auto, trip.rows[0].fecha_ida]
      );
      if (conflict.rowCount) {
        const error = new Error("Esa salida directa ya no tiene disponibilidad para las butacas solicitadas"); error.status = 409; throw error;
      }
      await client.query(
        `UPDATE reservas SET desvio_estado='alternativa_ofrecida',
          viaje_alternativo_id=$1, fecha_alternativa_ofrecida=$2,
          fecha_alternativa_confirmada=FALSE, desvio_token_hash=$3,
          desvio_token_expira_en=NOW()+INTERVAL '48 hours',
          desvio_respuesta_en=NULL, alternativa_tipo='directa', parada_alternativa_id=$4
         WHERE id=$5`,
        [trip.rows[0].id, trip.rows[0].fecha_ida, sha256(token), trip.rows[0].paradaId, req.params.id]
      );
      return trip.rows[0];
    });
    res.status(201).json({
      salida: offered,
      consentimientoUrl: baseUrl.replace(/\/$/, "") + "/recorrido.html#token=" + encodeURIComponent(token),
      mensaje: "Alternativa directa ofrecida. No se asignará hasta que el pasajero confirme."
    });
  } catch (error) { next(error); }
});


// Ofrece una parada anterior al destino solicitado. El pasajero debe aceptar expresamente
// y el tramo restante queda fuera del servicio de Puerta Costa.
app.post("/admin/reservas/:id/alternativa-descenso", requireAuth, requireRole("admin"), requireCsrf, async (req, res, next) => {
  try {
    const { viajeId, paradaId } = req.body || {};
    if (!Number.isSafeInteger(Number(viajeId)) || Number(viajeId) <= 0 ||
        !Number.isSafeInteger(Number(paradaId)) || Number(paradaId) <= 0) {
      return res.status(400).json({ error: "Indicá la salida y la parada alternativa" });
    }
    const baseUrl = process.env.PUBLIC_BASE_URL;
    if (!baseUrl || !/^https:\/\//i.test(baseUrl)) {
      return res.status(503).json({ error: "Falta configurar la URL HTTPS para solicitar el consentimiento" });
    }
    const token = crypto.randomBytes(32).toString("base64url");
    const offered = await withTransaction(async (client) => {
      const reservation = await client.query(
        "SELECT id, fecha_ida, fecha_vuelta, destino, tipo_contratacion, butacas_seleccionadas, estado_reserva, desvio_estado, viaje_id FROM reservas WHERE id=$1 FOR UPDATE",
        [req.params.id]
      );
      const r = reservation.rows[0];
      if (!reservation.rowCount || ["cancelada", "finalizada"].includes(r.estado_reserva) ||
          r.viaje_id || r.fecha_vuelta ||
          !["revision_manual", "rechazado", "alternativa_ofrecida"].includes(r.desvio_estado)) {
        const error = new Error("El descenso alternativo sólo puede ofrecerse para una solicitud abierta de ida sin retorno contratado ni tramo asignado"); error.status = 409; throw error;
      }
      const trip = await client.query(
        `SELECT v.id, v.auto, v.fecha_ida, v.tramo, p.id AS "paradaId", p.localidad
         FROM viajes v JOIN viaje_paradas p ON p.viaje_id=v.id
         WHERE v.id=$1 AND p.id=$2 AND v.tramo='ida' AND v.estado='no_iniciado'
           AND v.fecha_ida=$3 AND lower(p.localidad)<>lower($4)
           AND NOT EXISTS (
             SELECT 1 FROM viaje_paradas exacta
             WHERE exacta.viaje_id=v.id AND lower(exacta.localidad)=lower($4)
           )`,
        [viajeId, paradaId, r.fecha_ida, r.destino]
      );
      if (!trip.rowCount) {
        const error = new Error("La salida debe ser del mismo día, no debe llegar al destino solicitado y la parada elegida debe pertenecer a esa salida"); error.status = 409; throw error;
      }
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1 || ':' || $2::text || ':ida', 0))",
        [trip.rows[0].fecha_ida, trip.rows[0].auto]
      );
      const conflict = await client.query(
        `SELECT 1 FROM reservas other
         JOIN reservas current ON current.id=$1
         WHERE other.id<>current.id AND other.auto=$2 AND other.fecha_ida=$3
           AND other.estado_reserva<>'cancelada'
           AND (
             other.tipo_contratacion='exclusivo' OR current.tipo_contratacion='exclusivo'
             OR (other.tipo_contratacion='butaca' AND current.tipo_contratacion='butaca'
               AND EXISTS (
                 SELECT 1 FROM jsonb_array_elements_text(other.butacas_seleccionadas) a(id)
                 JOIN jsonb_array_elements_text(current.butacas_seleccionadas) b(id) ON a.id=b.id
               ))
           ) LIMIT 1`,
        [req.params.id, trip.rows[0].auto, trip.rows[0].fecha_ida]
      );
      if (conflict.rowCount) {
        const error = new Error("Esa salida no tiene disponibilidad para las butacas solicitadas"); error.status = 409; throw error;
      }
      await client.query(
        `UPDATE reservas SET desvio_estado='alternativa_ofrecida',
          viaje_alternativo_id=$1, fecha_alternativa_ofrecida=$2,
          fecha_alternativa_confirmada=FALSE, desvio_token_hash=$3,
          desvio_token_expira_en=NOW()+INTERVAL '48 hours',
          desvio_respuesta_en=NULL, alternativa_tipo='descenso', parada_alternativa_id=$4
         WHERE id=$5`,
        [trip.rows[0].id, trip.rows[0].fecha_ida, sha256(token), trip.rows[0].paradaId, req.params.id]
      );
      return { ...trip.rows[0], destinoSolicitado: r.destino };
    });
    res.status(201).json({
      salida: offered,
      destinoSolicitado: offered.destinoSolicitado,
      destinoAlternativo: offered.localidad,
      consentimientoUrl: baseUrl.replace(/\/$/, "") + "/recorrido.html#token=" + encodeURIComponent(token),
      mensaje: "Se ofreció una parada alternativa. No se asignará hasta que el pasajero acepte expresamente y comprenda que el tramo restante no está incluido ni garantizado."
    });
  } catch (error) { next(error); }
});

app.patch("/admin/reservas/:id/asignacion", requireAuth, requireRole("admin"), requireCsrf, async (req, res, next) => {
  try {
    const { viajeId, tramo, paradaId } = req.body || {};
    if (!Number.isSafeInteger(Number(viajeId)) || Number(viajeId) <= 0 ||
        !["ida", "vuelta"].includes(tramo) ||
        !Number.isSafeInteger(Number(paradaId)) || Number(paradaId) <= 0) {
      return res.status(400).json({ error: "Salida, tramo y parada son obligatorios" });
    }
    const result = await pool.query(
      `UPDATE reservas r
       SET viaje_id=CASE WHEN $3='ida' THEN v.id ELSE r.viaje_id END,
           auto=CASE WHEN $3='ida' THEN v.auto ELSE r.auto END,
           parada_id=CASE WHEN $3='ida' THEN p.id ELSE r.parada_id END,
           viaje_vuelta_id=CASE WHEN $3='vuelta' THEN v.id ELSE r.viaje_vuelta_id END,
           auto_vuelta=CASE WHEN $3='vuelta' THEN v.auto ELSE r.auto_vuelta END,
           parada_vuelta_id=CASE WHEN $3='vuelta' THEN p.id ELSE r.parada_vuelta_id END,
           estado_reserva='pendiente_confirmacion'
       FROM viajes v JOIN viaje_paradas p ON p.viaje_id=v.id AND p.id=$4
       WHERE r.id=$1 AND v.id=$2 AND v.estado='no_iniciado'
         AND r.estado_reserva IN ('solicitud','pendiente_confirmacion')
         AND (($3='ida' AND r.viaje_id IS NULL) OR ($3='vuelta' AND r.viaje_vuelta_id IS NULL))
         AND r.desvio_estado NOT IN ('pendiente','rechazado','alternativa_ofrecida','revision_manual')
         AND (
           ($3='ida' AND (
             (r.desvio_estado='alternativa_confirmada' AND r.fecha_alternativa_confirmada=TRUE
               AND r.viaje_alternativo_id=v.id AND r.fecha_alternativa_ofrecida=v.fecha_ida
               AND (
                 (r.alternativa_tipo='directa' AND lower(p.localidad)=lower(r.destino))
                 OR (r.alternativa_tipo='descenso' AND r.parada_alternativa_id=p.id)
               ))
             OR (r.desvio_estado<>'alternativa_confirmada' AND r.alternativa_tipo IS NULL
               AND r.fecha_ida=v.fecha_ida AND lower(p.localidad)=lower(r.destino))
           ))
           OR ($3='vuelta' AND COALESCE(r.fecha_vuelta,r.fecha_ida)=v.fecha_ida AND lower(p.localidad)=lower(r.destino))
         )
       RETURNING r.id, r.auto, r.auto_vuelta, r.viaje_id, r.viaje_vuelta_id,
                 r.parada_id, r.parada_vuelta_id, r.estado_reserva`,
      [req.params.id, viajeId, tramo, paradaId]
    );
    if (!result.rowCount) return res.status(409).json({ error: "La salida, fecha o parada no coincide con el destino de la solicitud" });
    res.json(result.rows[0]);
  } catch (error) { next(error); }
});

app.post("/chofer/viajes/:id/estado", requireAuth, requireRole("chofer"), requireCsrf, async (req, res, next) => {
  try {
    const { estado } = req.body || {};
    if (!["en_curso", "finalizado"].includes(estado)) return res.status(400).json({ error: "Estado inválido" });
    const result = await withTransaction(async (client) => {
      const trip = await client.query(
        `SELECT v.id, v.auto, v.estado FROM viajes v
         JOIN asignaciones_chofer a ON a.auto=v.auto AND a.activa=TRUE AND a.usuario_id=$1
         WHERE v.id=$2 FOR UPDATE OF v`,
        [req.auth.user.id, req.params.id]
      );
      if (!trip.rowCount) { const error = new Error("Salida no asignada a este chofer"); error.status = 403; throw error; }
      if ((estado === "en_curso" && trip.rows[0].estado !== "no_iniciado") || (estado === "finalizado" && trip.rows[0].estado !== "en_curso")) {
        const error = new Error("Transición de estado no permitida para esta salida"); error.status = 409; throw error;
      }
      if (estado === "en_curso") {
        const pending = await client.query(
          "SELECT COUNT(*)::int AS total FROM reservas WHERE (viaje_id=$1 OR viaje_vuelta_id=$1) AND estado_reserva NOT IN ('confirmada','cancelada')",
          [req.params.id]
        );
        if (pending.rows[0].total > 0) {
          const error = new Error("La salida tiene solicitudes o pagos pendientes; administración debe confirmarlas antes de iniciar"); error.status = 409; throw error;
        }
      }
      const updated = await client.query(
        "UPDATE viajes SET estado=$1, hora_inicio=CASE WHEN $1='en_curso' THEN NOW()::text ELSE hora_inicio END, hora_fin=CASE WHEN $1='finalizado' THEN NOW()::text ELSE hora_fin END WHERE id=$2 RETURNING id, estado",
        [estado, req.params.id]
      );
      if (estado === "finalizado") {
        await client.query(
          `UPDATE reservas r SET estado_reserva='finalizada'
           WHERE r.estado_reserva='confirmada'
             AND (r.viaje_id=$1 OR r.viaje_vuelta_id=$1)
             AND (r.fecha_vuelta IS NULL OR r.viaje_vuelta_id IS NOT NULL)
             AND (r.viaje_id IS NULL OR EXISTS (SELECT 1 FROM viajes vi WHERE vi.id=r.viaje_id AND vi.estado='finalizado'))
             AND (r.viaje_vuelta_id IS NULL OR EXISTS (SELECT 1 FROM viajes vv WHERE vv.id=r.viaje_vuelta_id AND vv.estado='finalizado'))`,
          [req.params.id]
        );
      }
      return updated.rows[0];
    });
    res.json(result);
  } catch (error) { next(error); }
});

app.post("/chofer/reservas/:id/recoger", requireAuth, requireRole("chofer"), requireCsrf, async (req, res, next) => {
  try {
    const { viajeId } = req.body || {};
    if (!Number.isSafeInteger(Number(viajeId)) || Number(viajeId) <= 0) {
      return res.status(400).json({ error: "Falta identificar la salida" });
    }
    const result = await pool.query(
      `UPDATE reservas r
       SET estado_recogida=CASE WHEN v.tramo='ida' THEN 'recogido' ELSE r.estado_recogida END,
           hora_recogida=CASE WHEN v.tramo='ida' THEN NOW()::text ELSE r.hora_recogida END,
           estado_recogida_vuelta=CASE WHEN v.tramo='vuelta' THEN 'recogido' ELSE r.estado_recogida_vuelta END,
           hora_recogida_vuelta=CASE WHEN v.tramo='vuelta' THEN NOW()::text ELSE r.hora_recogida_vuelta END
       FROM viajes v JOIN asignaciones_chofer a ON a.auto=v.auto AND a.activa=TRUE AND a.usuario_id=$3
       WHERE r.id=$1 AND r.estado_reserva='confirmada' AND v.id=$2 AND v.estado='en_curso' AND (r.viaje_id=v.id OR r.viaje_vuelta_id=v.id)
       RETURNING r.id, r.estado_recogida, r.estado_recogida_vuelta`,
      [req.params.id, viajeId, req.auth.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: "Reserva no encontrada o no asignada a esta salida" });
    res.json(result.rows[0]);
  } catch (error) { next(error); }
});

app.post("/chofer/ubicacion", requireAuth, requireRole("chofer"), requireCsrf, async (req, res, next) => {
  try {
    const { auto, lat, lng } = req.body || {};
    const vehicle = Number(auto);
    if (!Number.isInteger(vehicle) || vehicle < 1 || vehicle > 6 ||
        !Number.isFinite(Number(lat)) || Number(lat) < -90 || Number(lat) > 90 ||
        !Number.isFinite(Number(lng)) || Number(lng) < -180 || Number(lng) > 180) {
      return res.status(400).json({ error: "Vehículo o coordenadas inválidas" });
    }
    const assigned = await pool.query(
      "SELECT 1 FROM asignaciones_chofer WHERE usuario_id=$1 AND auto=$2 AND activa=TRUE",
      [req.auth.user.id, vehicle]
    );
    if (!assigned.rowCount) return res.status(403).json({ error: "Ese vehículo no está asignado a tu cuenta" });
    await pool.query(
      `INSERT INTO ubicaciones (auto, lat, lng, actualizado) VALUES ($1,$2,$3,NOW()::text)
       ON CONFLICT (auto) DO UPDATE SET lat=EXCLUDED.lat, lng=EXCLUDED.lng, actualizado=EXCLUDED.actualizado`,
      [vehicle, Number(lat), Number(lng)]
    );
    res.json({ ok: true });
  } catch (error) { next(error); }
});


function cleanPublicReviewText(value) {
  return String(value || "")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[dato privado]")
    .replace(/(?:\+?\d[\d ()-]{7,}\d)/g, "[dato privado]")
    .slice(0, 2000);
}

app.get("/resenas", async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT puntaje, comentario, nombre_publico AS "nombrePublico",
        respuesta, creada_en AS "creadaEn"
       FROM resenas WHERE estado='publicada' ORDER BY creada_en DESC LIMIT 100`
    );
    res.json(result.rows.map((review) => ({
      ...review,
      nombrePublico: review.nombrePublico ? cleanPublicReviewText(review.nombrePublico).slice(0, 80) : null,
      comentario: cleanPublicReviewText(review.comentario),
      respuesta: cleanPublicReviewText(review.respuesta)
    })));
  } catch (error) { next(error); }
});

app.post("/admin/reservas/:id/invitacion-resena", requireAuth, requireRole("admin"), requireCsrf, async (req, res, next) => {
  try {
    const baseUrl = process.env.PUBLIC_BASE_URL;
    if (!baseUrl || !/^https:\/\//i.test(baseUrl)) {
      return res.status(503).json({ error: "Falta configurar PUBLIC_BASE_URL para generar invitaciones seguras" });
    }
    const token = crypto.randomBytes(32).toString("base64url");
    const result = await withTransaction(async (client) => {
      const reservation = await client.query(
        "SELECT id, estado_reserva FROM reservas WHERE id=$1 FOR UPDATE",
        [req.params.id]
      );
      if (!reservation.rowCount || reservation.rows[0].estado_reserva !== "finalizada") {
        const error = new Error("La invitación sólo se genera para un viaje finalizado"); error.status = 409; throw error;
      }
      const exists = await client.query("SELECT id, usado_en FROM resena_invitaciones WHERE reserva_id=$1 FOR UPDATE", [req.params.id]);
      if (exists.rowCount && exists.rows[0].usado_en) {
        const error = new Error("La invitación de esta reserva ya fue utilizada"); error.status = 409; throw error;
      }
      if (exists.rowCount) {
        await client.query(
          "UPDATE resena_invitaciones SET token_hash=$1, expira_en=NOW()+INTERVAL '30 days', usado_en=NULL, creado_en=NOW() WHERE id=$2",
          [sha256(token), exists.rows[0].id]
        );
      } else {
        await client.query(
          "INSERT INTO resena_invitaciones (reserva_id, token_hash, expira_en) VALUES ($1,$2,NOW()+INTERVAL '30 days')",
          [req.params.id, sha256(token)]
        );
      }
      return reservation.rows[0].id;
    });
    res.status(201).json({ reservaId: result, invitacion: baseUrl.replace(/\/$/, "") + "/opinar.html#token=" + encodeURIComponent(token) });
  } catch (error) { next(error); }
});

app.post("/resenas", async (req, res, next) => {
  try {
    const { token, puntaje, comentario, nombrePublico } = req.body || {};
    if (typeof token !== "string" || token.length < 32 || token.length > 128 ||
        !Number.isInteger(Number(puntaje)) || Number(puntaje) < 1 || Number(puntaje) > 5 ||
        (comentario != null && (typeof comentario !== "string" || comentario.length > 2000)) ||
        (nombrePublico != null && (typeof nombrePublico !== "string" || nombrePublico.length > 80))) {
      return res.status(400).json({ error: "Datos de reseña inválidos" });
    }
    const created = await withTransaction(async (client) => {
      const invitation = await client.query(
        `SELECT i.id, i.reserva_id, i.usado_en, i.expira_en, r.estado_reserva
         FROM resena_invitaciones i JOIN reservas r ON r.id=i.reserva_id
         WHERE i.token_hash=$1 FOR UPDATE OF i`,
        [sha256(token)]
      );
      if (!invitation.rowCount || invitation.rows[0].usado_en ||
          new Date(invitation.rows[0].expira_en) <= new Date() ||
          invitation.rows[0].estado_reserva !== "finalizada") {
        const error = new Error("La invitación no es válida, venció o ya fue utilizada"); error.status = 410; throw error;
      }
      const reservationId = invitation.rows[0].reserva_id;
      const review = await client.query(
        `INSERT INTO resenas (reserva_id, puntaje, comentario, nombre_publico)
         VALUES ($1,$2,$3,$4) RETURNING id, puntaje, estado`,
        [reservationId, Number(puntaje), comentario ? comentario.trim() : null,
          nombrePublico ? nombrePublico.trim() : null]
      );
      await client.query("UPDATE resena_invitaciones SET usado_en=NOW() WHERE id=$1", [invitation.rows[0].id]);
      await client.query(
        "INSERT INTO resenas_eventos (resena_id, accion, detalle) VALUES ($1,'creada',$2::jsonb)",
        [review.rows[0].id, JSON.stringify({ origen: "invitacion", reservaId: String(reservationId) })]
      );
      return review.rows[0];
    });
    res.status(201).json({ mensaje: "Opinión recibida. Será revisada antes de publicarse.", resena: created });
  } catch (error) {
    if (error.code === "23505") return res.status(409).json({ error: "Esta reserva ya tiene una reseña" });
    next(error);
  }
});

app.get("/admin/resenas", requireAuth, requireRole("admin"), async (req, res, next) => {
  try {
    const states = ["pendiente", "publicada", "rechazada", "oculta"];
    const state = req.query.estado;
    if (state && !states.includes(state)) return res.status(400).json({ error: "Estado de reseña inválido" });
    const result = await pool.query(
      `SELECT r.id, r.reserva_id AS "reservaId", r.puntaje, r.comentario,
        r.nombre_publico AS "nombrePublico", r.estado, r.respuesta,
        r.motivo_interno AS "motivoInterno", r.creada_en AS "creadaEn",
        e.accion AS "ultimaAccion", e.creado_en AS "fechaUltimaAccion"
       FROM resenas r LEFT JOIN LATERAL (
         SELECT accion, creado_en FROM resenas_eventos WHERE resena_id=r.id ORDER BY creado_en DESC LIMIT 1
       ) e ON TRUE
       WHERE ($1::text IS NULL OR r.estado=$1)
       ORDER BY r.creada_en DESC LIMIT 300`,
      [state || null]
    );
    res.json(result.rows);
  } catch (error) { next(error); }
});

app.patch("/admin/resenas/:id/moderacion", requireAuth, requireRole("admin"), requireCsrf, async (req, res, next) => {
  try {
    const { estado, motivo } = req.body || {};
    if (!["publicada", "rechazada", "oculta"].includes(estado)) {
      return res.status(400).json({ error: "Acción de moderación inválida" });
    }
    if (estado === "rechazada" && (typeof motivo !== "string" || !motivo.trim() || motivo.length > 500)) {
      return res.status(400).json({ error: "Para rechazar, indicá un motivo interno" });
    }
    const action = estado === "publicada" ? "aprobada" : estado === "rechazada" ? "rechazada" : "ocultada";
    const result = await withTransaction(async (client) => {
      const updated = await client.query(
        `UPDATE resenas SET estado=$1, motivo_interno=$2, moderada_por=$3,
          moderada_en=NOW(), actualizada_en=NOW()
         WHERE id=$4 RETURNING id, estado`,
        [estado, estado === "rechazada" ? motivo.trim() : null, req.auth.user.id, req.params.id]
      );
      if (!updated.rowCount) { const error = new Error("Reseña no encontrada"); error.status = 404; throw error; }
      await client.query(
        "INSERT INTO resenas_eventos (resena_id, actor_usuario_id, accion, detalle) VALUES ($1,$2,$3,$4::jsonb)",
        [req.params.id, req.auth.user.id, action, JSON.stringify({ motivo: estado === "rechazada" ? motivo.trim() : null })]
      );
      return updated.rows[0];
    });
    res.json(result);
  } catch (error) { next(error); }
});

app.post("/admin/resenas/:id/respuesta", requireAuth, requireRole("admin"), requireCsrf, async (req, res, next) => {
  try {
    const { respuesta } = req.body || {};
    if (typeof respuesta !== "string" || !respuesta.trim() || respuesta.length > 1500) {
      return res.status(400).json({ error: "La respuesta es obligatoria y no puede superar 1500 caracteres" });
    }
    const result = await withTransaction(async (client) => {
      const updated = await client.query(
        `UPDATE resenas SET respuesta=$1, respondida_por=$2, respondida_en=NOW(),
          actualizada_en=NOW() WHERE id=$3 AND estado='publicada' RETURNING id, respuesta`,
        [respuesta.trim(), req.auth.user.id, req.params.id]
      );
      if (!updated.rowCount) { const error = new Error("Sólo se puede responder una reseña publicada"); error.status = 409; throw error; }
      await client.query(
        "INSERT INTO resenas_eventos (resena_id, actor_usuario_id, accion, detalle) VALUES ($1,$2,'respuesta_publicada',$3::jsonb)",
        [req.params.id, req.auth.user.id, JSON.stringify({ respuesta: respuesta.trim() })]
      );
      return updated.rows[0];
    });
    res.json(result);
  } catch (error) { next(error); }
});


app.post("/admin/reservas/:id/solicitar-transferencia", requireAuth, requireRole("admin"), requireCsrf, async (req, res, next) => {
  try {
    const baseUrl = process.env.PUBLIC_BASE_URL;
    if (!baseUrl || !/^https:\/\//i.test(baseUrl)) {
      return res.status(503).json({ error: "Falta configurar PUBLIC_BASE_URL mediante HTTPS" });
    }
    const result = await withTransaction(async (client) => {
      const reservation = await client.query(
        "SELECT id, total, precio_confirmado, estado_reserva, viaje_id, viaje_vuelta_id, fecha_ida, fecha_vuelta FROM reservas WHERE id=$1 FOR UPDATE",
        [req.params.id]
      );
      if (!reservation.rowCount) { const error = new Error("Reserva no encontrada"); error.status = 404; throw error; }
      const r = reservation.rows[0];
      if (!r.total || !r.precio_confirmado || r.estado_reserva !== "pendiente_confirmacion" ||
          (!r.viaje_id && !r.viaje_vuelta_id) || (r.fecha_ida && !r.viaje_id) || (r.fecha_vuelta && !r.viaje_vuelta_id)) {
        const error = new Error("Antes de solicitar la transferencia, asigná la salida y confirmá el precio"); error.status = 409; throw error;
      }
      const amount = Math.round(Number(r.total) * 20) / 100;
      if (!Number.isFinite(amount) || amount <= 0) { const error = new Error("El importe de la seña no es válido"); error.status = 409; throw error; }
      let payment = await client.query(
        `SELECT p.id, p.importe, p.alias_destino FROM pagos p
         WHERE p.reserva_id=$1 AND p.estado='pendiente_revision' AND p.enviado_en IS NULL
         ORDER BY p.creado_en DESC LIMIT 1 FOR UPDATE`,
        [r.id]
      );
      if (!payment.rowCount) {
        payment = await client.query(
          "INSERT INTO pagos (reserva_id, metodo, estado, importe, alias_destino) VALUES ($1,'transferencia','pendiente_revision',$2,'envara2027') RETURNING id, importe, alias_destino",
          [r.id, amount]
        );
      } else {
        payment = await client.query(
          "UPDATE pagos SET importe=$1 WHERE id=$2 RETURNING id, importe, alias_destino",
          [amount, payment.rows[0].id]
        );
      }
      const token = crypto.randomBytes(32).toString("base64url");
      const invitation = await client.query("SELECT id FROM pagos_invitaciones WHERE pago_id=$1 FOR UPDATE", [payment.rows[0].id]);
      if (invitation.rowCount) {
        await client.query(
          "UPDATE pagos_invitaciones SET token_hash=$1, expira_en=NOW()+INTERVAL '48 hours', usado_en=NULL, creado_en=NOW() WHERE id=$2",
          [sha256(token), invitation.rows[0].id]
        );
      } else {
        await client.query(
          "INSERT INTO pagos_invitaciones (pago_id, token_hash, expira_en) VALUES ($1,$2,NOW()+INTERVAL '48 hours')",
          [payment.rows[0].id, sha256(token)]
        );
      }
      await client.query(
        "INSERT INTO pagos_eventos (pago_id, actor_usuario_id, accion, detalle) VALUES ($1,$2,'solicitado',$3::jsonb)",
        [payment.rows[0].id, req.auth.user.id, JSON.stringify({ importe: Number(payment.rows[0].importe), alias: payment.rows[0].alias_destino })]
      );
      return { ...payment.rows[0], token };
    });
    res.status(201).json({
      pagoId: result.id,
      importe: Number(result.importe),
      alias: result.alias_destino,
      venceEn: "48 horas",
      enlace: baseUrl.replace(/\/$/, "") + "/pagar.html#token=" + encodeURIComponent(result.token)
    });
  } catch (error) { next(error); }
});

async function sendPaymentDetails(token, res, next) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  try {
    if (typeof token !== "string" || token.length < 32 || token.length > 128) {
      return res.status(410).json({ error: "El enlace de pago no es válido o venció" });
    }
    const result = await pool.query(
      `SELECT p.importe, p.alias_destino AS alias, r.total AS total_reserva,
        (r.total-p.importe) AS saldo, i.expira_en AS "expiraEn"
       FROM pagos_invitaciones i JOIN pagos p ON p.id=i.pago_id
       JOIN reservas r ON r.id=p.reserva_id
       WHERE i.token_hash=$1 AND i.usado_en IS NULL AND i.expira_en>NOW()
         AND p.estado='pendiente_revision'`,
      [sha256(token)]
    );
    if (!result.rowCount) return res.status(410).json({ error: "El enlace de pago no es válido o venció" });
    // El enlace funciona como credencial temporal: nunca almacenar su respuesta en cachés.
    return res.json(result.rows[0]);
  } catch (error) { return next(error); }
}

// GET se conserva temporalmente para enlaces anteriores. Los nuevos enlaces
// transportan la credencial en el fragmento y luego por un cuerpo POST.
app.get("/pagos/detalle", (req, res, next) =>
  sendPaymentDetails(req.query.token, res, next)
);
app.post("/pagos/detalle", (req, res, next) =>
  sendPaymentDetails(req.body && req.body.token, res, next)
);

app.post("/pagos/comprobante",
  express.raw({ type: ["image/jpeg", "image/png", "application/pdf"], limit: "5mb" }),
  async (req, res, next) => {
    try {
      const token = req.get("x-upload-token");
      const mime = req.get("content-type");
      const bytes = req.body;
      if (!Buffer.isBuffer(bytes) || bytes.length < 1 || bytes.length > 5 * 1024 * 1024) {
        return res.status(400).json({ error: "Adjuntá un archivo de hasta 5 MiB" });
      }
      const validMagic =
        (mime === "application/pdf" && bytes.subarray(0,5).toString() === "%PDF-") ||
        (mime === "image/png" && bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) ||
        (mime === "image/jpeg" && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff);
      if (!validMagic) return res.status(415).json({ error: "El archivo no coincide con un PDF, PNG o JPEG válido" });
      if (typeof token !== "string" || token.length < 32 || token.length > 128) {
        return res.status(410).json({ error: "El enlace de pago no es válido o venció" });
      }
      let rawName = "comprobante";
      try { rawName = decodeURIComponent(req.get("x-file-name") || "comprobante"); } catch (_) {}
      const fileName = rawName.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0,100) || "comprobante";
      const hash = crypto.createHash("sha256").update(bytes).digest("hex");
      const saved = await withTransaction(async (client) => {
        const invitation = await client.query(
          `SELECT i.id, i.usado_en, i.expira_en, p.id AS pago_id, p.estado
           FROM pagos_invitaciones i JOIN pagos p ON p.id=i.pago_id
           WHERE i.token_hash=$1 FOR UPDATE OF i,p`,
          [sha256(token)]
        );
        if (!invitation.rowCount || invitation.rows[0].usado_en ||
            new Date(invitation.rows[0].expira_en) <= new Date() ||
            invitation.rows[0].estado !== "pendiente_revision") {
          const error = new Error("El enlace de pago no es válido, venció o ya fue utilizado"); error.status = 410; throw error;
        }
        const exists = await client.query("SELECT 1 FROM comprobantes WHERE pago_id=$1", [invitation.rows[0].pago_id]);
        if (exists.rowCount) { const error = new Error("Ya se recibió un comprobante para este pago"); error.status = 409; throw error; }
        const receipt = await client.query(
          `INSERT INTO comprobantes (pago_id,nombre_archivo,mime_type,contenido,sha256,tamano_bytes)
           VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
          [invitation.rows[0].pago_id, fileName, mime, bytes, hash, bytes.length]
        );
        await client.query(
          "UPDATE pagos SET comprobante_key=$1, enviado_en=NOW() WHERE id=$2",
          ["db:" + receipt.rows[0].id, invitation.rows[0].pago_id]
        );
        await client.query("UPDATE pagos_invitaciones SET usado_en=NOW() WHERE id=$1", [invitation.rows[0].id]);
        await client.query(
          "INSERT INTO pagos_eventos (pago_id, accion, detalle) VALUES ($1,'comprobante_recibido',$2::jsonb)",
          [invitation.rows[0].pago_id, JSON.stringify({ mime, tamanoBytes: bytes.length, sha256: hash })]
        );
        return invitation.rows[0].pago_id;
      });
      res.status(201).json({ ok: true, pagoId: saved, mensaje: "Comprobante recibido. El pago queda pendiente de verificación administrativa." });
    } catch (error) { next(error); }
  }
);

app.get("/admin/pagos", requireAuth, requireRole("admin"), async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT p.id, p.reserva_id AS "reservaId", p.importe, p.estado, p.alias_destino AS alias,
        p.referencia_transferencia AS referencia, p.enviado_en AS "enviadoEn",
        c.id AS "comprobanteId", c.nombre_archivo AS "nombreArchivo",
        c.mime_type AS "mimeType", c.tamano_bytes AS "tamanoBytes"
       FROM pagos p LEFT JOIN comprobantes c ON c.pago_id=p.id
       ORDER BY p.creado_en DESC LIMIT 300`
    );
    res.json(result.rows);
  } catch (error) { next(error); }
});

app.get("/admin/pagos/:id/comprobante", requireAuth, requireRole("admin"), async (req, res, next) => {
  try {
    const result = await pool.query(
      "SELECT nombre_archivo,mime_type,contenido FROM comprobantes WHERE pago_id=$1",
      [req.params.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: "Comprobante no encontrado" });
    const file = result.rows[0];
    res.setHeader("Content-Type", file.mime_type);
    res.setHeader("Content-Disposition", "attachment; filename=\"" + file.nombre_archivo.replace(/[^a-zA-Z0-9._-]/g,"_") + "\"");
    res.setHeader("Cache-Control", "private, no-store");
    res.send(file.contenido);
  } catch (error) { next(error); }
});

app.post("/admin/pagos/:id/revision", requireAuth, requireRole("admin"), requireCsrf, async (req, res, next) => {
  try {
    const { estado, motivo } = req.body || {};
    if (!["aprobado", "rechazado"].includes(estado) ||
        (estado === "rechazado" && (typeof motivo !== "string" || !motivo.trim() || motivo.length > 500))) {
      return res.status(400).json({ error: "Estado o motivo de revisión inválido" });
    }
    const result = await withTransaction(async (client) => {
      const payment = await client.query(
        "SELECT id, estado, enviado_en FROM pagos WHERE id=$1 FOR UPDATE",
        [req.params.id]
      );
      if (!payment.rowCount || !payment.rows[0].enviado_en) {
        const error = new Error("No hay un comprobante recibido para revisar"); error.status = 409; throw error;
      }
      const receipt = await client.query("SELECT 1 FROM comprobantes WHERE pago_id=$1", [req.params.id]);
      if (!receipt.rowCount) { const error = new Error("No se encontró el archivo del comprobante"); error.status = 409; throw error; }
      if (payment.rows[0].estado !== "pendiente_revision") { const error = new Error("Este pago ya fue revisado"); error.status = 409; throw error; }
      const updated = await client.query(
        "UPDATE pagos SET estado=$1, revisado_por=$2, revisado_en=NOW(), motivo_revision=$3 WHERE id=$4 RETURNING id, reserva_id, estado",
        [estado, req.auth.user.id, estado === "rechazado" ? motivo.trim() : null, req.params.id]
      );
      await client.query(
        "INSERT INTO pagos_eventos (pago_id, actor_usuario_id, accion, detalle) VALUES ($1,$2,$3,$4::jsonb)",
        [req.params.id, req.auth.user.id, estado, JSON.stringify({ motivo: estado === "rechazado" ? motivo.trim() : null })]
      );
      return updated.rows[0];
    });
    res.json({ ...result, mensaje: estado === "aprobado" ? "Pago aprobado. Administración todavía debe confirmar la reserva." : "Pago rechazado; podés emitir una nueva solicitud de transferencia." });
  } catch (error) { next(error); }
});

// Los pagos quedan cerrados hasta completar la carga segura de comprobantes y la revisión humana.
app.post("/crear-pago", (req, res) => res.status(503).json({
  error: "Mercado Pago está deshabilitado. El pago por transferencia se habilitará cuando esté listo el circuito seguro de comprobantes y aprobación."
}));

app.use((error, req, res, next) => {
  console.error("Error API Puerta Costa:", error.message);
  if (res.headersSent) return next(error);
  if (error.type === "entity.too.large") return res.status(413).json({ error: "El comprobante supera el límite de 5 MiB" });
  if (["23P01", "23505", "23514"].includes(error.code)) {
    return res.status(409).json({ error: "La operación entra en conflicto con una reserva o regla de integridad existente" });
  }
  if (error.code === "23503" || error.code === "23502" || error.code === "22P02") {
    return res.status(400).json({ error: "Los datos enviados no cumplen las reglas de la reserva" });
  }
  res.status(error.status || 500).json({
    error: error.status ? error.message : "Error interno del servidor"
  });
});

if (require.main === module) {
  app.listen(PORT, () => console.log("Puerta Costa PostgreSQL escuchando en puerto " + PORT));
}
module.exports = { app, setStaticAssetsBinding };
