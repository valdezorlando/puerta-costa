"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { isIsoDate, normalizeReservation } = require("../domain");

const valid = {
  destino: "Pinamar",
  zona: "Constitución",
  tipoContratacion: "butaca",
  cantidadButacas: 2,
  butacasSeleccionadas: ["asiento-1", "asiento-2"],
  fechaIda: "2027-01-15",
  fechaVuelta: "2027-01-20",
  mascota: false,
  nombrePasajero: "Pasajero de prueba",
  telefonoPasajero: "5491100000000",
  latOrigen: -34.6,
  lngOrigen: -58.4
};

test("acepta fechas ISO reales y rechaza fechas imposibles", () => {
  assert.equal(isIsoDate("2027-02-28"), true);
  assert.equal(isIsoDate("2027-02-30"), false);
  assert.equal(isIsoDate("15/02/2027"), false);
});

test("normaliza solicitud y no incorpora el total enviado por el navegador", () => {
  const result = normalizeReservation({ ...valid, total: 1 });
  assert.equal(result.destino, "Pinamar");
  assert.equal(result.cantidadButacas, 2);
  assert.equal(Object.hasOwn(result, "total"), false);
});

test("rechaza butacas duplicadas y cantidades manipuladas", () => {
  assert.throws(() => normalizeReservation({ ...valid, butacasSeleccionadas: ["asiento-1", "asiento-1"] }));
  assert.throws(() => normalizeReservation({ ...valid, cantidadButacas: 3 }));
  assert.throws(() => normalizeReservation({ ...valid, butacasSeleccionadas: ["asiento-1", "seat-99"] }));
});

test("rechaza modalidad exclusiva con butacas individuales", () => {
  assert.throws(() => normalizeReservation({ ...valid, tipoContratacion: "exclusivo" }));
});

test("valida coordenadas dentro de rango", () => {
  assert.throws(() => normalizeReservation({ ...valid, latOrigen: 120 }));
});

test("rechaza vuelta anterior a la ida", () => {
  assert.throws(() => normalizeReservation({ ...valid, fechaVuelta: "2027-01-10" }));
});

test("exige una fecha de viaje y rechaza fechas pasadas", () => {
  assert.throws(() => normalizeReservation({ ...valid, fechaIda: null, fechaVuelta: null }));
  assert.throws(() => normalizeReservation({ ...valid, fechaIda: "2020-01-01" }));
});

test("rechaza teléfonos con caracteres no permitidos", () => {
  assert.throws(() => normalizeReservation({ ...valid, telefonoPasajero: "telefono-invalido" }));
});

test("conserva sólo los extras de equipaje permitidos", () => {
  const result = normalizeReservation({ ...valid, extras: { reposera: true, carpa: false, heladerita: "si", maletaAdicional: true } });
  assert.deepEqual(result.extras, { reposera: true, carpa: false, heladerita: true, maletaAdicional: true });
  assert.throws(() => normalizeReservation({ ...valid, extras: { arma: true } }));
});


test("permite omitir el WhatsApp, que el formulario declara opcional", () => {
  const result = normalizeReservation({ ...valid, telefonoPasajero: "" });
  assert.equal(result.telefonoPasajero, null);
  assert.throws(() => normalizeReservation({ ...valid, telefonoPasajero: "telefono-invalido" }));
});
