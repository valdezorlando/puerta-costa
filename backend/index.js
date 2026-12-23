const express = require("express");
const cors = require("cors");
const fs = require("fs");
const path = require("path");
const { DatabaseSync } = require("node:sqlite");
const { MercadoPagoConfig, Preference } = require("mercadopago");

// ⚠️ REEMPLAZÁ ESTO por tu Access Token real de Mercado Pago (Panel de Developers → Credenciales de prueba)
const MP_ACCESS_TOKEN = process.env.MP_ACCESS_TOKEN;
const client = MP_ACCESS_TOKEN ? new MercadoPagoConfig({ accessToken: MP_ACCESS_TOKEN }) : null;

const CONFIG_COSTOS = {
    precioNafta: { caba: 2059, costa: 2300 },
    precioGNC: { caba: 665, costa: 850 },
    consumoNafta: 9,
    consumoGNC: 11,
    distanciaIdaVuelta: { "costa chica": 620, "costa grande": 850 },
    peajes: { "costa chica": 12000, "costa grande": 18000 }
};

const COMBUSTIBLE_AUTOS = { 1: "gnc", 2: "gnc", 3: "gnc", 4: "nafta", 5: "gnc", 6: "nafta" };

const TELEFONO_CHOFERES = {
    1: "5491173680786", 2: "5491100000002", 3: "5491100000003",
    4: "5491100000004", 5: "5491100000005", 6: "5491100000006"
};

// Reemplazá esto por tu número real de WhatsApp (código de país + número, sin "+" ni espacios)
const TELEFONO_ADMIN = "5491173680786";

const FRANJA_DESTINO = {
    "San Clemente del Tuyú": "costa chica", "Las toninas": "costa chica", "santa teresita": "costa chica",
    "mar del tuyo": "costa chica", "aguas verdes": "costa chica", "San Bernardo": "costa chica",
    "mar de ajo": "costa chica", "Villa Gesell": "costa chica", "Pinamar": "costa chica",
    "Mar Chiquita": "costa grande", "mar de cobo": "costa grande", "Santa Clara Del Mar": "costa grande",
    "mar del plata": "costa grande", "Miramar": "costa grande"
};

function calcularCostoViaje(auto, destino) {
    const franja = FRANJA_DESTINO[destino];
    if (!franja) return null;
    const combustible = COMBUSTIBLE_AUTOS[auto] || "nafta";
    const distancia = CONFIG_COSTOS.distanciaIdaVuelta[franja];
    const peaje = CONFIG_COSTOS.peajes[franja];
    let costoCombustible = 0;
    if (combustible === "nafta") {
        const precioMitad = (CONFIG_COSTOS.precioNafta.caba + CONFIG_COSTOS.precioNafta.costa) / 2;
        costoCombustible = (distancia / 100) * CONFIG_COSTOS.consumoNafta * precioMitad;
    } else {
        const precioMitad = (CONFIG_COSTOS.precioGNC.caba + CONFIG_COSTOS.precioGNC.costa) / 2;
        costoCombustible = (distancia / 100) * CONFIG_COSTOS.consumoGNC * precioMitad;
    }
    return { combustible, distanciaIdaVuelta: distancia, costoCombustible: Math.round(costoCombustible), peajes: peaje, costoTotal: Math.round(costoCombustible) + peaje };
}

const app = express();
app.use(express.json());
app.use(cors());

// Sirve el frontend (index.html, app.js, chofer.html, panel.html, estilo.css, imagenes/)
// que está un nivel arriba de este archivo, en la raíz del proyecto.
app.use(express.static(path.join(__dirname, "..")));

const db = new DatabaseSync(path.join(__dirname, "reservas.db"));

db.exec(`
    CREATE TABLE IF NOT EXISTS reservas (
        id INTEGER PRIMARY KEY,
        creadoEn TEXT,
        auto INTEGER,
        zona TEXT,
        destino TEXT,
        tipoContratacion TEXT,
        cantidadButacas INTEGER,
        butacasSeleccionadas TEXT,
        fechaIda TEXT,
        fechaVuelta TEXT,
        mascota INTEGER,
        total TEXT
    )
`);

const columnasNuevas = [
    "nombrePasajero TEXT", "telefonoPasajero TEXT", "direccionOrigen TEXT", "latOrigen REAL", "lngOrigen REAL",
    "direccionDestino TEXT", "latDestino REAL", "lngDestino REAL",
    "estadoRecogida TEXT DEFAULT 'pendiente'", "horaRecogida TEXT"
];
columnasNuevas.forEach(function(col) {
    try { db.exec("ALTER TABLE reservas ADD COLUMN " + col); } catch (e) { /* ya existe, ignorar */ }
});

db.exec(`
    CREATE TABLE IF NOT EXISTS viajes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        auto INTEGER,
        destino TEXT,
        fechaIda TEXT,
        tramo TEXT,
        estado TEXT DEFAULT 'no_iniciado',
        horaInicio TEXT,
        horaFin TEXT
    )
`);

db.exec(`
    CREATE TABLE IF NOT EXISTS ubicaciones (
        auto INTEGER PRIMARY KEY,
        lat REAL,
        lng REAL,
        actualizado TEXT
    )
`);

function migrarDesdeJSON() {
    const cantidadActual = db.prepare("SELECT COUNT(*) AS c FROM reservas").get().c;
    if (cantidadActual > 0) return;
    let reservasViejas = [];
    try { reservasViejas = JSON.parse(fs.readFileSync(path.join(__dirname, "reservas.json"), "utf8")); } catch (e) { return; }
    if (reservasViejas.length === 0) return;
    const insertar = db.prepare(`
        INSERT INTO reservas (id, creadoEn, auto, zona, destino, tipoContratacion, cantidadButacas, butacasSeleccionadas, fechaIda, fechaVuelta, mascota, total)
        VALUES ($id, $creadoEn, $auto, $zona, $destino, $tipoContratacion, $cantidadButacas, $butacasSeleccionadas, $fechaIda, $fechaVuelta, $mascota, $total)
    `);
    reservasViejas.forEach(function(r, indice) {
        insertar.run({
            $id: r.id || (Date.now() + indice), $creadoEn: r.creadoEn || null, $auto: r.auto || null,
            $zona: r.zona || null, $destino: r.destino || null, $tipoContratacion: r.tipoContratacion || null,
            $cantidadButacas: r.cantidadButacas || 0, $butacasSeleccionadas: JSON.stringify(r.butacasSeleccionadas || []),
            $fechaIda: r.fechaIda || null, $fechaVuelta: r.fechaVuelta || null, $mascota: r.mascota ? 1 : 0, $total: r.total || null
        });
    });
    console.log(`Se migraron ${reservasViejas.length} reservas desde reservas.json.`);
}
migrarDesdeJSON();

const CANTIDAD_AUTOS = 6;

// Un auto solo puede hacer UN destino por día. Si ya tiene reservas para
// otro destino en esa fecha, queda bloqueado, aunque técnicamente le
// queden butacas libres para ESTE destino.
function calcularEstadoAuto(auto, destino, fechaIda) {
    const filas = db.prepare(`SELECT destino, tipoContratacion, butacasSeleccionadas FROM reservas WHERE fechaIda = ? AND auto = ?`).all(fechaIda, auto);

    if (filas.length === 0) {
        return { butacasOcupadas: [], exclusivoOcupado: false, autoComprometidoOtroDestino: false };
    }

    const comprometidoOtroDestino = filas.some(function(f) { return f.destino !== destino; });
    if (comprometidoOtroDestino) {
        return { butacasOcupadas: [], exclusivoOcupado: true, autoComprometidoOtroDestino: true };
    }

    let butacasOcupadas = [];
    let exclusivoOcupado = false;
    filas.forEach(function(r) {
        if (r.tipoContratacion === "exclusivo") exclusivoOcupado = true;
        else if (r.tipoContratacion === "butaca") butacasOcupadas = butacasOcupadas.concat(JSON.parse(r.butacasSeleccionadas || "[]"));
    });
    butacasOcupadas = [...new Set(butacasOcupadas)];
    return { butacasOcupadas, exclusivoOcupado, autoComprometidoOtroDestino: false };
}

function calcularDisponibilidad(destino, fechaIda) {
    for (let auto = 1; auto <= CANTIDAD_AUTOS; auto++) {
        const estado = calcularEstadoAuto(auto, destino, fechaIda);
        if (!estado.exclusivoOcupado && estado.butacasOcupadas.length < 4) {
            return { butacasOcupadas: estado.butacasOcupadas, exclusivoOcupado: false, hayDisponibilidad: true };
        }
    }
    return { butacasOcupadas: [], exclusivoOcupado: true, hayDisponibilidad: false };
}

function buscarAutoParaReserva(destino, fechaIda, tipoContratacion, butacasSeleccionadas) {
    for (let auto = 1; auto <= CANTIDAD_AUTOS; auto++) {
        const estado = calcularEstadoAuto(auto, destino, fechaIda);
        if (tipoContratacion === "exclusivo") {
            if (!estado.exclusivoOcupado && estado.butacasOcupadas.length === 0) return auto;
        } else {
            if (estado.exclusivoOcupado) continue;
            const conflicto = butacasSeleccionadas.some(function(id) { return estado.butacasOcupadas.includes(id); });
            if (!conflicto) return auto;
        }
    }
    return null;
}

function obtenerOcrearViaje(auto, destino, fechaIda, tramo) {
    let viaje = db.prepare(`SELECT * FROM viajes WHERE auto = ? AND destino = ? AND fechaIda = ? AND tramo = ?`).get(auto, destino, fechaIda, tramo);
    if (!viaje) {
        db.prepare(`INSERT INTO viajes (auto, destino, fechaIda, tramo) VALUES (?, ?, ?, ?)`).run(auto, destino, fechaIda, tramo);
        viaje = db.prepare(`SELECT * FROM viajes WHERE auto = ? AND destino = ? AND fechaIda = ? AND tramo = ?`).get(auto, destino, fechaIda, tramo);
    }
    return viaje;
}

app.get("/", function(req, res) {
    res.send("Servidor de Puerta Costa funcionando");
});

app.get("/config", function(req, res) {
    res.send({ telefonoAdmin: TELEFONO_ADMIN, telefonosChoferes: TELEFONO_CHOFERES });
});

app.get("/disponibilidad", function(req, res) {
    const { destino, fechaIda } = req.query;
    if (!destino || !fechaIda) return res.status(400).send({ error: "Se requieren destino y fechaIda" });
    res.send(calcularDisponibilidad(destino, fechaIda));
});

app.get("/flota", function(req, res) {
    const resultado = [];
    for (let auto = 1; auto <= CANTIDAD_AUTOS; auto++) {
        const reservasDelAuto = db.prepare(`SELECT * FROM reservas WHERE auto = ? ORDER BY id ASC`).all(auto);
        let completo = false;
        let destino = null;
        let fechaIda = null;
        if (reservasDelAuto.length > 0) {
            destino = reservasDelAuto[0].destino;
            fechaIda = reservasDelAuto[0].fechaIda;
            const estado = calcularEstadoAuto(auto, destino, fechaIda);
            completo = estado.exclusivoOcupado || estado.butacasOcupadas.length >= 4;
        }
        const costo = destino ? calcularCostoViaje(auto, destino) : null;
        const viajeIda = destino && fechaIda ? db.prepare(`SELECT * FROM viajes WHERE auto=? AND destino=? AND fechaIda=? AND tramo='ida'`).get(auto, destino, fechaIda) : null;
        const viajeVuelta = destino && fechaIda ? db.prepare(`SELECT * FROM viajes WHERE auto=? AND destino=? AND fechaIda=? AND tramo='vuelta'`).get(auto, destino, fechaIda) : null;

        resultado.push({
            auto, combustible: COMBUSTIBLE_AUTOS[auto] || "nafta", telefono: TELEFONO_CHOFERES[auto] || null,
            completo, destino, fechaIda, costoViaje: costo,
            viajeIda: viajeIda || null, viajeVuelta: viajeVuelta || null,
            reservas: reservasDelAuto.map(function(r) {
                return {
                    id: r.id, creadoEn: r.creadoEn, zona: r.zona, tipoContratacion: r.tipoContratacion,
                    butacasSeleccionadas: JSON.parse(r.butacasSeleccionadas || "[]"), fechaIda: r.fechaIda, fechaVuelta: r.fechaVuelta,
                    mascota: !!r.mascota, total: r.total, nombrePasajero: r.nombrePasajero, telefonoPasajero: r.telefonoPasajero,
                    direccionOrigen: r.direccionOrigen, latOrigen: r.latOrigen, lngOrigen: r.lngOrigen,
                    direccionDestino: r.direccionDestino, estadoRecogida: r.estadoRecogida, horaRecogida: r.horaRecogida
                };
            })
        });
    }
    res.send(resultado);
});

app.get("/chofer/:auto", function(req, res) {
    const auto = Number(req.params.auto);
    const reservasDelAuto = db.prepare(`SELECT * FROM reservas WHERE auto = ? ORDER BY id ASC`).all(auto);

    if (reservasDelAuto.length === 0) {
        return res.send({ auto, destino: null, fechaIda: null, fechaVuelta: null, reservas: [], viajeIda: null, viajeVuelta: null });
    }

    const destino = reservasDelAuto[0].destino;
    const fechaIda = reservasDelAuto[0].fechaIda;
    const fechaVuelta = reservasDelAuto[0].fechaVuelta;
    const viajeIda = obtenerOcrearViaje(auto, destino, fechaIda, "ida");
    const viajeVuelta = fechaVuelta ? obtenerOcrearViaje(auto, destino, fechaIda, "vuelta") : null;

    res.send({
        auto, destino, fechaIda, fechaVuelta,
        viajeIda, viajeVuelta,
        reservas: reservasDelAuto.map(function(r) {
            return {
                id: r.id, tipoContratacion: r.tipoContratacion, butacasSeleccionadas: JSON.parse(r.butacasSeleccionadas || "[]"),
                nombrePasajero: r.nombrePasajero || "Pasajero", telefonoPasajero: r.telefonoPasajero || null,
                direccionOrigen: r.direccionOrigen, direccionDestino: r.direccionDestino,
                latOrigen: r.latOrigen, lngOrigen: r.lngOrigen, latDestino: r.latDestino, lngDestino: r.lngDestino,
                mascota: !!r.mascota, estadoRecogida: r.estadoRecogida || "pendiente"
            };
        })
    });
});

app.post("/viajes/iniciar", function(req, res) {
    const { auto, destino, fechaIda, tramo } = req.body;
    const viaje = obtenerOcrearViaje(auto, destino, fechaIda, tramo);
    const ahora = new Date().toISOString();
    db.prepare(`UPDATE viajes SET estado='en_curso', horaInicio=? WHERE id=?`).run(ahora, viaje.id);
    res.send({ mensaje: "Viaje iniciado", horaInicio: ahora });
});

app.post("/viajes/finalizar", function(req, res) {
    const { auto, destino, fechaIda, tramo } = req.body;
    const viaje = obtenerOcrearViaje(auto, destino, fechaIda, tramo);
    const ahora = new Date().toISOString();
    db.prepare(`UPDATE viajes SET estado='finalizado', horaFin=? WHERE id=?`).run(ahora, viaje.id);
    res.send({ mensaje: "Viaje finalizado", horaFin: ahora });
});

app.post("/reservas/:id/recoger", function(req, res) {
    const id = Number(req.params.id);
    const ahora = new Date().toISOString();
    db.prepare(`UPDATE reservas SET estadoRecogida='recogido', horaRecogida=? WHERE id=?`).run(ahora, id);
    res.send({ mensaje: "Pasajero marcado como recogido" });
});

app.get("/viajes", function(req, res) {
    res.send(db.prepare(`SELECT * FROM viajes ORDER BY id DESC`).all());
});

app.post("/ubicacion", function(req, res) {
    const { auto, lat, lng } = req.body;
    if (!auto || lat == null || lng == null) return res.status(400).send({ error: "Faltan datos" });
    const ahora = new Date().toISOString();
    const existe = db.prepare("SELECT auto FROM ubicaciones WHERE auto = ?").get(auto);
    if (existe) {
        db.prepare("UPDATE ubicaciones SET lat=?, lng=?, actualizado=? WHERE auto=?").run(lat, lng, ahora, auto);
    } else {
        db.prepare("INSERT INTO ubicaciones (auto, lat, lng, actualizado) VALUES (?, ?, ?, ?)").run(auto, lat, lng, ahora);
    }
    res.send({ mensaje: "Ubicación actualizada" });
});

app.get("/ubicaciones", function(req, res) {
    res.send(db.prepare("SELECT * FROM ubicaciones").all());
});

app.post("/reservas", function(req, res) {
    const { destino, zona, tipoContratacion, fechaIda, fechaVuelta, butacasSeleccionadas, cantidadButacas, mascota, total, nombrePasajero, telefonoPasajero, direccionOrigen, latOrigen, lngOrigen, direccionDestino, latDestino, lngDestino } = req.body;

    if (!destino || destino === "destino" || !zona || zona === "origen" || !tipoContratacion) {
        return res.status(400).send({ error: "Faltan datos obligatorios: destino, zona y tipo de contratación son requeridos." });
    }

    let autoAsignado = null;
    const seleccion = Array.isArray(butacasSeleccionadas) ? butacasSeleccionadas : [];

    if (fechaIda) {
        autoAsignado = buscarAutoParaReserva(destino, fechaIda, tipoContratacion, seleccion);
        if (autoAsignado === null) {
            return res.status(409).send({ error: "No hay autos disponibles para ese destino y fecha (los " + CANTIDAD_AUTOS + " autos ya están comprometidos)." });
        }
    }

    const id = Date.now();
    const fechaLegible = new Date().toLocaleString("es-AR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

    db.prepare(`
        INSERT INTO reservas (id, creadoEn, auto, zona, destino, tipoContratacion, cantidadButacas, butacasSeleccionadas, fechaIda, fechaVuelta, mascota, total, nombrePasajero, telefonoPasajero, direccionOrigen, latOrigen, lngOrigen, direccionDestino, latDestino, lngDestino)
        VALUES ($id, $creadoEn, $auto, $zona, $destino, $tipoContratacion, $cantidadButacas, $butacasSeleccionadas, $fechaIda, $fechaVuelta, $mascota, $total, $nombrePasajero, $telefonoPasajero, $direccionOrigen, $latOrigen, $lngOrigen, $direccionDestino, $latDestino, $lngDestino)
    `).run({
        $id: id, $creadoEn: fechaLegible, $auto: autoAsignado, $zona: zona, $destino: destino, $tipoContratacion: tipoContratacion,
        $cantidadButacas: cantidadButacas || 0, $butacasSeleccionadas: JSON.stringify(seleccion), $fechaIda: fechaIda || null,
        $fechaVuelta: fechaVuelta || null, $mascota: mascota ? 1 : 0, $total: total || null,
        $nombrePasajero: nombrePasajero || null, $telefonoPasajero: telefonoPasajero || null, $direccionOrigen: direccionOrigen || null,
        $latOrigen: latOrigen || null, $lngOrigen: lngOrigen || null, $direccionDestino: direccionDestino || null,
        $latDestino: latDestino || null, $lngDestino: lngDestino || null
    });

    console.log("Nueva reserva guardada:", { id, destino, auto: autoAsignado });
    res.send({ mensaje: "Reserva guardada con éxito", id, auto: autoAsignado });
});

app.get("/reservas", function(req, res) {
    const filas = db.prepare("SELECT * FROM reservas ORDER BY id DESC").all();
    res.send(filas.map(function(r) {
        return {
            id: r.id, creadoEn: r.creadoEn, auto: r.auto, zona: r.zona, destino: r.destino, tipoContratacion: r.tipoContratacion,
            cantidadButacas: r.cantidadButacas, butacasSeleccionadas: JSON.parse(r.butacasSeleccionadas || "[]"),
            fechaIda: r.fechaIda, fechaVuelta: r.fechaVuelta, mascota: !!r.mascota, total: r.total,
            nombrePasajero: r.nombrePasajero, telefonoPasajero: r.telefonoPasajero,
            direccionOrigen: r.direccionOrigen, direccionDestino: r.direccionDestino
        };
    }));
});

app.delete("/reservas/:id", function(req, res) {
    const id = Number(req.params.id);
    const resultado = db.prepare("DELETE FROM reservas WHERE id = ?").run(id);
    if (resultado.changes === 0) return res.status(404).send({ error: "Reserva no encontrada" });
    console.log(`Reserva ${id} cancelada`);
    res.send({ mensaje: "Reserva cancelada con éxito" });
});

app.post("/crear-pago", async function(req, res) {
    if (!client) {
        return res.status(503).send({ error: "Los pagos online están temporalmente deshabilitados. Contactá a Puerta Costa para conocer el medio de pago disponible." });
    }
    const { monto, referencia } = req.body;
    if (!monto || monto <= 0) return res.status(400).send({ error: "Monto inválido" });

    try {
        const preference = new Preference(client);
        const resultado = await preference.create({
            body: {
                items: [{ title: "Seña reserva Puerta Costa #" + referencia, quantity: 1, unit_price: Number(monto), currency_id: "ARS" }],
                back_urls: {
                    success: "http://127.0.0.1:5500/index.html?pago=exitoso",
                    failure: "http://127.0.0.1:5500/index.html?pago=fallido",
                    pending: "http://127.0.0.1:5500/index.html?pago=pendiente"
                },
                auto_return: "approved",
                external_reference: String(referencia)
            }
        });
        res.send({ init_point: resultado.init_point, sandbox_init_point: resultado.sandbox_init_point });
    } catch (error) {
        console.error("Error creando preferencia de pago:", error);
        res.status(500).send({ error: error.message || "No se pudo generar el link de pago" });
    }
});

const PUERTO = process.env.PORT || 3000;
app.listen(PUERTO, function() {
    console.log("Servidor escuchando en el puerto " + PUERTO);
});