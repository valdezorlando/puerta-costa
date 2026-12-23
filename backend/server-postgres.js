"use strict";

const express = require("express");
const cors = require("cors");
const crypto = require("node:crypto");
const { promisify } = require("node:util");
const { pool, withTransaction } = require("./db");
const { normalizeReservation } = require("./domain");

const scrypt = promisify(crypto.scrypt);
const app = express();
const PORT = Number(process.env.PORT || 3000);
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const COOKIE_NAME = "pc_session";
const allowedOrigins = new Set((process.env.ALLOWED_ORIGINS || "")
  .split(",").map((value) => value.trim()).filter(Boolean));

app.disable("x-powered-by");
if (process.env.TRUST_PROXY === "true") app.set("trust proxy", 1);
app.use(express.json({ limit: "32kb" }));
app.use(cors({
  credentials: true,
  origin(origin, callback) {
    if (!origin || allowedOrigins.has(origin)) return callback(null, true);
    return callback(new Error("Origen no permitido"));
  }
}));

const limits = new Map();
app.use((req, res, next) => {
  const key = req.ip + ":" + (req.path.startsWith("/auth") ? "auth" : req.path);
  const now = Date.now();
  const entry = limits.get(key) || { start: now, count: 0 };
  if (now - entry.start > 60_000) { entry.start = now; entry.count = 0; }
  entry.count += 1;
  limits.set(key, entry);
  if (entry.count > (req.path.startsWith("/auth") ? 12 : 90)) {
    return res.status(429).json({ error: "Demasiadas solicitudes. Intentá nuevamente en un minuto." });
  }
  if (limits.size > 5000) {
    for (const [entryKey, value] of limits) if (now - value.start > 120_000) limits.delete(entryKey);
  }
  next();
});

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
    if (part.slice(0, index).trim() === name) return decodeURIComponent(part.slice(index + 1).trim());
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
  if (origin && !allowedOrigins.has(origin)) return res.status(403).json({ error: "Origen no permitido" });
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
    const count = await pool.query("SELECT COUNT(*)::int AS total FROM usuarios");
    if (count.rows[0].total !== 0) return res.status(409).json({ error: "El administrador inicial ya fue creado" });
    const salt = crypto.randomBytes(16).toString("hex");
    const hash = (await scrypt(password, salt, 64)).toString("hex");
    const created = await pool.query(
      "INSERT INTO usuarios (username, password_hash, password_salt, rol) VALUES ($1, $2, $3, 'admin') RETURNING id, username, rol",
      [username, hash, salt]
    );
    delete process.env.ADMIN_BOOTSTRAP_TOKEN;
    const csrf = await createSession(created.rows[0], res);
    res.status(201).json({ user: created.rows[0], csrfToken: csrf });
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
    if (!result.rowCount) return res.status(401).json({ error: "Usuario o contraseña incorrectos" });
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
app.post("/auth/logout", requireAuth, requireCsrf, async (req, res, next) => {
  try {
    await pool.query("DELETE FROM sesiones WHERE id = $1", [req.auth.session_id]);
    clearSessionCookie(res);
    res.json({ ok: true });
  } catch (error) { next(error); }
});

app.get("/disponibilidad", (req, res) => {
  res.json({
    requiereRevision: true,
    hayDisponibilidad: null,
    mensaje: "La disponibilidad se confirma al revisar el recorrido, las salidas y las butacas. Esta consulta no bloquea lugares."
  });
});

app.post("/reservas", async (req, res, next) => {
  try {
    const booking = normalizeReservation(req.body);
    const id = (BigInt("0x" + crypto.randomBytes(8).toString("hex")) & ((1n << 62n) - 1n)).toString();
    const created = await pool.query(
      `INSERT INTO reservas
       (id, creado_en, auto, zona, destino, tipo_contratacion, cantidad_butacas,
        butacas_seleccionadas, fecha_ida, fecha_vuelta, mascota, total,
        nombre_pasajero, telefono_pasajero, direccion_origen, lat_origen, lng_origen,
        direccion_destino, lat_destino, lng_destino, estado_reserva, precio_confirmado)
       VALUES ($1, NOW()::text, NULL, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, NULL,
        $10, $11, $12, $13, $14, $15, $16, $17, 'solicitud', FALSE)
       RETURNING id, estado_reserva`,
      [id, booking.zona, booking.destino, booking.tipoContratacion, booking.cantidadButacas,
        JSON.stringify(booking.butacasSeleccionadas), booking.fechaIda, booking.fechaVuelta,
        booking.mascota, booking.nombrePasajero, booking.telefonoPasajero,
        booking.direccionOrigen, booking.latOrigen, booking.lngOrigen,
        booking.direccionDestino, booking.latDestino, booking.lngDestino]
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
        direccion_destino AS "direccionDestino", estado_reserva AS estado,
        precio_confirmado AS "precioConfirmado"
       FROM reservas ORDER BY creado_en DESC NULLS LAST LIMIT 500`
    );
    res.json(result.rows);
  } catch (error) { next(error); }
});

app.patch("/admin/reservas/:id", requireAuth, requireRole("admin"), requireCsrf, async (req, res, next) => {
  try {
    const id = req.params.id;
    const { estado, total, precioConfirmado } = req.body || {};
    const allowed = ["solicitud", "pendiente_confirmacion", "confirmada", "cancelada", "finalizada"];
    if (estado !== undefined && !allowed.includes(estado)) return res.status(400).json({ error: "Estado inválido" });
    if (total !== undefined && (!Number.isFinite(Number(total)) || Number(total) <= 0)) {
      return res.status(400).json({ error: "El precio debe ser mayor que cero" });
    }
    await withTransaction(async (client) => {
      const current = await client.query("SELECT id, total, precio_confirmado FROM reservas WHERE id=$1 FOR UPDATE", [id]);
      if (!current.rowCount) {
        const error = new Error("Reserva no encontrada"); error.status = 404; throw error;
      }
      const nextTotal = total === undefined ? current.rows[0].total : Number(total);
      const nextConfirmed = precioConfirmado === undefined ? current.rows[0].precio_confirmado : Boolean(precioConfirmado);
      if (estado === "confirmada" && (!nextTotal || !nextConfirmed)) {
        const error = new Error("Para confirmar, primero cargá un precio aprobado y marcá precioConfirmado"); error.status = 409; throw error;
      }
      await client.query(
        "UPDATE reservas SET estado_reserva=COALESCE($1, estado_reserva), total=COALESCE($2, total), precio_confirmado=COALESCE($3, precio_confirmado) WHERE id=$4",
        [estado ?? null, total === undefined ? null : Number(total), precioConfirmado === undefined ? null : Boolean(precioConfirmado), id]
      );
    });
    res.json({ ok: true });
  } catch (error) { next(error); }
});

app.get("/admin/flota", requireAuth, requireRole("admin"), async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT v.auto, v.fecha_ida AS "fechaIda", v.tramo, v.estado,
        COUNT(r.id)::int AS pasajeros,
        COALESCE(json_agg(json_build_object('id', r.id, 'destino', r.destino, 'estado', r.estado_reserva))
          FILTER (WHERE r.id IS NOT NULL), '[]'::json) AS reservas
       FROM viajes v LEFT JOIN reservas r ON r.viaje_id = v.id
       GROUP BY v.id ORDER BY v.fecha_ida, v.auto`
    );
    res.json(result.rows);
  } catch (error) { next(error); }
});

app.get("/chofer/me", requireAuth, requireRole("chofer"), async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT a.auto, v.id AS viaje_id, v.fecha_ida, v.tramo, v.estado,
        COALESCE(json_agg(json_build_object('id', r.id, 'destino', r.destino,
          'direccionDestino', r.direccion_destino, 'nombrePasajero', r.nombre_pasajero,
          'estadoRecogida', r.estado_recogida)) FILTER (WHERE r.id IS NOT NULL), '[]'::json) AS reservas
       FROM asignaciones_chofer a
       LEFT JOIN viajes v ON v.auto = a.auto
       LEFT JOIN reservas r ON r.viaje_id = v.id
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
    if (!Number.isInteger(vehicle) || vehicle < 1 || vehicle > 6 ||
        !/^\d{4}-\d{2}-\d{2}$/.test(fechaIda || "") ||
        !["ida", "vuelta"].includes(tramo) ||
        typeof destino !== "string" || !destino.trim() || destino.length > 120) {
      return res.status(400).json({ error: "Datos de salida inválidos" });
    }
    const result = await pool.query(
      `INSERT INTO viajes (auto, fecha_ida, tramo, destino)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (auto, fecha_ida, tramo) DO UPDATE SET destino=EXCLUDED.destino
       RETURNING id, auto, fecha_ida AS "fechaIda", tramo, destino, estado`,
      [vehicle, fechaIda, tramo, destino.trim()]
    );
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

app.patch("/admin/reservas/:id/asignacion", requireAuth, requireRole("admin"), requireCsrf, async (req, res, next) => {
  try {
    const { viajeId } = req.body || {};
    if (!Number.isSafeInteger(Number(viajeId)) || Number(viajeId) <= 0) {
      return res.status(400).json({ error: "Salida inválida" });
    }
    const result = await pool.query(
      `UPDATE reservas r SET viaje_id=v.id, auto=v.auto, estado_reserva='pendiente_confirmacion'
       FROM viajes v WHERE r.id=$1 AND v.id=$2
       RETURNING r.id, r.auto, r.viaje_id, r.estado_reserva`,
      [req.params.id, viajeId]
    );
    if (!result.rowCount) return res.status(404).json({ error: "Reserva o salida no encontrada" });
    res.json(result.rows[0]);
  } catch (error) { next(error); }
});

app.post("/chofer/viajes/:id/estado", requireAuth, requireRole("chofer"), requireCsrf, async (req, res, next) => {
  try {
    const { estado } = req.body || {};
    if (!["en_curso", "finalizado"].includes(estado)) return res.status(400).json({ error: "Estado inválido" });
    const result = await withTransaction(async (client) => {
      const trip = await client.query(
        `SELECT v.id, v.auto FROM viajes v
         JOIN asignaciones_chofer a ON a.auto=v.auto AND a.activa=TRUE AND a.usuario_id=$1
         WHERE v.id=$2 FOR UPDATE OF v`,
        [req.auth.user.id, req.params.id]
      );
      if (!trip.rowCount) { const error = new Error("Salida no asignada a este chofer"); error.status = 403; throw error; }
      const updated = await client.query(
        "UPDATE viajes SET estado=$1, hora_inicio=CASE WHEN $1='en_curso' THEN NOW()::text ELSE hora_inicio END, hora_fin=CASE WHEN $1='finalizado' THEN NOW()::text ELSE hora_fin END WHERE id=$2 RETURNING id, estado",
        [estado, req.params.id]
      );
      if (estado === "finalizado") {
        await client.query("UPDATE reservas SET estado_reserva='finalizada' WHERE viaje_id=$1 AND estado_reserva='confirmada'", [req.params.id]);
      }
      return updated.rows[0];
    });
    res.json(result);
  } catch (error) { next(error); }
});

app.post("/chofer/reservas/:id/recoger", requireAuth, requireRole("chofer"), requireCsrf, async (req, res, next) => {
  try {
    const result = await pool.query(
      `UPDATE reservas r SET estado_recogida='recogido', hora_recogida=NOW()::text
       WHERE r.id=$1 AND EXISTS (
         SELECT 1 FROM asignaciones_chofer a
         WHERE a.usuario_id=$2 AND a.auto=r.auto AND a.activa=TRUE
       ) RETURNING r.id, r.estado_recogida`,
      [req.params.id, req.auth.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: "Reserva no encontrada o no asignada a este chofer" });
    res.json(result.rows[0]);
  } catch (error) { next(error); }
});

app.post("/chofer/ubicacion", requireAuth, requireRole("chofer"), requireCsrf, async (req, res, next) => {
  try {
    const { lat, lng } = req.body || {};
    if (!Number.isFinite(Number(lat)) || Number(lat) < -90 || Number(lat) > 90 ||
        !Number.isFinite(Number(lng)) || Number(lng) < -180 || Number(lng) > 180) {
      return res.status(400).json({ error: "Coordenadas inválidas" });
    }
    const assignments = await pool.query(
      "SELECT auto FROM asignaciones_chofer WHERE usuario_id=$1 AND activa=TRUE",
      [req.auth.user.id]
    );
    if (!assignments.rowCount) return res.status(403).json({ error: "No tenés un vehículo asignado" });
    for (const assignment of assignments.rows) {
      await pool.query(
        `INSERT INTO ubicaciones (auto, lat, lng, actualizado) VALUES ($1,$2,$3,NOW()::text)
         ON CONFLICT (auto) DO UPDATE SET lat=EXCLUDED.lat, lng=EXCLUDED.lng, actualizado=EXCLUDED.actualizado`,
        [assignment.auto, Number(lat), Number(lng)]
      );
    }
    res.json({ ok: true });
  } catch (error) { next(error); }
});

// Los pagos quedan cerrados hasta completar la carga segura de comprobantes y la revisión humana.
app.post("/crear-pago", (req, res) => res.status(503).json({
  error: "Mercado Pago está deshabilitado. El pago por transferencia se habilitará cuando esté listo el circuito seguro de comprobantes y aprobación."
}));

app.use((error, req, res, next) => {
  console.error("Error API Puerta Costa:", error.message);
  if (res.headersSent) return next(error);
  res.status(error.status || 500).json({
    error: error.status ? error.message : "Error interno del servidor"
  });
});

if (require.main === module) {
  app.listen(PORT, () => console.log("Puerta Costa PostgreSQL escuchando en puerto " + PORT));
}
module.exports = { app };
