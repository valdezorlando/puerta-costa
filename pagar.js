"use strict";

const queryParams = new URLSearchParams(window.location.search);
const fragmentParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
const token = fragmentParams.get("token") || queryParams.get("token");
const detail = document.getElementById("detalle");
const form = document.getElementById("form-pago");
const message = document.getElementById("mensaje");

// Los enlaces nuevos llevan la credencial en el fragmento, que no se envía
// al servidor al solicitar el HTML. Se acepta query sólo para enlaces antiguos.
if (token) window.history.replaceState({}, document.title, window.location.pathname);

async function init() {
  if (!token) {
    detail.textContent = "El enlace no es válido. Contactá a Puerta Costa para solicitar una nueva instrucción de pago.";
    return;
  }

  const response = await fetch("/pagos/detalle", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ token }),
    credentials: "same-origin",
    cache: "no-store"
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "No se pudo validar el enlace");

  detail.textContent = "Total del viaje: $" + Number(data.total_reserva).toLocaleString("es-AR", { minimumFractionDigits: 2 }) +
    " · Seña (20%): $" + Number(data.importe).toLocaleString("es-AR", { minimumFractionDigits: 2 }) +
    " · Saldo restante: $" + Number(data.saldo).toLocaleString("es-AR", { minimumFractionDigits: 2 }) +
    " · Alias: " + data.alias + " · Vence: " + new Date(data.expiraEn).toLocaleString("es-AR");
  form.hidden = false;
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const file = document.getElementById("archivo").files[0];
  if (!file) { message.textContent = "Seleccioná un comprobante."; return; }
  if (file.size > 5 * 1024 * 1024) { message.textContent = "El archivo supera 5 MiB."; return; }
  if (!["application/pdf", "image/png", "image/jpeg"].includes(file.type)) {
    message.textContent = "Formato no permitido. Usá PDF, PNG o JPEG.";
    return;
  }

  const button = form.querySelector("button");
  button.disabled = true;
  message.textContent = "Enviando comprobante…";
  try {
    const response = await fetch("/pagos/comprobante", {
      method: "POST",
      headers: {
        "Content-Type": file.type,
        "X-Upload-Token": token,
        "X-File-Name": encodeURIComponent(file.name)
      },
      body: file,
      credentials: "same-origin",
      cache: "no-store"
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "No se pudo enviar el comprobante");
    form.hidden = true;
    message.textContent = "Comprobante recibido. El pago quedó pendiente de verificación administrativa.";
  } catch (error) {
    message.textContent = error.message;
    button.disabled = false;
  }
});

init().catch((error) => { detail.textContent = error.message; });
