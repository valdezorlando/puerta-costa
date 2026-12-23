"use strict";
let csrfToken = null;
const $ = (id) => document.getElementById(id);
const status = (message, kind) => { $("estado").textContent = message; $("estado").className = kind || ""; };
async function api(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body) headers["Content-Type"] = "application/json";
  if (csrfToken && !["GET","HEAD"].includes((options.method || "GET").toUpperCase())) headers["X-CSRF-Token"] = csrfToken;
  const response = await fetch(url, { credentials: "same-origin", ...options, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "No se pudo completar la operación");
  return data;
}
function cell(row, value) { const td=document.createElement("td"); td.textContent=value == null ? "—" : String(value); row.appendChild(td); return td; }
async function loadPanel() {
  const me = await api("/auth/me");
  if (me.user.rol !== "admin") throw new Error("Esta cuenta no tiene permisos de administrador");
  csrfToken = (await api("/auth/csrf")).csrfToken;
  $("login").hidden = true; $("panel").hidden = false; $("salir").hidden = false;
  await loadFleet();
  await Promise.all([loadReservations(), loadReviews()]);
}

function addAssignmentControl(root,item,tramo,fecha,existingTripId){
 const line=document.createElement("div");line.style.margin="8px 0";
 const label=document.createElement("strong");label.textContent=tramo==="ida"?"Ida: ":"Vuelta: ";line.appendChild(label);
 if(existingTripId){const text=document.createElement("span");text.textContent="Asignada a salida #"+existingTripId;line.appendChild(text);root.appendChild(line);return;}
 if(!fecha){const text=document.createElement("span");text.textContent="Sin fecha";line.appendChild(text);root.appendChild(line);return;}
 const choices=(window.fleetTrips||[]).filter(trip=>trip.tramo===tramo&&trip.fechaIda===fecha)
  .map(trip=>({trip,stop:(trip.paradas||[]).find(stop=>String(stop.localidad).trim().toLocaleLowerCase("es-AR")===String(item.destino).trim().toLocaleLowerCase("es-AR"))}))
  .filter(choice=>choice.stop);
 if(!choices.length){const text=document.createElement("span");text.textContent="No hay salida con parada exacta para "+item.destino+" en "+fecha;line.appendChild(text);root.appendChild(line);return;}
 const select=document.createElement("select");
 for(const choice of choices){const option=document.createElement("option");option.value=choice.trip.viajeId+"|"+choice.stop.id;option.textContent="Auto "+choice.trip.auto+" · salida #"+choice.trip.viajeId;select.appendChild(option);}
 line.appendChild(select);
 const button=document.createElement("button");button.textContent="Asignar";
 button.onclick=async()=>{try{const parts=select.value.split("|");await api("/admin/reservas/"+item.id+"/asignacion",{method:"PATCH",body:JSON.stringify({viajeId:Number(parts[0]),paradaId:Number(parts[1]),tramo})});await loadFleet();await loadReservations();status("Tramo asignado como pendiente de confirmación.","success");}catch(error){status(error.message,"error");}};
 line.appendChild(button);root.appendChild(line);
}

async function loadReservations() {
  const rows = await api("/admin/reservas");
  const body = $("reservas"); body.replaceChildren();
  for (const item of rows) {
    const tr=document.createElement("tr");
    cell(tr,"#"+item.id);
    cell(tr,(item.nombrePasajero || "Pasajero")+" · "+(item.telefonoPasajero || ""));
    cell(tr,[item.zona,item.destino,item.fechaIda,item.tipoContratacion].filter(Boolean).join(" → "));
    cell(tr,item.estado);
    cell(tr,item.total ? "$"+item.total : "A cotizar");
    const actionCell=document.createElement("td");
    if (item.estado === "finalizada") {
      const invite=document.createElement("button");
      invite.textContent="Crear invitación de opinión";
      invite.onclick=async()=>{try{const result=await api("/admin/reservas/"+item.id+"/invitacion-resena",{method:"POST",body:"{}"});const link=document.createElement("a");link.href=result.invitacion;link.textContent="Abrir invitación";link.target="_blank";link.rel="noopener";actionCell.replaceChildren(link);status("Invitación creada. Compartila sólo con el pasajero de esta reserva.","success");}catch(e){status(e.message,"error");}};
      actionCell.appendChild(invite);
    } else {
      addAssignmentControl(actionCell,item,"ida",item.fechaIda,item.viajeId);
      if(item.fechaVuelta) addAssignmentControl(actionCell,item,"vuelta",item.fechaVuelta,item.viajeVueltaId);
      else if(item.viajeVueltaId) addAssignmentControl(actionCell,item,"vuelta",null,item.viajeVueltaId);
    }
    tr.appendChild(actionCell);
    body.appendChild(tr);
  }
  if (!rows.length) { const tr=document.createElement("tr"); cell(tr,"Todavía no hay solicitudes"); body.appendChild(tr); }
}
async function loadReviews() {
  const rows = await api("/admin/resenas?estado=pendiente");
  const root=$("resenas"); root.replaceChildren();
  if (!rows.length) { root.textContent="No hay opiniones pendientes."; return; }
  for (const review of rows) {
    const card=document.createElement("article");
    card.style.cssText="border:1px solid #e1e8e7;border-radius:9px;padding:14px;margin:10px 0";
    const heading=document.createElement("h3"); heading.textContent="Reserva #"+review.reservaId+" · "+review.puntaje+"/5"; card.appendChild(heading);
    const name=document.createElement("p"); name.textContent=review.nombrePublico || "Pasajero"; card.appendChild(name);
    const comment=document.createElement("p"); comment.textContent=review.comentario || "(Sin comentario)"; card.appendChild(comment);
    const reason=document.createElement("input"); reason.placeholder="Motivo interno (obligatorio si rechazás)"; reason.maxLength=500; reason.style.width="min(100%,460px)"; card.appendChild(reason);
    const publish=document.createElement("button"); publish.textContent="Aprobar y publicar"; publish.onclick=async()=>{try{await api("/admin/resenas/"+review.id+"/moderacion",{method:"PATCH",body:JSON.stringify({estado:"publicada"})});await loadReviews();status("Opinión publicada.","success");}catch(e){status(e.message,"error");}}; card.appendChild(publish);
    const reject=document.createElement("button"); reject.textContent="Rechazar"; reject.className="secundario"; reject.onclick=async()=>{try{await api("/admin/resenas/"+review.id+"/moderacion",{method:"PATCH",body:JSON.stringify({estado:"rechazada",motivo:reason.value})});await loadReviews();status("Opinión rechazada con motivo interno.","success");}catch(e){status(e.message,"error");}}; card.appendChild(reject);
    root.appendChild(card);
  }
}
async function loadFleet() {
  const rows=await api("/admin/flota");
  window.fleetTrips=rows;
  const root=$("flota"); root.replaceChildren();
  if (!rows.length) { root.textContent="Todavía no hay salidas programadas."; return; }
  for (const trip of rows) {
    const card=document.createElement("article");
    card.style.cssText="border:1px solid #e1e8e7;border-radius:8px;padding:12px;margin:8px 0";
    const p=document.createElement("p");
    p.textContent="Salida #"+trip.viajeId+" · Auto "+trip.auto+" · "+trip.fechaIda+" · "+trip.tramo+" · "+trip.estado+" · "+trip.pasajeros+" pasajeros";
    card.appendChild(p);
    const stops=document.createElement("p");
    stops.textContent="Paradas: "+(trip.paradas||[]).map(stop=>stop.orden+". "+stop.localidad).join(" → ");
    card.appendChild(stops);root.appendChild(card);
  }
}

$("form-login").addEventListener("submit",async(event)=>{event.preventDefault();$("login-msg").textContent="Ingresando…";try{const result=await api("/auth/login",{method:"POST",body:JSON.stringify({username:$("usuario").value,password:$("clave").value})});csrfToken=result.csrfToken;await loadPanel();$("clave").value="";}catch(e){$("login-msg").textContent=e.message;}});
$("salir").addEventListener("click",async()=>{try{await api("/auth/logout",{method:"POST",body:"{}"});}catch(_){}csrfToken=null;window.location.reload();});
loadPanel().catch((error)=>{if(!String(error.message).includes("Iniciá sesión"))status(error.message,"error");});

$("form-salida").addEventListener("submit",async(event)=>{
 event.preventDefault();
 const lines=$("paradas-salida").value.split("\n").map(line=>line.trim()).filter(Boolean);
 const paradas=lines.map((line,index)=>{
  const parts=line.split("|").map(value=>value.trim());
  return {orden:index+1,localidad:parts[0],direccion:parts[1]||null,lat:parts[2]?Number(parts[2]):null,lng:parts[3]?Number(parts[3]):null};
 });
 if(!paradas.length){status("Agregá al menos una parada.","error");return;}
 try{
  const trip=await api("/admin/viajes",{method:"POST",body:JSON.stringify({auto:Number($("auto-salida").value),fechaIda:$("fecha-salida").value,tramo:$("tramo-salida").value,destino:$("destino-salida").value})});
  await api("/admin/viajes/"+trip.id+"/paradas",{method:"POST",body:JSON.stringify({paradas})});
  $("form-salida").reset();await loadFleet();status("Salida y paradas guardadas. Todavía falta asignar pasajeros y confirmar cada reserva.","success");
 }catch(error){status(error.message,"error");}
});

$("form-chofer").addEventListener("submit",async(event)=>{
 event.preventDefault();
 try{
  const result=await api("/admin/choferes",{method:"POST",body:JSON.stringify({
   username:$("usuario-chofer").value,
   password:$("clave-chofer").value,
   auto:Number($("auto-chofer").value)
  })});
  $("form-chofer").reset();
  status("Cuenta de chofer creada y asignada al Auto "+result.auto+". Entregá la contraseña inicial por un canal privado y pedile cambiarla en el primer acceso cuando esa función esté habilitada.","success");
 }catch(error){status(error.message,"error");}
});

$("form-password").addEventListener("submit",async(event)=>{
 event.preventDefault();
 try{
  const result=await api("/auth/change-password",{method:"POST",body:JSON.stringify({currentPassword:$("clave-actual").value,newPassword:$("clave-nueva").value})});
  $("form-password").reset();status(result.mensaje,"success");
 }catch(error){status(error.message,"error");}
});
