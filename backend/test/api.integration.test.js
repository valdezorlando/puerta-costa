"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

if (!process.env.DATABASE_URL) {
  test("HTTP integration suite requires a PostgreSQL DATABASE_URL", { skip: true }, () => {});
} else {
  process.env.PUBLIC_BASE_URL ||= "https://puerta-costa.test";
  process.env.ORS_API_KEY ||= "ci-only-mock-routing-key";
  const nativeFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async (input, options = {}) => {
    const url = typeof input === "string" ? input : input && input.url;
    if (url && url.startsWith("https://api.heigit.org/openrouteservice/v2/directions/driving-car")) {
      const points = JSON.parse(options.body || "{}").coordinates || [];
      const duration = points.length > 2 ? 3000 : 1800;
      return new Response(JSON.stringify({ routes: [{ summary: { duration, distance: 45000 } }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }
    return nativeFetch(input, options);
  };
  const { app } = require("../server-postgres");
  const { pool } = require("../db");
  let server;
  let base;
  const stagingAuthorization = "Basic " + Buffer.from(
    process.env.STAGING_BASIC_USER + ":" + process.env.STAGING_BASIC_PASSWORD
  ).toString("base64");

  const request = async (path, options = {}) => {
    const headers = {
      Authorization: stagingAuthorization,
      Origin: process.env.PUBLIC_BASE_URL,
      ...(options.headers || {})
    };
    if (options.cookie) headers.Cookie = options.cookie;
    if (options.body !== undefined && !Buffer.isBuffer(options.body)) headers["Content-Type"] = "application/json";
    const response = await fetch(base + path, {
      method: options.method || "GET",
      headers,
      body: options.body === undefined ? undefined : Buffer.isBuffer(options.body) ? options.body : JSON.stringify(options.body)
    });
    return { response, data: await response.json().catch(() => ({})) };
  };
  const futureDate = (days) => {
    // El backend compara fechas con el día calendario de Argentina; el fixture
    // debe usar la misma zona horaria para no fallar alrededor de la medianoche UTC.
    const todayArgentina = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Argentina/Buenos_Aires"
    }).format(new Date());
    const date = new Date(todayArgentina + "T00:00:00.000Z");
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  };
  const authHeaders = (csrf) => ({ "X-CSRF-Token": csrf });
  const tokenFromFragment = (value) => {
    const url = new URL(value);
    assert.equal(url.search, "", "new invitation links must not place tokens in query strings");
    const token = new URLSearchParams(url.hash.slice(1)).get("token");
    assert.match(token || "", /^[A-Za-z0-9_-]{40,}$/);
    return token;
  };

  test("API HTTP: auth/CSRF, reserva, asignación, transferencia, viaje y reseñas", async () => {
    await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", resolve); });
    base = "http://127.0.0.1:" + server.address().port;
    try {
      const publicHealth = await fetch(base + "/health");
      assert.equal(publicHealth.status, 200);
      const lockedAdmin = await fetch(base + "/admin.html");
      assert.equal(lockedAdmin.status, 401);
      assert.match(lockedAdmin.headers.get("www-authenticate") || "", /^Basic realm=/);
      assert.equal(lockedAdmin.headers.get("cache-control"), "no-store");
      assert.equal(lockedAdmin.headers.get("x-powered-by"), null);

      // El servidor sólo debe publicar los recursos explícitamente autorizados.
      const publicIndex = await request("/");
      assert.equal(publicIndex.response.status, 200);
      const publicReviewsWithoutAuth = await fetch(base + "/resenas");
      assert.equal(publicReviewsWithoutAuth.status, 200,
        "la portada debe poder consultar reseñas publicadas sin abrir el panel administrativo");
      assert.deepEqual(await publicReviewsWithoutAuth.json(), []);
      const publicImage = await request("/imagenes/San%20Clemente.jpeg");
      assert.equal(publicImage.response.status, 200);
      for (const privatePath of [
        "/AUDITORIA-SEGURIDAD.md",
        "/ASISTENTE-PUERTA-COSTA.md",
        "/backend/db.js",
        "/backend/migrations/001_initial_schema.sql",
        "/imagenes/about.txt",
        "/imagenes/%2e%2e%2fbackend%2fdb.js",
        "/imagenes/%2e%2e/AUDITORIA-SEGURIDAD.md",
        "/admin%20(1).html"
      ]) {
        const privateFile = await request(privatePath);
        assert.equal(privateFile.response.status, 404, privatePath);
      }

      const originalNodeEnv = process.env.NODE_ENV;
      let health;
      try {
        process.env.NODE_ENV = "production";
        health = await request("/health");
      } finally {
        process.env.NODE_ENV = originalNodeEnv;
      }
      assert.equal(health.response.status, 200);
      assert.equal(health.data.storage, "postgresql");
      assert.equal(health.response.headers.get("x-content-type-options"), "nosniff");
      assert.equal(health.response.headers.get("x-frame-options"), "DENY");
      assert.equal(health.response.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
      assert.equal(health.response.headers.get("permissions-policy"), "geolocation=(self)");
      assert.equal(health.response.headers.get("strict-transport-security"), "max-age=31536000; includeSubDomains");
      assert.equal(health.response.headers.get("x-powered-by"), null);
      assert.equal(health.response.headers.get("content-security-policy"), null,
        "CSP remains Report-Only until browser validation is complete");
      const cspReportOnly = health.response.headers.get("content-security-policy-report-only") || "";
      assert.match(cspReportOnly, /default-src 'self'/);
      assert.match(cspReportOnly, /script-src 'self' https:\/\/unpkg\.com/);
      assert.match(cspReportOnly, /connect-src 'self' https:\/\/nominatim\.openstreetmap\.org/);
      assert.match(cspReportOnly, /img-src .*https:\/\/unpkg\.com/);

      for (const path of ["/admin/reservas", "/admin/flota", "/admin/pagos", "/admin/resenas", "/admin/ubicaciones", "/chofer/me"]) {
        const denied = await request(path);
        assert.equal(denied.response.status, 401, path);
        assert.equal(denied.response.headers.get("cache-control"), "no-store", path);
        assert.equal(denied.response.headers.get("referrer-policy"), "no-referrer", path);
      }
      const privateSession = await request("/auth/session");
      assert.equal(privateSession.response.headers.get("cache-control"), "no-store");
      const malformedSession = await request("/auth/me", { cookie: "pc_session=%ZZ" });
      assert.equal(malformedSession.response.status, 401);

      const bootstrapPage = await request("/bootstrap.html");
      assert.equal(bootstrapPage.response.status, 200);
      assert.equal(bootstrapPage.response.headers.get("cache-control"), "private, no-store");
      assert.equal(bootstrapPage.response.headers.get("referrer-policy"), "no-referrer");

      const badBooking = await request("/reservas", {
        method: "POST",
        body: { destino: "Pinamar", zona: "Constitución", nombrePasajero: "Test", telefonoPasajero: "5491100000000",
          tipoContratacion: "butaca", butacasSeleccionadas: ["a", "a"], fechaIda: futureDate(30) }
      });
      assert.equal(badBooking.response.status, 400);

      const boot = await request("/auth/bootstrap", {
        method: "POST",
        headers: { "X-Bootstrap-Token": process.env.ADMIN_BOOTSTRAP_TOKEN },
        body: { username: "ci-admin", password: "CI-admin-password-strong-2026!" }
      });
      assert.equal(boot.response.status, 201);
      const adminCookie = (boot.response.headers.get("set-cookie") || "").split(";")[0];
      assert.match(adminCookie, /^pc_session=/);
      const adminCsrf = boot.data.csrfToken;
      assert.equal(boot.data.user.rol, "admin");

      const missingAccountLogin = await request("/auth/login", {
        method: "POST",
        body: { username: "no-such-user", password: "Wrong-password-for-timing-test!" }
      });
      const wrongPasswordLogin = await request("/auth/login", {
        method: "POST",
        body: { username: "ci-admin", password: "Wrong-password-for-timing-test!" }
      });
      assert.equal(missingAccountLogin.response.status, 401);
      assert.equal(wrongPasswordLogin.response.status, 401);
      assert.equal(missingAccountLogin.data.error, wrongPasswordLogin.data.error);

      const secondBoot = await request("/auth/bootstrap", {
        method: "POST", headers: { "X-Bootstrap-Token": "invalid" },
        body: { username: "other-admin", password: "Other-admin-password-2026!" }
      });
      assert.equal(secondBoot.response.status, 404);

      const csrfDenied = await request("/admin/viajes", {
        method: "POST", cookie: adminCookie,
        body: { auto: 1, fechaIda: futureDate(30), tramo: "ida", destino: "Pinamar" }
      });
      assert.equal(csrfDenied.response.status, 403);

      const foreignOriginDenied = await request("/admin/viajes", {
        method: "POST", cookie: adminCookie,
        headers: { ...authHeaders(adminCsrf), Origin: "https://attacker.example" },
        body: { auto: 1, fechaIda: futureDate(30), tramo: "ida", destino: "Pinamar" }
      });
      assert.equal(foreignOriginDenied.response.status, 403);

      const missingOriginDenied = await fetch(base + "/admin/viajes", {
        method: "POST",
        headers: {
          Authorization: stagingAuthorization,
          Cookie: adminCookie,
          "Content-Type": "application/json",
          "X-CSRF-Token": adminCsrf
        },
        body: JSON.stringify({ auto: 1, fechaIda: futureDate(30), tramo: "ida", destino: "Pinamar" })
      });
      assert.equal(missingOriginDenied.status, 403);

      const invalidTripDate = await request("/admin/viajes", {
        method: "POST", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { auto: 1, fechaIda: "2026-02-30", tramo: "ida", destino: "Pinamar" }
      });
      assert.equal(invalidTripDate.response.status, 400);
      const pastTripDate = await request("/admin/viajes", {
        method: "POST", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { auto: 1, fechaIda: futureDate(-1), tramo: "ida", destino: "Pinamar" }
      });
      assert.equal(pastTripDate.response.status, 400);

      const tripDate = futureDate(30);
      const trip = await request("/admin/viajes", {
        method: "POST", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { auto: 1, fechaIda: tripDate, tramo: "ida", destino: "Pinamar" }
      });
      assert.equal(trip.response.status, 201);
      const tripId = trip.data.id;
      const duplicateTrip = await request("/admin/viajes", {
        method: "POST", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { auto: 1, fechaIda: tripDate, tramo: "ida", destino: "Villa Gesell" }
      });
      assert.equal(duplicateTrip.response.status, 409, "a repeated vehicle/date/leg must not silently overwrite the existing departure");

      const stops = await request("/admin/viajes/" + tripId + "/paradas", {
        method: "POST", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { paradas: [{ orden: 1, localidad: "Pinamar" }] }
      });
      assert.equal(stops.response.status, 200);
      const stopId = stops.data.paradas[0].id;

      const booking = await request("/reservas", {
        method: "POST",
        body: { destino: "Pinamar", zona: "Constitución", tipoContratacion: "butaca",
          cantidadButacas: 1, butacasSeleccionadas: ["asiento-1"], fechaIda: tripDate,
          mascota: false, nombrePasajero: "Pasajero CI", telefonoPasajero: "5491100000000",
          total: 1, extras: { reposera: true } }
      });
      assert.equal(booking.response.status, 201);
      assert.equal(booking.data.estado, "solicitud");
      assert.match(booking.data.mensaje, /Todavía no está confirmada/);
      const reservationId = booking.data.id;
      const wrongPriceFlag = await request("/admin/reservas/" + reservationId, {
        method: "PATCH", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { precioConfirmado: "false" }
      });
      assert.equal(wrongPriceFlag.response.status, 400, "string false must not be coerced to boolean true");

      const directReview = await request("/admin/reservas/" + reservationId + "/confirmar-recorrido-directo", {
        method: "POST", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { motivo: "Prueba automatizada: se verificó el recorrido directo en el entorno de datos ficticios." }
      });
      assert.equal(directReview.response.status, 200);

      const assignment = await request("/admin/reservas/" + reservationId + "/asignacion", {
        method: "PATCH", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { viajeId: Number(tripId), paradaId: Number(stopId), tramo: "ida" }
      });
      assert.equal(assignment.response.status, 200);
      assert.equal(assignment.data.estado_reserva, "pendiente_confirmacion");

      const duplicate = await request("/admin/reservas/" + reservationId + "/asignacion", {
        method: "PATCH", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { viajeId: Number(tripId), paradaId: Number(stopId), tramo: "ida" }
      });
      assert.equal(duplicate.response.status, 409);

      const prematurePayment = await request("/admin/reservas/" + reservationId + "/solicitar-transferencia", {
        method: "POST", cookie: adminCookie, headers: authHeaders(adminCsrf), body: {}
      });
      assert.equal(prematurePayment.response.status, 409);

      const price = await request("/admin/reservas/" + reservationId, {
        method: "PATCH", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { total: 100000, precioConfirmado: true }
      });
      assert.equal(price.response.status, 200);

      const payment = await request("/admin/reservas/" + reservationId + "/solicitar-transferencia", {
        method: "POST", cookie: adminCookie, headers: authHeaders(adminCsrf), body: {}
      });
      assert.equal(payment.response.status, 201);
      assert.match(payment.response.headers.get("cache-control") || "", /no-store/);
      assert.equal(payment.response.headers.get("referrer-policy"), "no-referrer");
      assert.equal(payment.data.importe, 20000);
      assert.equal(payment.data.alias, "envara2027");
      const paymentToken = tokenFromFragment(payment.data.enlace);
      const tokenPage = await fetch(base + "/pagar.html#token=" + encodeURIComponent(paymentToken), { headers: { Authorization: stagingAuthorization } });
      assert.equal(tokenPage.status, 200);
      assert.equal(tokenPage.headers.get("cache-control"), "private, no-store");
      assert.equal(tokenPage.headers.get("referrer-policy"), "no-referrer");
      const tokenPageHtml = await tokenPage.text();
      assert.match(tokenPageHtml, /name="referrer" content="no-referrer"/);
      for (const page of ["opinar.html", "recorrido.html"]) {
        const tokenPageResponse = await fetch(base + "/" + page + "#token=" + encodeURIComponent(paymentToken), { headers: { Authorization: stagingAuthorization } });
        assert.equal(tokenPageResponse.status, 200);
        assert.equal(tokenPageResponse.headers.get("cache-control"), "private, no-store");
        assert.equal(tokenPageResponse.headers.get("referrer-policy"), "no-referrer");
        assert.match(await tokenPageResponse.text(), /name="referrer" content="no-referrer"/);
      }

      const invalidPaymentToken = await request("/pagos/detalle", { method: "POST", body: { token: "short" } });
      assert.equal(invalidPaymentToken.response.status, 410);
      assert.equal(invalidPaymentToken.response.headers.get("cache-control"), "no-store");
      assert.equal(invalidPaymentToken.response.headers.get("referrer-policy"), "no-referrer");
      const invalidRouteToken = await request("/recorridos/consentimiento/detalle", { method: "POST", body: { token: "x".repeat(40) } });
      assert.equal(invalidRouteToken.response.status, 410);
      assert.equal(invalidRouteToken.response.headers.get("cache-control"), "no-store");
      assert.equal(invalidRouteToken.response.headers.get("referrer-policy"), "no-referrer");

      const details = await request("/pagos/detalle", { method: "POST", body: { token: paymentToken } });
      assert.equal(details.response.status, 200);
      assert.equal(Number(details.data.importe), 20000);
      assert.equal(details.response.headers.get("cache-control"), "no-store");
      assert.equal(details.response.headers.get("referrer-policy"), "no-referrer");
      // Los enlaces antiguos con query siguen funcionando durante la transición.
      const legacyPaymentDetails = await request("/pagos/detalle?token=" + encodeURIComponent(paymentToken));
      assert.equal(legacyPaymentDetails.response.status, 200);

      const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/XioAAAAASUVORK5CYII=", "base64");
      const uploaded = await request("/pagos/comprobante", {
        method: "POST", headers: { "Content-Type": "image/png", "X-Upload-Token": paymentToken, "X-File-Name": "receipt.png" }, body: png
      });
      assert.equal(uploaded.response.status, 201);
      assert.equal(uploaded.response.headers.get("cache-control"), "no-store");
      assert.equal(uploaded.response.headers.get("referrer-policy"), "no-referrer");
      const replay = await request("/pagos/comprobante", {
        method: "POST", headers: { "Content-Type": "image/png", "X-Upload-Token": paymentToken, "X-File-Name": "replay.png" }, body: png
      });
      assert.equal(replay.response.status, 410);

      const mercadoPago = await request("/crear-pago", { method: "POST", body: { total: 1 } });
      assert.equal(mercadoPago.response.status, 503);

      const payments = await request("/admin/pagos", { cookie: adminCookie });
      assert.equal(payments.response.status, 200);
      assert.equal(payments.data.length, 1);
      const paymentId = payments.data[0].id;
      assert.ok(payments.data[0].comprobanteId);
      const download = await request("/admin/pagos/" + paymentId + "/comprobante", { cookie: adminCookie });
      assert.equal(download.response.status, 200);
      assert.equal(download.response.headers.get("cache-control"), "private, no-store");

      const paid = await request("/admin/pagos/" + paymentId + "/revision", {
        method: "POST", cookie: adminCookie, headers: authHeaders(adminCsrf), body: { estado: "aprobado" }
      });
      assert.equal(paid.response.status, 200);
      assert.equal(paid.data.estado, "aprobado");
      const changedPriceAfterDeposit = await request("/admin/reservas/" + reservationId, {
        method: "PATCH", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { total: 100001 }
      });
      assert.equal(changedPriceAfterDeposit.response.status, 409);

      const confirmed = await request("/admin/reservas/" + reservationId, {
        method: "PATCH", cookie: adminCookie, headers: authHeaders(adminCsrf), body: { estado: "confirmada" }
      });
      assert.equal(confirmed.response.status, 200);
      const reverseTransition = await request("/admin/reservas/" + reservationId, {
        method: "PATCH", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { estado: "pendiente_confirmacion" }
      });
      assert.equal(reverseTransition.response.status, 409);
      const paidCancellation = await request("/admin/reservas/" + reservationId, {
        method: "PATCH", cookie: adminCookie, headers: authHeaders(adminCsrf), body: { estado: "cancelada" }
      });
      assert.equal(paidCancellation.response.status, 409, "an approved payment requires a refund record before cancellation");

      const driver = await request("/admin/choferes", {
        method: "POST", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { username: "ci-driver", password: "CI-driver-password-strong-2026!", auto: 1 }
      });
      assert.equal(driver.response.status, 201);
      const driverLogin = await request("/auth/login", {
        method: "POST", body: { username: "ci-driver", password: "CI-driver-password-strong-2026!" }
      });
      assert.equal(driverLogin.response.status, 200);
      const driverCookie = (driverLogin.response.headers.get("set-cookie") || "").split(";")[0];
      const driverCsrf = driverLogin.data.csrfToken;
      const driverForbidden = await request("/admin/reservas", { cookie: driverCookie });
      assert.equal(driverForbidden.response.status, 403);

      const driverTrips = await request("/chofer/me", { cookie: driverCookie });
      assert.equal(driverTrips.response.status, 200);
      assert.ok(driverTrips.data.some((item) => item.auto === 1));

      const started = await request("/chofer/viajes/" + tripId + "/estado", {
        method: "POST", cookie: driverCookie, headers: authHeaders(driverCsrf), body: { estado: "en_curso" }
      });
      assert.equal(started.response.status, 200);
      const pickedUp = await request("/chofer/reservas/" + reservationId + "/recoger", {
        method: "POST", cookie: driverCookie, headers: authHeaders(driverCsrf), body: { viajeId: Number(tripId) }
      });
      assert.equal(pickedUp.response.status, 200);
      const finished = await request("/chofer/viajes/" + tripId + "/estado", {
        method: "POST", cookie: driverCookie, headers: authHeaders(driverCsrf), body: { estado: "finalizado" }
      });
      assert.equal(finished.response.status, 200);

      const invite = await request("/admin/reservas/" + reservationId + "/invitacion-resena", {
        method: "POST", cookie: adminCookie, headers: authHeaders(adminCsrf), body: {}
      });
      assert.equal(invite.response.status, 201);
      const reviewToken = tokenFromFragment(invite.data.invitacion);
      const review = await request("/resenas", {
        method: "POST", body: { token: reviewToken, puntaje: 5, comentario: "Viaje puntual y muy bueno", nombrePublico: "Pasajero 5491100000015" }
      });
      assert.equal(review.response.status, 201);
      assert.equal(review.response.headers.get("cache-control"), "no-store");
      assert.equal(review.response.headers.get("referrer-policy"), "no-referrer");
      assert.equal(review.data.resena.estado, "pendiente");
      const replayedReview = await request("/resenas", {
        method: "POST", body: { token: reviewToken, puntaje: 5, comentario: "Opinión duplicada", nombrePublico: "Pasajero CI" }
      });
      assert.equal(replayedReview.response.status, 410, "review invitation token is single-use");

      const hiddenUntilModeration = await request("/resenas");
      assert.equal(hiddenUntilModeration.response.status, 200);
      assert.equal(hiddenUntilModeration.data.length, 0);
      const pending = await request("/admin/resenas?estado=pendiente", { cookie: adminCookie });
      assert.equal(pending.response.status, 200);
      assert.equal(pending.data.length, 1);
      const reviewId = pending.data[0].id;

      const published = await request("/admin/resenas/" + reviewId + "/moderacion", {
        method: "PATCH", cookie: adminCookie, headers: authHeaders(adminCsrf), body: { estado: "publicada" }
      });
      assert.equal(published.response.status, 200);
      const reply = await request("/admin/resenas/" + reviewId + "/respuesta", {
        method: "POST", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { respuesta: "Gracias por viajar con Puerta Costa." }
      });
      assert.equal(reply.response.status, 200);
      const visible = await request("/resenas");
      assert.equal(visible.response.status, 200);
      assert.equal(visible.data.length, 1);
      assert.equal(visible.data[0].respuesta, "Gracias por viajar con Puerta Costa.");
      assert.equal(visible.data[0].nombrePublico, "Pasajero [dato privado]");

      const returnDate = futureDate(35);
      const roundTripDate = futureDate(31);
      const idaTrip = await request("/admin/viajes", {
        method: "POST", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { auto: 2, fechaIda: roundTripDate, tramo: "ida", destino: "Pinamar" }
      });
      assert.equal(idaTrip.response.status, 201);
      const vueltaTrip = await request("/admin/viajes", {
        method: "POST", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { auto: 3, fechaIda: returnDate, tramo: "vuelta", destino: "Pinamar" }
      });
      assert.equal(vueltaTrip.response.status, 201);

      const idaStop = await request("/admin/viajes/" + idaTrip.data.id + "/paradas", {
        method: "POST", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { paradas: [{ orden: 1, localidad: "Pinamar" }] }
      });
      const vueltaStop = await request("/admin/viajes/" + vueltaTrip.data.id + "/paradas", {
        method: "POST", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { paradas: [{ orden: 1, localidad: "Pinamar" }] }
      });
      assert.equal(idaStop.response.status, 200);
      assert.equal(vueltaStop.response.status, 200);

      const roundTripBooking = await request("/reservas", {
        method: "POST",
        body: { destino: "Pinamar", zona: "Constitución", tipoContratacion: "butaca",
          cantidadButacas: 1, butacasSeleccionadas: ["asiento-2"], fechaIda: roundTripDate,
          fechaVuelta: returnDate, mascota: false, nombrePasajero: "Pasajero Ida y Vuelta CI",
          telefonoPasajero: "5491100000001" }
      });
      assert.equal(roundTripBooking.response.status, 201);
      const roundTripId = roundTripBooking.data.id;
      const roundTripReview = await request("/admin/reservas/" + roundTripId + "/confirmar-recorrido-directo", {
        method: "POST", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { motivo: "Prueba automatizada: revisión directa de la ida y la vuelta." }
      });
      assert.equal(roundTripReview.response.status, 200);

      const idaAssignment = await request("/admin/reservas/" + roundTripId + "/asignacion", {
        method: "PATCH", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { viajeId: Number(idaTrip.data.id), paradaId: Number(idaStop.data.paradas[0].id), tramo: "ida" }
      });
      assert.equal(idaAssignment.response.status, 200);
      const roundTripPrice = await request("/admin/reservas/" + roundTripId, {
        method: "PATCH", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { total: 90000, precioConfirmado: true }
      });
      assert.equal(roundTripPrice.response.status, 200);

      const confirmMissingReturn = await request("/admin/reservas/" + roundTripId, {
        method: "PATCH", cookie: adminCookie, headers: authHeaders(adminCsrf), body: { estado: "confirmada" }
      });
      assert.equal(confirmMissingReturn.response.status, 409);
      const paymentMissingReturn = await request("/admin/reservas/" + roundTripId + "/solicitar-transferencia", {
        method: "POST", cookie: adminCookie, headers: authHeaders(adminCsrf), body: {}
      });
      assert.equal(paymentMissingReturn.response.status, 409);

      const vueltaAssignment = await request("/admin/reservas/" + roundTripId + "/asignacion", {
        method: "PATCH", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { viajeId: Number(vueltaTrip.data.id), paradaId: Number(vueltaStop.data.paradas[0].id), tramo: "vuelta" }
      });
      assert.equal(vueltaAssignment.response.status, 200);
      assert.equal(vueltaAssignment.data.viaje_vuelta_id, String(vueltaTrip.data.id));
      const completeRoundTripPayment = await request("/admin/reservas/" + roundTripId + "/solicitar-transferencia", {
        method: "POST", cookie: adminCookie, headers: authHeaders(adminCsrf), body: {}
      });
      assert.equal(completeRoundTripPayment.response.status, 201);
      assert.equal(completeRoundTripPayment.data.importe, 18000);

      const concurrencyDate = futureDate(42);
      const concurrencyTrip = await request("/admin/viajes", {
        method: "POST", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { auto: 4, fechaIda: concurrencyDate, tramo: "ida", destino: "Pinamar" }
      });
      assert.equal(concurrencyTrip.response.status, 201);
      const concurrencyStops = await request("/admin/viajes/" + concurrencyTrip.data.id + "/paradas", {
        method: "POST", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { paradas: [{ orden: 1, localidad: "Pinamar" }, { orden: 2, localidad: "Villa Gesell" }] }
      });
      assert.equal(concurrencyStops.response.status, 200);

      const createSeatReservation = async (name, phone, destination, seat) => {
        const createdSeat = await request("/reservas", {
          method: "POST",
          body: { destino: destination, zona: "Constitución", tipoContratacion: "butaca",
            cantidadButacas: 1, butacasSeleccionadas: [seat], fechaIda: concurrencyDate,
            mascota: false, nombrePasajero: name, telefonoPasajero: phone }
        });
        assert.equal(createdSeat.response.status, 201);
        const reviewedSeat = await request("/admin/reservas/" + createdSeat.data.id + "/confirmar-recorrido-directo", {
          method: "POST", cookie: adminCookie, headers: authHeaders(adminCsrf),
          body: { motivo: "Prueba automatizada de revisión de recorrido directo." }
        });
        assert.equal(reviewedSeat.response.status, 200);
        return createdSeat.data.id;
      };

      const [parallelA, parallelB] = await Promise.all([
        createSeatReservation("Pasajero paralelo A", "5491100000011", "Pinamar", "asiento-3"),
        createSeatReservation("Pasajero paralelo B", "5491100000012", "Pinamar", "asiento-3")
      ]);
      const parallelAssignments = await Promise.all([parallelA, parallelB].map((id) =>
        request("/admin/reservas/" + id + "/asignacion", {
          method: "PATCH", cookie: adminCookie, headers: authHeaders(adminCsrf),
          body: { viajeId: Number(concurrencyTrip.data.id), paradaId: Number(concurrencyStops.data.paradas[0].id), tramo: "ida" }
        })
      ));
      const parallelStatuses = parallelAssignments.map((item) => item.response.status).sort((a,b) => a-b);
      assert.deepEqual(parallelStatuses, [200, 409], "only one simultaneous booking may receive the same seat");
      const winnerId = parallelAssignments[0].response.status === 200 ? parallelA : parallelB;
      const waitingId = parallelAssignments[0].response.status === 409 ? parallelA : parallelB;

      const canceled = await request("/admin/reservas/" + winnerId, {
        method: "PATCH", cookie: adminCookie, headers: authHeaders(adminCsrf), body: { estado: "cancelada" }
      });
      assert.equal(canceled.response.status, 200);
      const reassigned = await request("/admin/reservas/" + waitingId + "/asignacion", {
        method: "PATCH", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { viajeId: Number(concurrencyTrip.data.id), paradaId: Number(concurrencyStops.data.paradas[0].id), tramo: "ida" }
      });
      assert.equal(reassigned.response.status, 200);
      const reactivation = await request("/admin/reservas/" + winnerId, {
        method: "PATCH", cookie: adminCookie, headers: authHeaders(adminCsrf), body: { estado: "pendiente_confirmacion" }
      });
      assert.equal(reactivation.response.status, 409, "a cancelled booking cannot reclaim a seat already reassigned");

      const exclusiveBooking = await request("/reservas", {
        method: "POST",
        body: { destino: "Pinamar", zona: "Constitución", tipoContratacion: "exclusivo",
          cantidadButacas: 0, butacasSeleccionadas: [], fechaIda: concurrencyDate,
          mascota: false, nombrePasajero: "Pasajero exclusivo CI", telefonoPasajero: "5491100000013" }
      });
      assert.equal(exclusiveBooking.response.status, 201);
      const exclusiveReview = await request("/admin/reservas/" + exclusiveBooking.data.id + "/confirmar-recorrido-directo", {
        method: "POST", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { motivo: "Prueba automatizada de recorrido exclusivo." }
      });
      assert.equal(exclusiveReview.response.status, 200);
      const exclusiveConflict = await request("/admin/reservas/" + exclusiveBooking.data.id + "/asignacion", {
        method: "PATCH", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { viajeId: Number(concurrencyTrip.data.id), paradaId: Number(concurrencyStops.data.paradas[0].id), tramo: "ida" }
      });
      assert.equal(exclusiveConflict.response.status, 409);

      const secondDestination = await createSeatReservation("Pasajero Villa Gesell CI", "5491100000014", "Villa Gesell", "asiento-delantero");
      const otherStopAssignment = await request("/admin/reservas/" + secondDestination + "/asignacion", {
        method: "PATCH", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { viajeId: Number(concurrencyTrip.data.id), paradaId: Number(concurrencyStops.data.paradas[1].id), tramo: "ida" }
      });
      assert.equal(otherStopAssignment.response.status, 200, "different destinations and seats may share the same multi-stop trip");

      const dropDate = futureDate(47);
      const dropTrip = await request("/admin/viajes", {
        method: "POST", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { auto: 5, fechaIda: dropDate, tramo: "ida", destino: "Costa Atlántica" }
      });
      assert.equal(dropTrip.response.status, 201);
      const dropStops = await request("/admin/viajes/" + dropTrip.data.id + "/paradas", {
        method: "POST", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { paradas: [{ orden: 1, localidad: "Mar de Cobo" }, { orden: 2, localidad: "Miramar" }] }
      });
      assert.equal(dropStops.response.status, 200);
      const dropBooking = await request("/reservas", {
        method: "POST",
        body: { destino: "Mar del Plata", zona: "Constitución", tipoContratacion: "butaca",
          cantidadButacas: 1, butacasSeleccionadas: ["asiento-2"], fechaIda: dropDate,
          mascota: false, nombrePasajero: "Pasajero descenso CI", telefonoPasajero: "5491100000030" }
      });
      assert.equal(dropBooking.response.status, 201);
      const dropReservationId = dropBooking.data.id;
      const dropOffer = await request("/admin/reservas/" + dropReservationId + "/alternativa-descenso", {
        method: "POST", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { viajeId: Number(dropTrip.data.id), paradaId: Number(dropStops.data.paradas[0].id) }
      });
      assert.equal(dropOffer.response.status, 201);
      assert.equal(dropOffer.data.destinoSolicitado, "Mar del Plata");
      assert.equal(dropOffer.data.destinoAlternativo, "Mar de Cobo");
      const dropToken = tokenFromFragment(dropOffer.data.consentimientoUrl);
      const dropDetails = await request("/recorridos/consentimiento/detalle", { method: "POST", body: { token: dropToken } });
      assert.equal(dropDetails.response.status, 200);
      assert.equal(dropDetails.data.alternativaTipo, "descenso");
      assert.equal(dropDetails.data.destino, "Mar del Plata");
      assert.equal(dropDetails.data.destinoAlternativo, "Mar de Cobo");
      const legacyDropDetails = await request("/recorridos/consentimiento?token=" + encodeURIComponent(dropToken));
      assert.equal(legacyDropDetails.response.status, 200);
      const acceptDrop = await request("/recorridos/consentimiento", {
        method: "POST", body: { token: dropToken, aceptar: true }
      });
      assert.equal(acceptDrop.response.status, 200);
      assert.match(acceptDrop.data.mensaje, /responsabilidad/);
      assert.ok(acceptDrop.data.respondidaEn);
      assert.ok(Number.isFinite(Date.parse(acceptDrop.data.respondidaEn)));
      const usedDropToken = await request("/recorridos/consentimiento/detalle", { method: "POST", body: { token: dropToken } });
      assert.equal(usedDropToken.response.status, 410);
      const wrongDropStop = await request("/admin/reservas/" + dropReservationId + "/asignacion", {
        method: "PATCH", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { viajeId: Number(dropTrip.data.id), paradaId: Number(dropStops.data.paradas[1].id), tramo: "ida" }
      });
      assert.equal(wrongDropStop.response.status, 409, "the passenger's consent must be tied to one exact stop");
      const acceptedDropAssignment = await request("/admin/reservas/" + dropReservationId + "/asignacion", {
        method: "PATCH", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { viajeId: Number(dropTrip.data.id), paradaId: Number(dropStops.data.paradas[0].id), tramo: "ida" }
      });
      assert.equal(acceptedDropAssignment.response.status, 200);
      const adminDropRow = await request("/admin/reservas", { cookie: adminCookie });
      const storedDrop = adminDropRow.data.find((row) => String(row.id) === String(dropReservationId));
      assert.equal(storedDrop.alternativaTipo, "descenso");
      assert.equal(String(storedDrop.paradaAlternativaId), String(dropStops.data.paradas[0].id));
      assert.ok(storedDrop.desvioRespuestaEn);
      assert.ok(Number.isFinite(Date.parse(storedDrop.desvioRespuestaEn)));

      const detourDate = futureDate(56);
      const detourBooking = await request("/reservas", {
        method: "POST",
        body: { destino: "Mar del Plata", zona: "Constitución", tipoContratacion: "butaca",
          cantidadButacas: 1, butacasSeleccionadas: ["asiento-3"], fechaIda: detourDate,
          mascota: false, nombrePasajero: "Pasajero desvío CI", telefonoPasajero: "5491100000031" }
      });
      assert.equal(detourBooking.response.status, 201);
      const detourReservationId = detourBooking.data.id;
      const evaluated = await request("/admin/reservas/" + detourReservationId + "/evaluar-recorrido", {
        method: "POST", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: {
          originalCoordinates: [[-58.38, -34.60], [-56.86, -37.11]],
          proposedCoordinates: [[-58.38, -34.60], [-57.55, -36.35], [-56.86, -37.11]]
        }
      });
      assert.equal(evaluated.response.status, 201);
      assert.equal(evaluated.data.extraMinutes, 20);
      assert.equal(evaluated.data.requiresPassengerConsent, true);
      const detourToken = tokenFromFragment(evaluated.data.consentimientoUrl);
      const detourDetails = await request("/recorridos/consentimiento/detalle", { method: "POST", body: { token: detourToken } });
      assert.equal(detourDetails.response.status, 200);
      assert.equal(detourDetails.data.estado, "pendiente");
      assert.equal(detourDetails.data.minutosExtra, 20);
      const rejectDetour = await request("/recorridos/consentimiento", {
        method: "POST", body: { token: detourToken, aceptar: false }
      });
      assert.equal(rejectDetour.response.status, 200);
      assert.equal(rejectDetour.data.estado, "rechazado");
      assert.ok(rejectDetour.data.respondidaEn);
      const replayDetour = await request("/recorridos/consentimiento", {
        method: "POST", body: { token: detourToken, aceptar: true }
      });
      assert.equal(replayDetour.response.status, 410);

      const directDate = futureDate(85);
      const directTrip = await request("/admin/viajes", {
        method: "POST", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { auto: 1, fechaIda: directDate, tramo: "ida", destino: "Mar del Plata" }
      });
      assert.equal(directTrip.response.status, 201);
      const directStops = await request("/admin/viajes/" + directTrip.data.id + "/paradas", {
        method: "POST", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { paradas: [{ orden: 1, localidad: "Mar del Plata" }] }
      });
      assert.equal(directStops.response.status, 200);
      const offerDirect = await request("/admin/reservas/" + detourReservationId + "/alternativa-directa", {
        method: "POST", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { viajeId: Number(directTrip.data.id), paradaId: Number(directStops.data.paradas[0].id) }
      });
      assert.equal(offerDirect.response.status, 201);
      const directToken = tokenFromFragment(offerDirect.data.consentimientoUrl);
      const directDetails = await request("/recorridos/consentimiento/detalle", { method: "POST", body: { token: directToken } });
      assert.equal(directDetails.response.status, 200);
      assert.equal(directDetails.data.alternativaTipo, "directa");
      assert.equal(directDetails.data.destinoAlternativo, "Mar del Plata");
      const acceptDirect = await request("/recorridos/consentimiento", {
        method: "POST", body: { token: directToken, aceptar: true }
      });
      assert.equal(acceptDirect.response.status, 200);
      assert.equal(acceptDirect.data.estado, "alternativa_confirmada");
      assert.ok(acceptDirect.data.respondidaEn);
      const assignDirect = await request("/admin/reservas/" + detourReservationId + "/asignacion", {
        method: "PATCH", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { viajeId: Number(directTrip.data.id), paradaId: Number(directStops.data.paradas[0].id), tramo: "ida" }
      });
      assert.equal(assignDirect.response.status, 200);

      const cancelDate = futureDate(50);
      const cancelTrip = await request("/admin/viajes", {
        method: "POST", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { auto: 6, fechaIda: cancelDate, tramo: "ida", destino: "Pinamar" }
      });
      assert.equal(cancelTrip.response.status, 201);
      const cancelStops = await request("/admin/viajes/" + cancelTrip.data.id + "/paradas", {
        method: "POST", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { paradas: [{ orden: 1, localidad: "Pinamar" }] }
      });
      assert.equal(cancelStops.response.status, 200);
      const cancelBooking = await request("/reservas", {
        method: "POST",
        body: { destino: "Pinamar", zona: "Constitución", tipoContratacion: "butaca",
          cantidadButacas: 1, butacasSeleccionadas: ["asiento-1"], fechaIda: cancelDate,
          mascota: false, nombrePasajero: "Pasajero cancelación CI", telefonoPasajero: "5491100000020" }
      });
      assert.equal(cancelBooking.response.status, 201);
      const cancelReservationId = cancelBooking.data.id;
      const cancelReview = await request("/admin/reservas/" + cancelReservationId + "/confirmar-recorrido-directo", {
        method: "POST", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { motivo: "Prueba automatizada de recorrido directo para cancelación." }
      });
      assert.equal(cancelReview.response.status, 200);
      const cancelAssignment = await request("/admin/reservas/" + cancelReservationId + "/asignacion", {
        method: "PATCH", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { viajeId: Number(cancelTrip.data.id), paradaId: Number(cancelStops.data.paradas[0].id), tramo: "ida" }
      });
      assert.equal(cancelAssignment.response.status, 200);
      const cancelPrice = await request("/admin/reservas/" + cancelReservationId, {
        method: "PATCH", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { total: 50000, precioConfirmado: true }
      });
      assert.equal(cancelPrice.response.status, 200);
      const cancelPayment = await request("/admin/reservas/" + cancelReservationId + "/solicitar-transferencia", {
        method: "POST", cookie: adminCookie, headers: authHeaders(adminCsrf), body: {}
      });
      assert.equal(cancelPayment.response.status, 201);
      const canceledPaymentToken = tokenFromFragment(cancelPayment.data.enlace);
      const canceledReservation = await request("/admin/reservas/" + cancelReservationId, {
        method: "PATCH", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { estado: "cancelada" }
      });
      assert.equal(canceledReservation.response.status, 200);
      const revokedPaymentLink = await request("/pagos/detalle", { method: "POST", body: { token: canceledPaymentToken } });
      assert.equal(revokedPaymentLink.response.status, 410);
      const reopenCanceled = await request("/admin/reservas/" + cancelReservationId, {
        method: "PATCH", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { estado: "pendiente_confirmacion" }
      });
      assert.equal(reopenCanceled.response.status, 409);

      const cancelDriver = await request("/admin/choferes", {
        method: "POST", cookie: adminCookie, headers: authHeaders(adminCsrf),
        body: { username: "ci-cancel-driver", password: "CI-cancel-driver-password-strong-2026!", auto: 6 }
      });
      assert.equal(cancelDriver.response.status, 201);
      const cancelDriverLogin = await request("/auth/login", {
        method: "POST", body: { username: "ci-cancel-driver", password: "CI-cancel-driver-password-strong-2026!" }
      });
      assert.equal(cancelDriverLogin.response.status, 200);
      const cancelDriverCookie = (cancelDriverLogin.response.headers.get("set-cookie") || "").split(";")[0];
      const cancelDriverTrips = await request("/chofer/me", { cookie: cancelDriverCookie });
      assert.equal(cancelDriverTrips.response.status, 200);
      const emptyCancelTrip = cancelDriverTrips.data.find((item) => String(item.viaje_id) === String(cancelTrip.data.id));
      assert.ok(emptyCancelTrip);
      assert.equal(emptyCancelTrip.reservas.length, 0, "cancelled passengers must disappear from the driver's itinerary");
      const startEmptyTrip = await request("/chofer/viajes/" + cancelTrip.data.id + "/estado", {
        method: "POST", cookie: cancelDriverCookie,
        headers: authHeaders(cancelDriverLogin.data.csrfToken), body: { estado: "en_curso" }
      });
      assert.equal(startEmptyTrip.response.status, 200, "cancelled reservations must not block the vehicle from starting");
    } finally {
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      await pool.end();
    }
  });
}
