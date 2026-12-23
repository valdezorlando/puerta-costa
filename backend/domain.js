"use strict";

function isIsoDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function optionalCoordinate(value, min, max, field) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max) {
    throw new Error(field + " inválida");
  }
  return number;
}

const ALLOWED_SEAT_IDS = new Set(["asiento-delantero", "asiento-1", "asiento-2", "asiento-3"]);

function normalizeReservation(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Datos de reserva inválidos");
  }
  const text = (value, field, max) => {
    if (typeof value !== "string" || !value.trim() || value.trim().length > max) {
      throw new Error(field + " es obligatorio o supera el límite permitido");
    }
    return value.trim();
  };
  const destino = text(input.destino, "Destino", 120);
  const zona = text(input.zona, "Origen", 120);
  const nombrePasajero = text(input.nombrePasajero, "Nombre", 120);
  const telefonoPasajero = typeof input.telefonoPasajero === "string" ? input.telefonoPasajero.trim() : "";
  if (telefonoPasajero.length > 40 || (telefonoPasajero && !/^[+0-9 ()-]{7,40}$/.test(telefonoPasajero))) {
    throw new Error("Teléfono inválido");
  }
  const tipoContratacion = input.tipoContratacion;
  if (!["butaca", "exclusivo"].includes(tipoContratacion)) {
    throw new Error("Modalidad de contratación inválida");
  }
  const fechaIda = input.fechaIda || null;
  const fechaVuelta = input.fechaVuelta || null;
  if (!fechaIda && !fechaVuelta) throw new Error("Indicá al menos una fecha de viaje");
  if (fechaIda && !isIsoDate(fechaIda)) throw new Error("Fecha de ida inválida");
  if (fechaVuelta && !isIsoDate(fechaVuelta)) throw new Error("Fecha de vuelta inválida");
  const todayArgentina = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(new Date());
  if ((fechaIda && fechaIda < todayArgentina) || (fechaVuelta && fechaVuelta < todayArgentina)) {
    throw new Error("No se pueden solicitar fechas anteriores a hoy");
  }
  if (fechaIda && fechaVuelta && fechaVuelta < fechaIda) {
    throw new Error("La fecha de vuelta no puede ser anterior a la ida");
  }
  const seats = input.butacasSeleccionadas === undefined ? [] : input.butacasSeleccionadas;
  if (!Array.isArray(seats) || seats.length > 3 ||
      seats.some((seat) => typeof seat !== "string" || !ALLOWED_SEAT_IDS.has(seat)) ||
      new Set(seats).size !== seats.length) {
    throw new Error("Selección de butacas inválida");
  }
  if (tipoContratacion === "butaca" && seats.length === 0) {
    throw new Error("Seleccioná al menos una butaca");
  }
  if (tipoContratacion === "exclusivo" && seats.length !== 0) {
    throw new Error("El servicio exclusivo no utiliza selección individual de butacas");
  }
  const cantidadButacas = tipoContratacion === "butaca" ? seats.length : 0;
  if (input.cantidadButacas !== undefined && Number(input.cantidadButacas) !== cantidadButacas) {
    throw new Error("La cantidad de butacas no coincide con la selección");
  }
  const mascota = input.mascota === true || input.mascota === "true" || input.mascota === "si";
  const extrasInput = input.extras === undefined ? {} : input.extras;
  if (!extrasInput || typeof extrasInput !== "object" || Array.isArray(extrasInput) ||
      Object.keys(extrasInput).some((key) => !["reposera", "carpa", "heladerita", "maletaAdicional"].includes(key))) {
    throw new Error("Extras de equipaje inválidos");
  }
  const extras = Object.fromEntries(["reposera", "carpa", "heladerita", "maletaAdicional"].map((key) => [
    key, [true, "true", "si", "on", "1"].includes(extrasInput[key])
  ]));
  return {
    destino, zona, tipoContratacion, cantidadButacas, butacasSeleccionadas: seats,
    fechaIda, fechaVuelta, mascota, extras, nombrePasajero, telefonoPasajero: telefonoPasajero || null,
    direccionOrigen: typeof input.direccionOrigen === "string" ? input.direccionOrigen.trim().slice(0, 300) : null,
    latOrigen: optionalCoordinate(input.latOrigen, -90, 90, "Latitud de origen"),
    lngOrigen: optionalCoordinate(input.lngOrigen, -180, 180, "Longitud de origen"),
    direccionDestino: typeof input.direccionDestino === "string" ? input.direccionDestino.trim().slice(0, 300) : null,
    latDestino: optionalCoordinate(input.latDestino, -90, 90, "Latitud de destino"),
    lngDestino: optionalCoordinate(input.lngDestino, -180, 180, "Longitud de destino")
  };
}

module.exports = { isIsoDate, normalizeReservation };
