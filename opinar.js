"use strict";

const queryParams = new URLSearchParams(window.location.search);
const fragmentParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
const token = fragmentParams.get("token") || queryParams.get("token");
const form = document.getElementById("form-opinion");
const message = document.getElementById("mensaje");

// La lectura desde query se conserva sólo para invitaciones antiguas.
if (token) window.history.replaceState({}, document.title, window.location.pathname);
if (!token) {
  form.hidden = true;
  message.textContent = "El enlace de opinión no es válido. Contactá a Puerta Costa para solicitar uno nuevo.";
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!token) return;
  const button = form.querySelector("button");
  button.disabled = true;
  message.textContent = "Enviando tu opinión…";
  try {
    const response = await fetch("/resenas", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        token,
        puntaje: Number(document.getElementById("puntaje").value),
        nombrePublico: document.getElementById("nombre").value,
        comentario: document.getElementById("comentario").value
      }),
      cache: "no-store"
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "No se pudo enviar la opinión");
    form.hidden = true;
    message.textContent = "¡Gracias! Recibimos tu opinión y la revisaremos antes de publicarla.";
    window.history.replaceState({}, document.title, window.location.pathname);
  } catch (error) {
    message.textContent = error.message;
    button.disabled = false;
  }
});
