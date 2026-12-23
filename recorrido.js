"use strict";

(() => {
  const status = document.getElementById("estado");
  const detail = document.getElementById("detalle");
  const explanation = document.getElementById("explicacion");
  const alternativeDate = document.getElementById("fecha-alternativa");
  const accept = document.getElementById("aceptar");
  const reject = document.getElementById("rechazar");
  const token = new URLSearchParams(window.location.search).get("token");
  if (token) window.history.replaceState({}, document.title, window.location.pathname);

  if (!token || token.length < 32 || token.length > 128) {
    status.textContent = "El enlace no es válido. Solicitá uno nuevo a Puerta Costa.";
    return;
  }

  let mode = "detour";
  const buttons = (busy) => {
    accept.disabled = busy;
    reject.disabled = busy;
  };

  async function load() {
    try {
      const response = await fetch("/recorridos/consentimiento?token=" + encodeURIComponent(token), {
        headers: { Accept: "application/json" },
        cache: "no-store"
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "No se pudo verificar el enlace");
      mode = data.estado === "alternativa_ofrecida" ? "alternative" : "detour";
      explanation.textContent = mode === "detour"
        ? "Para llegar a " + data.destino + ", el recorrido propuesto agrega aproximadamente " +
          data.minutosExtra + " minutos. ¿Aceptás expresamente ese recorrido extendido?"
        : "El recorrido extendido fue rechazado. Te ofrecemos una salida directa a " +
          data.destino + ". ¿Confirmás viajar en la fecha alternativa indicada?";
      alternativeDate.textContent = mode === "alternative"
        ? "Fecha de salida ofrecida: " + data.fechaAlternativa
        : "Si rechazás, administración deberá ofrecer una salida directa en otra fecha.";
      accept.textContent = mode === "alternative" ? "Confirmar salida alternativa" : "Aceptar recorrido extendido";
      reject.textContent = mode === "alternative" ? "No aceptar esta alternativa" : "Rechazar recorrido extendido";
      detail.hidden = false;
      status.textContent = "Revisá la propuesta antes de responder.";
    } catch (error) {
      status.textContent = error.message;
    }
  }

  async function respond(acceptance) {
    buttons(true);
    status.textContent = "Registrando tu respuesta…";
    try {
      const response = await fetch("/recorridos/consentimiento", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ token, aceptar: acceptance })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "No se pudo registrar la respuesta");
      detail.hidden = true;
      status.textContent = data.mensaje;
    } catch (error) {
      status.textContent = error.message;
      buttons(false);
    }
  }

  accept.addEventListener("click", () => respond(true));
  reject.addEventListener("click", () => respond(false));
  load();
})();
