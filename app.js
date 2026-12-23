const radioButaca = document.getElementById("butaca");
const radioEclusivo = document.getElementById("exclusivo");
const mapaButacas = document.getElementById("mapa-butacas");

radioButaca.addEventListener("change", function() {
    mapaButacas.style.display = "block";
    actualizarDisponibilidad();
});

radioEclusivo.addEventListener("change", function() {
    mapaButacas.style.display = "none";
    butacas.forEach(function(butaca) { butaca.classList.remove("seleccionado"); });
    actualizarDisponibilidad();
    calcularPrecio();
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
        fechaVuelta.value = "";
    } else if (radioVuelta.checked) {
        campoFechaIda.style.display = "none";
        campoFechaVuelta.style.display = "block";
        fechaIda.value = "";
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
    const destino = String(selectDestino.value || "").trim().toLocaleLowerCase("es-AR");
    const zona = selectZona.value;
    const base = Object.entries(precioBase).find(function(par) {
        return par[0].toLocaleLowerCase("es-AR") === destino;
    });
    const recargo = recargoZona[zona] || 0;

    // No inventamos una tarifa para un vehículo exclusivo ni mostramos $0 como cotización.
    if (radioEclusivo.checked) {
        window.totalNumerico = null;
        resumenPrecio.textContent = "Precio pendiente de cotización · Sujeto a confirmación de administración.";
        return null;
    }

    const cantidadButacas = document.querySelectorAll(".seleccionado").length;
    if (!radioButaca.checked || !base || cantidadButacas === 0) {
        window.totalNumerico = null;
        resumenPrecio.textContent = "Precio pendiente de confirmación de administración.";
        return null;
    }

    let total = (Number(base[1]) + recargo) * cantidadButacas;
    if (checkReposera.checked) total += 5000;
    if (checkCarpa.checked) total += 5000;
    if (checkHeladerita.checked) total += 5000;
    if (checkMaletaAdicional.checked) total += 5000;

    window.totalNumerico = total;
    resumenPrecio.textContent = "Precio orientativo: $" + total.toLocaleString("es-AR") + " · Sujeto a confirmación de administración.";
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
    fetch("/disponibilidad?destino=" + encodeURIComponent(destino) + "&fechaIda=" + encodeURIComponent(fecha))
        .then(function(res) { return res.json(); })
        .then(function(data) {
            aplicarDisponibilidad(data.butacasOcupadas || [], !!data.exclusivoOcupado);
            if (data.requiereRevision) {
                avisoDisponibilidad.textContent = data.mensaje || "Las butacas elegidas son preferencias; la disponibilidad se confirma al revisar tu solicitud.";
            }
        })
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

function agregarParrafoSeguro(parent, texto, color, negrita) {
    const parrafo = document.createElement("p");
    if (color) parrafo.style.color = color;
    const contenido = String(texto == null ? "" : texto);
    if (negrita) {
        const fuerte = document.createElement("strong");
        fuerte.textContent = contenido;
        parrafo.appendChild(fuerte);
    } else {
        parrafo.textContent = contenido;
    }
    parent.appendChild(parrafo);
    return parrafo;
}

function agregarParrafoEtiquetaSeguro(parent, etiqueta, valor) {
    const parrafo = document.createElement("p");
    parrafo.appendChild(document.createTextNode(etiqueta));
    const fuerte = document.createElement("strong");
    fuerte.textContent = String(valor == null ? "" : valor);
    parrafo.appendChild(fuerte);
    parent.appendChild(parrafo);
    return parrafo;
}

function mostrarResumen() {
    calcularPrecio();

    const zona = selectZona.options[selectZona.selectedIndex].text;
    const destino = selectDestino.options[selectDestino.selectedIndex].text;
    const tipoContratacion = radioButaca.checked ? "Asiento compartido" : "Viaje exclusivo";
    const cantidadButacas = document.querySelectorAll(".seleccionado").length;
    const total = resumenPrecio.textContent;

    resumenFinal.replaceChildren();
    const tituloResumen = document.createElement("h3");
    tituloResumen.textContent = "Resumen de tu reserva";
    resumenFinal.appendChild(tituloResumen);
    agregarParrafoSeguro(resumenFinal, "Zona de partida: " + zona);
    agregarParrafoSeguro(resumenFinal, "Destino: " + destino);
    agregarParrafoSeguro(resumenFinal, "Modalidad: " + tipoContratacion);
    if (radioButaca.checked) {
        agregarParrafoSeguro(resumenFinal, "Butacas seleccionadas: " + cantidadButacas);
    }

    if (radioIda.checked) {
        agregarParrafoSeguro(resumenFinal, "Viaje: solo ida (" + fechaIda.value + ")");
    } else if (radioVuelta.checked) {
        agregarParrafoSeguro(resumenFinal, "Viaje: solo vuelta (" + fechaVuelta.value + ")");
    } else if (radioIdaVuelta.checked) {
        agregarParrafoSeguro(resumenFinal, "Viaje: ida y vuelta (" + fechaIda.value + " - " + fechaVuelta.value + ")");
    }

    if (checkMascota.checked) agregarParrafoSeguro(resumenFinal, "Viaja con mascota");

    const totalParrafo = document.createElement("p");
    const totalFuerte = document.createElement("strong");
    totalFuerte.textContent = String(total == null ? "" : total);
    totalParrafo.appendChild(totalFuerte);
    resumenFinal.appendChild(totalParrafo);

    const confirmacionDiv = document.createElement("div");
    confirmacionDiv.id = "confirmacion-servidor";
    agregarParrafoSeguro(confirmacionDiv, "Enviando tu reserva...");
    resumenFinal.appendChild(confirmacionDiv);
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
        extras: {
            reposera: checkReposera.checked,
            carpa: checkCarpa.checked,
            heladerita: checkHeladerita.checked,
            maletaAdicional: checkMaletaAdicional.checked
        },
        nombrePasajero: document.getElementById("nombre_pasajero").value,
        telefonoPasajero: document.getElementById("telefono_pasajero").value,
        direccionOrigen: document.getElementById("direccion_origen").value,
        latOrigen: parseFloat(document.getElementById("lat_origen").value) || null,
        lngOrigen: parseFloat(document.getElementById("lng_origen").value) || null,
        direccionDestino: document.getElementById("direccion_destino").value,
        latDestino: parseFloat(document.getElementById("lat_destino").value) || null,
        lngDestino: parseFloat(document.getElementById("lng_destino").value) || null,
        total: window.totalNumerico
    };

    fetch("/reservas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(datosReserva)
    })
    .then(async function(respuesta) {
        const contentType = respuesta.headers.get("content-type") || "";
        let data = {};
        if (contentType.includes("application/json")) {
            data = await respuesta.json();
        } else {
            const body = await respuesta.text();
            data.error = body || ("El servidor respondió HTTP " + respuesta.status);
        }
        return { ok: respuesta.ok, data: data };
    })
    .then(function(resultado) {
        const confirmacion = document.getElementById("confirmacion-servidor");
        if (!confirmacion) return;
        confirmacion.replaceChildren();
        const data = resultado.data && typeof resultado.data === "object" ? resultado.data : {};

        if (!resultado.ok) {
            agregarParrafoSeguro(confirmacion, "No se pudo completar la reserva.", "#e74c3c", true);
            const error = typeof data.error === "string" ? data.error : "Error desconocido";
            agregarParrafoSeguro(confirmacion, error, "#e74c3c");
            return;
        }

        const estado = typeof data.estado === "string" ? data.estado : "solicitud";
        agregarParrafoSeguro(confirmacion, "Recibimos tu solicitud de viaje.", "#b7791f", true);
        agregarParrafoEtiquetaSeguro(confirmacion, "Número de solicitud: #", data.id);
        agregarParrafoEtiquetaSeguro(confirmacion, "Estado: ", estado);
        agregarParrafoSeguro(confirmacion, "Esto todavía no confirma el viaje ni reserva una butaca. Puerta Costa debe verificar disponibilidad, recorrido y precio, y luego informarte cómo continuar.");
        agregarParrafoSeguro(confirmacion, "Por favor, no realices transferencias ni pagos hasta recibir la confirmación oficial.");

        if (estado === "confirmada" && data.auto) {
            agregarParrafoSeguro(confirmacion, "Vehículo asignado: Auto " + data.auto);
        }

        agregarParrafoSeguro(confirmacion, "Guardá tu número de solicitud para cualquier consulta.");
        console.log("Respuesta del servidor:", data.mensaje);
    })
    .catch(function(err) {
        const confirmacion = document.getElementById("confirmacion-servidor");
        if (confirmacion) {
            confirmacion.replaceChildren();
            agregarParrafoSeguro(confirmacion, "No se pudo conectar con el servidor. Intentá de nuevo en unos segundos.", "#e74c3c");
        }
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

// Las opiniones públicas provienen exclusivamente de reseñas aprobadas por administración.
// Se construyen con textContent para que el contenido enviado por pasajeros nunca se interprete como HTML.
async function cargarResenasPublicas() {
    const root = document.getElementById("tarjetas-resenas");
    if (!root) return;
    try {
        const response = await fetch("/resenas", {
            headers: { Accept: "application/json" },
            cache: "no-store"
        });
        if (!response.ok) throw new Error("No se pudieron consultar las opiniones");
        const reviews = await response.json();
        root.replaceChildren();
        if (!Array.isArray(reviews) || reviews.length === 0) {
            const empty = document.createElement("p");
            empty.textContent = "Todavía no hay opiniones publicadas. Después de tu viaje vas a poder compartir la tuya.";
            root.appendChild(empty);
            return;
        }
        for (const review of reviews) {
            const card = document.createElement("article");
            card.className = "resena";
            const stars = document.createElement("div");
            stars.className = "estrellas";
            const score = Math.max(1, Math.min(5, Number(review.puntaje) || 0));
            stars.textContent = "★".repeat(score) + "☆".repeat(5 - score);
            stars.setAttribute("aria-label", score + " de 5 estrellas");
            const comment = document.createElement("p");
            comment.textContent = review.comentario || "El pasajero calificó su experiencia.";
            const author = document.createElement("p");
            author.className = "nombre-resena";
            author.textContent = review.nombrePublico || "Pasajero verificado";
            card.append(stars, comment, author);
            if (review.respuesta) {
                const reply = document.createElement("p");
                reply.className = "respuesta-resena";
                reply.textContent = "Respuesta de Puerta Costa: " + review.respuesta;
                card.appendChild(reply);
            }
            root.appendChild(card);
        }
    } catch (error) {
        root.replaceChildren();
        const notice = document.createElement("p");
        notice.textContent = "No pudimos cargar las opiniones en este momento.";
        root.appendChild(notice);
        console.error("Error al cargar opiniones públicas:", error);
    }
}
cargarResenasPublicas();
