const radioButaca = document.getElementById("butaca");
const radioEclusivo = document.getElementById("exclusivo");
const mapaButacas = document.getElementById("mapa-butacas");

radioButaca.addEventListener("change", function() {
    mapaButacas.style.display = "block";
    actualizarDisponibilidad();
});

radioEclusivo.addEventListener("change", function() {
    mapaButacas.style.display = "none";
    actualizarDisponibilidad();
});

const butacas = document.querySelectorAll(".asiento:not(.chofer)");

butacas.forEach(function(butaca) {
    butaca.addEventListener("click", function() {
        if (butaca.classList.contains("ocupado")) return;
        const cantidadSeleccionadas = document.querySelectorAll(".seleccionado").length;
        if (!butaca.classList.contains("seleccionado") && cantidadSeleccionadas >= 3) {
            alert("Solo podés elegir hasta 3 butacas. Para las 4, contratá el auto entero (exclusivo).");
            return;
        }
        butaca.classList.toggle("seleccionado");
        calcularPrecio();
    });
});

const radioIda = document.getElementById("ida");
const radioVuelta = document.getElementById("vuelta");
const radioIdaVuelta = document.getElementById("ida-vuelta");
const campoFechaIda = document.getElementById("campo-fecha-ida");
const campoFechaVuelta = document.getElementById("campo-fecha-vuelta");

function actualizarCamposFecha() {
    if (radioIda.checked) {
        campoFechaIda.style.display = "block";
        campoFechaVuelta.style.display = "none";
    } else if (radioVuelta.checked) {
        campoFechaIda.style.display = "none";
        campoFechaVuelta.style.display = "block";
    } else if (radioIdaVuelta.checked) {
        campoFechaIda.style.display = "block";
        campoFechaVuelta.style.display = "block";
    }
}

radioIda.addEventListener("change", actualizarCamposFecha);
radioVuelta.addEventListener("change", actualizarCamposFecha);
radioIdaVuelta.addEventListener("change", actualizarCamposFecha);

const precioBase = {
    "San Clemente del Tuyú": 70000, "Las toninas": 70000, "santa teresita": 70000, "mar del tuyo": 70000,
    "aguas verdes": 70000, "San Bernardo": 70000, "mar de ajo": 70000, "Villa Gesell": 80000, "Pinamar": 80000,
    "Mar Chiquita": 90000, "mar de cobo": 90000, "Santa Clara Del Mar": 90000, "mar del plata": 90000, "Miramar": 100000
};

const recargoZona = { "origen": 0, "capital federal": 0, "zona norte": 20000, "zona sur": 0, "zona oeste": 15000 };

const checkReposera = document.getElementById("reposera");
const checkCarpa = document.getElementById("carpa");
const checkHeladerita = document.getElementById("heladerita");
const checkMaletaAdicional = document.getElementById("maleta_adicional");
const selectZona = document.getElementById("zona");
const selectDestino = document.getElementById("destino");
const resumenPrecio = document.getElementById("resumen-precio");

window.totalNumerico = 0;

function calcularPrecio() {
    const destino = selectDestino.value;
    const zona = selectZona.value;
    const base = precioBase[destino] || 0;
    const recargo = recargoZona[zona] || 0;
    let total = 0;

    if (radioButaca.checked) {
        const cantidadButacas = document.querySelectorAll(".seleccionado").length;
        total = (base + recargo) * cantidadButacas;
    } else if (radioEclusivo.checked) {
        total = (base + recargo) * 5;
    }

    if (checkReposera.checked) total += 5000;
    if (checkCarpa.checked) total += 5000;
    if (checkHeladerita.checked) total += 5000;
    if (checkMaletaAdicional.checked) total += 5000;

    window.totalNumerico = total;
    resumenPrecio.textContent = "Precio estimado: $" + total.toLocaleString("es-AR");
    return total;
}

let avisoDisponibilidad = document.getElementById("aviso-disponibilidad");
if (!avisoDisponibilidad) {
    avisoDisponibilidad = document.createElement("p");
    avisoDisponibilidad.id = "aviso-disponibilidad";
    avisoDisponibilidad.style.color = "#e74c3c";
    avisoDisponibilidad.style.fontWeight = "bold";
    mapaButacas.insertAdjacentElement("afterend", avisoDisponibilidad);
}

function aplicarDisponibilidad(butacasOcupadas, exclusivoOcupado) {
    butacas.forEach(function(butaca) {
        const ocupada = butacasOcupadas.includes(butaca.id);
        butaca.classList.toggle("ocupado", ocupada);
        if (ocupada) butaca.classList.remove("seleccionado");
    });

    if (exclusivoOcupado) {
        avisoDisponibilidad.textContent = "Ese día el vehículo ya está reservado completo para este destino. Elegí otra fecha.";
    } else if (butacasOcupadas.length >= 4) {
        avisoDisponibilidad.textContent = "No quedan butacas disponibles para ese destino en esa fecha.";
    } else {
        avisoDisponibilidad.textContent = "";
    }
    calcularPrecio();
}

function actualizarDisponibilidad() {
    const destino = selectDestino.value;
    const fecha = fechaIda.value;
    if (!destino || destino === "destino" || !fecha || !radioButaca.checked) {
        aplicarDisponibilidad([], false);
        return;
    }
    fetch("http://localhost:3000/disponibilidad?destino=" + encodeURIComponent(destino) + "&fechaIda=" + encodeURIComponent(fecha))
        .then(function(res) { return res.json(); })
        .then(function(data) { aplicarDisponibilidad(data.butacasOcupadas || [], !!data.exclusivoOcupado); })
        .catch(function(err) { console.error("No se pudo consultar disponibilidad:", err); });
}

selectDestino.addEventListener("change", calcularPrecio);
selectZona.addEventListener("change", calcularPrecio);
radioButaca.addEventListener("change", calcularPrecio);
radioEclusivo.addEventListener("change", calcularPrecio);
checkReposera.addEventListener("change", calcularPrecio);
checkCarpa.addEventListener("change", calcularPrecio);
checkHeladerita.addEventListener("change", calcularPrecio);
checkMaletaAdicional.addEventListener("change", calcularPrecio);
selectDestino.addEventListener("change", actualizarDisponibilidad);

function mostrarResumen() {
    // Recalculamos el precio siempre, justo antes de armar el resumen,
    // para no depender de que se haya disparado algún evento "change" antes.
    calcularPrecio();

    const zona = selectZona.options[selectZona.selectedIndex].text;
    const destino = selectDestino.options[selectDestino.selectedIndex].text;
    const tipoContratacion = radioButaca.checked ? "Asiento compartido" : "Viaje exclusivo";
    const cantidadButacas = document.querySelectorAll(".seleccionado").length;
    const total = resumenPrecio.textContent;

    let html = "<h3>Resumen de tu reserva</h3>";
    html += "<p>Zona de partida: " + zona + "</p>";
    html += "<p>Destino: " + destino + "</p>";
    html += "<p>Modalidad: " + tipoContratacion + "</p>";
    if (radioButaca.checked) html += "<p>Butacas seleccionadas: " + cantidadButacas + "</p>";

    if (radioIda.checked) {
        html += "<p>Viaje: solo ida (" + fechaIda.value + ")</p>";
    } else if (radioVuelta.checked) {
        html += "<p>Viaje: solo vuelta (" + fechaVuelta.value + ")</p>";
    } else if (radioIdaVuelta.checked) {
        html += "<p>Viaje: ida y vuelta (" + fechaIda.value + " - " + fechaVuelta.value + ")</p>";
    }

    if (checkMascota.checked) html += "<p>Viaja con mascota</p>";

    html += "<p><strong>" + total + "</strong></p>";
    html += "<div id='confirmacion-servidor'><p>Enviando tu reserva...</p></div>";

    resumenFinal.innerHTML = html;
    resumenFinal.style.display = "block";

    const butacasSeleccionadasIds = Array.from(document.querySelectorAll(".seleccionado")).map(function(el) { return el.id; });

    const datosReserva = {
        zona: selectZona.value,
        destino: selectDestino.value,
        tipoContratacion: radioButaca.checked ? "butaca" : "exclusivo",
        cantidadButacas: document.querySelectorAll(".seleccionado").length,
        butacasSeleccionadas: butacasSeleccionadasIds,
        fechaIda: fechaIda.value,
        fechaVuelta: fechaVuelta.value,
        mascota: checkMascota.checked,
        nombrePasajero: document.getElementById("nombre_pasajero").value,
        direccionOrigen: document.getElementById("direccion_origen").value,
        latOrigen: parseFloat(document.getElementById("lat_origen").value) || null,
        lngOrigen: parseFloat(document.getElementById("lng_origen").value) || null,
        direccionDestino: document.getElementById("direccion_destino").value,
        latDestino: parseFloat(document.getElementById("lat_destino").value) || null,
        lngDestino: parseFloat(document.getElementById("lng_destino").value) || null,
        total: total
    };

    fetch("http://localhost:3000/reservas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(datosReserva)
    })
    .then(function(respuesta) {
        return respuesta.json().then(function(data) { return { ok: respuesta.ok, data: data }; });
    })
    .then(function(resultado) {
        const confirmacionDiv = document.getElementById("confirmacion-servidor");

        if (!resultado.ok) {
            confirmacionDiv.innerHTML = "<p style='color:#e74c3c;'><strong>No se pudo completar la reserva.</strong></p><p style='color:#e74c3c;'>" + (resultado.data.error || "Error desconocido") + "</p>";
            return;
        }

        const montoSeña = Math.round(window.totalNumerico * 0.20);

        let htmlConfirmacion =
            "<p style='color:#2e8b57;'><strong>¡Reserva confirmada!</strong></p>" +
            "<p>Número de reserva: <strong>#" + resultado.data.id + "</strong></p>";

        if (resultado.data.auto) {
            htmlConfirmacion += "<p>Vehículo asignado: Auto " + resultado.data.auto + "</p>";
        }

        htmlConfirmacion += "<p>Guardá tu número de reserva para cualquier consulta.</p>";
        htmlConfirmacion += "<p>Seña a pagar (20%): $" + montoSeña.toLocaleString("es-AR") + "</p>";
        htmlConfirmacion += "<button id='btn-pagar' style='background:#009ee3;color:#fff;border:none;padding:12px 20px;border-radius:6px;cursor:pointer;font-size:15px;margin-top:10px;'>Pagar seña con Mercado Pago</button>";

        confirmacionDiv.innerHTML = htmlConfirmacion;
        console.log("Respuesta del servidor:", resultado.data.mensaje);
        actualizarDisponibilidad();

        document.getElementById("btn-pagar").addEventListener("click", function() {
            if (!montoSeña || montoSeña <= 0) {
                alert("No se pudo calcular el monto de la seña. Revisá que hayas elegido destino y modalidad de viaje antes de reservar.");
                return;
            }
            fetch("http://localhost:3000/crear-pago", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ monto: montoSeña, referencia: resultado.data.id })
            })
            .then(function(r) { return r.json().then(function(data) { return { ok: r.ok, data: data }; }); })
            .then(function(res) {
                const link = res.data.sandbox_init_point || res.data.init_point;
                if (!res.ok || !link) {
                    alert("No se pudo generar el link de pago: " + (res.data.error || "error desconocido en el servidor."));
                    return;
                }
                window.location.href = link;
            })
            .catch(function() { alert("No se pudo conectar con el servidor para generar el link de pago."); });
        });
    })
    .catch(function(err) {
        const confirmacionDiv = document.getElementById("confirmacion-servidor");
        confirmacionDiv.innerHTML = "<p style='color:#e74c3c;'>No se pudo conectar con el servidor. Intentá de nuevo en unos segundos.</p>";
        console.error(err);
    });
}

const formulario = document.querySelector("form");
formulario.addEventListener("submit", function(evento) {
    evento.preventDefault();
    mostrarResumen();
});

const resumenFinal = document.getElementById("resumen-final");
const fechaIda = document.getElementById("fecha_ida");
const fechaVuelta = document.getElementById("fecha_vuelta");
const checkMascota = document.getElementById("mascota");

fechaIda.addEventListener("change", actualizarDisponibilidad);

function crearBuscadorDireccion(config) {
    const mapa = L.map(config.idMapa).setView(config.vistaInicial, config.zoomInicial);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "© OpenStreetMap — Puerta Costa"
    }).addTo(mapa);

    let marcador = null;

    function formatearDireccion(addr) {
        const calle = (addr.road || "") + (addr.house_number ? " " + addr.house_number : "");
        const barrio = addr.suburb || addr.neighbourhood || "";
        const ciudad = addr.city || addr.town || addr.municipality || "";
        const partido = addr.city_district || addr.county || "";
        const provincia = addr.state || "";
        const cp = addr.postcode || "";
        const pais = addr.country || "";
        return [calle, barrio, ciudad, partido, provincia, cp, pais].filter(Boolean).join(", ");
    }

    function ubicarPunto(lat, lng, direccion) {
        if (marcador) mapa.removeLayer(marcador);
        marcador = L.marker([lat, lng]).addTo(mapa);
        mapa.setView([lat, lng], 15);
        document.getElementById(config.idDireccion).value = direccion;
        document.getElementById(config.idLat).value = lat;
        document.getElementById(config.idLng).value = lng;
    }

    let temporizador = null;
    document.getElementById(config.idBusqueda).addEventListener("input", function() {
        const texto = this.value;
        clearTimeout(temporizador);
        if (texto.length < 4) return;
        temporizador = setTimeout(function() {
            fetch("https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=ar&q=" + encodeURIComponent(texto))
                .then(function(r) { return r.json(); })
                .then(function(resultados) {
                    if (resultados.length > 0) {
                        ubicarPunto(parseFloat(resultados[0].lat), parseFloat(resultados[0].lon), resultados[0].display_name);
                    }
                });
        }, 600);
    });

    mapa.on("click", function(e) {
        fetch("https://nominatim.openstreetmap.org/reverse?format=json&addressdetails=1&lat=" + e.latlng.lat + "&lon=" + e.latlng.lng)
            .then(function(r) { return r.json(); })
            .then(function(data) {
                const direccion = data.address ? formatearDireccion(data.address) : "Ubicación seleccionada";
                ubicarPunto(e.latlng.lat, e.latlng.lng, direccion);
            });
    });

    return mapa;
}

crearBuscadorDireccion({
    idBusqueda: "buscar_direccion", idMapa: "mapa-recogida", idDireccion: "direccion_origen",
    idLat: "lat_origen", idLng: "lng_origen", vistaInicial: [-34.6, -58.45], zoomInicial: 11
});

crearBuscadorDireccion({
    idBusqueda: "buscar_direccion_destino", idMapa: "mapa-destino", idDireccion: "direccion_destino",
    idLat: "lat_destino", idLng: "lng_destino", vistaInicial: [-36.6, -56.7], zoomInicial: 9
});