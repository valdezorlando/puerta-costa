"use strict";

(() => {
  const status = document.getElementById("estado");
  const detail = document.getElementById("detalle");
  const explanation = document.getElementById("explicacion");
  const alternativeDate = document.getElementById("fecha-alternativa");
  const accept = document.getElementById("aceptar");
  const reject = document.getElementById("rechazar");
  const queryParams = new URLSearchParams(window.location.search);
  const fragmentParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const token = fragmentParams.get("token") || queryParams.get("token");

  // Compatibilidad temporal con enlaces viejos que llevaban token en query.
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
      const response = await fetch("/recorridos/consentimiento/detalle", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ token }),
        cache: "no-store"
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "No se pudo verificar el enlace");
      mode = data.estado === "alternativa_ofrecida" ? "alternative" : "detour";
      const alternativeDrop = mode === "alternative" && data.alternativaTipo === "descenso";
      explanation.textContent = mode === "detour"
        ? "Para llegar a " + data.destino + ", el recorrido propuesto agrega aproximadamente " +
          data.minutosExtra + " minutos. ¿Aceptás expresamente ese recorrido extendido?"
        : alternativeDrop
          ? "La salida propuesta no llega a " + data.destino + ". Te proponemos bajar en " +
            data.destinoAlternativo + ". Atención: el tramo desde " + data.destinoAlternativo + " hasta " +
            data.destino + " no está incluido ni garantizado por Puerta Costa. Si aceptás, asumís la responsabilidad " +
            "de organizar y realizar por tu cuenta ese tramo restante."
          : "El recorrido extendido fue rechazado. Te ofrecemos una salida directa a " +
            data.destino + ". ¿Confirmás viajar en la fecha alternativa indicada?";
      alternativeDate.textContent = mode === "alternative"
        ? "Fecha de salida ofrecida: " + data.fechaAlternativa +
          (alternativeDrop ? " · Descenso: " + data.destinoAlternativo : "")
        : "Si rechazás, administración deberá ofrecer una alternativa sin asignar este recorrido.";
      accept.textContent = mode !== "alternative"
        ? "Aceptar recorrido extendido"
        : alternativeDrop
          ? "Acepto bajar en " + data.destinoAlternativo + " bajo mi responsabilidad"
          : "Confirmar salida alternativa";
      reject.textContent = mode !== "alternative"
        ? "Rechazar recorrido extendido"
        : alternativeDrop ? "No acepto ese descenso" : "No aceptar esta alternativa";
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
        body: JSON.stringify({ token, aceptar: acceptance }),
        cache: "no-store"
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "No se pudo registrar la respuesta");
      detail.hidden = true;
      status.textContent = data.mensaje;
      window.history.replaceState({}, document.title, window.location.pathname);
    } catch (error) {
      status.textContent = error.message;
      buttons(false);
    }
  }

  accept.addEventListener("click", () => respond(true));
  reject.addEventListener("click", () => respond(false));
  load();
})();
