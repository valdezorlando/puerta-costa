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
  await loadPayments();
  await Promise.all([loadReservations(), loadReviews()]);
}

function addAssignmentControl(root,item,tramo,fecha,existingTripId){
 const line=document.createElement("div");line.style.margin="8px 0";
 const label=document.createElement("strong");label.textContent=tramo==="ida"?"Ida: ":"Vuelta: ";line.appendChild(label);
 if(existingTripId){const text=document.createElement("span");text.textContent="Asignada a salida #"+existingTripId;line.appendChild(text);root.appendChild(line);return;}
 if(!fecha){const text=document.createElement("span");text.textContent="Sin fecha";line.appendChild(text);root.appendChild(line);return;}
 const effectiveDate=tramo==="ida"&&item.desvioEstado==="alternativa_confirmada"?item.fechaAlternativaOfrecida:fecha;
 const acceptedDrop=tramo==="ida"&&item.desvioEstado==="alternativa_confirmada"&&item.alternativaTipo==="descenso";
 const choices=(window.fleetTrips||[]).filter(trip=>trip.tramo===tramo&&trip.fechaIda===effectiveDate&&(tramo!=="ida"||item.desvioEstado!=="alternativa_confirmada"||String(trip.viajeId)===String(item.viajeAlternativoId)))
  .map(trip=>({trip,stop:(trip.paradas||[]).find(stop=>acceptedDrop?String(stop.id)===String(item.paradaAlternativaId):String(stop.localidad).trim().toLocaleLowerCase("es-AR")===String(item.destino).trim().toLocaleLowerCase("es-AR"))}))
  .filter(choice=>choice.stop);
 if(!choices.length){const text=document.createElement("span");text.textContent="No hay salida con parada exacta para "+item.destino+" en "+effectiveDate;line.appendChild(text);root.appendChild(line);return;}
 const select=document.createElement("select");
 for(const choice of choices){const option=document.createElement("option");option.value=choice.trip.viajeId+"|"+choice.stop.id;option.textContent="Auto "+choice.trip.auto+" · salida #"+choice.trip.viajeId;select.appendChild(option);}
 line.appendChild(select);
 const button=document.createElement("button");button.textContent="Asignar";
 button.onclick=async()=>{try{const parts=select.value.split("|");await api("/admin/reservas/"+item.id+"/asignacion",{method:"PATCH",body:JSON.stringify({viajeId:Number(parts[0]),paradaId:Number(parts[1]),tramo})});await loadFleet();await loadReservations();status("Tramo asignado como pendiente de confirmación.","success");}catch(error){status(error.message,"error");}};
 line.appendChild(button);root.appendChild(line);
}

function addAlternativeControl(root,item){
 const choices=(window.fleetTrips||[]).filter(trip=>trip.tramo==="ida"&&trip.estado==="no_iniciado"&&trip.fechaIda>item.fechaIda)
  .map(trip=>({trip,stop:(trip.paradas||[]).find(stop=>String(stop.localidad).trim().toLocaleLowerCase("es-AR")===String(item.destino).trim().toLocaleLowerCase("es-AR"))}))
  .filter(choice=>choice.stop).sort((a,b)=>a.trip.fechaIda.localeCompare(b.trip.fechaIda));
 if(!choices.length){const note=document.createElement("p");note.textContent="No hay una salida futura directa cargada para "+item.destino+". La solicitud sigue sin asignar.";root.appendChild(note);return;}
 const select=document.createElement("select");
 for(const choice of choices){const option=document.createElement("option");option.value=choice.trip.viajeId+"|"+choice.stop.id;option.textContent=choice.trip.fechaIda+" · Auto "+choice.trip.auto+" · salida #"+choice.trip.viajeId;select.appendChild(option);}
 const button=document.createElement("button");button.textContent="Ofrecer salida directa";
 button.onclick=async()=>{try{const parts=select.value.split("|");const result=await api("/admin/reservas/"+item.id+"/alternativa-directa",{method:"POST",body:JSON.stringify({viajeId:Number(parts[0]),paradaId:Number(parts[1])})});const link=document.createElement("a");link.href=result.consentimientoUrl;link.target="_blank";link.rel="noopener";link.textContent="Abrir confirmación del pasajero";root.appendChild(link);status("Alternativa ofrecida para "+result.salida.fecha_ida+". No se asigna hasta que el pasajero confirme.","success");}catch(error){status(error.message,"error");}};
 root.appendChild(select);root.appendChild(button);
}


function addAlternativeDropControl(root,item){
 if(item.fechaVuelta){const note=document.createElement("p");note.textContent="La propuesta de bajar antes del destino sólo está habilitada para viajes de ida. La vuelta debe resolverse con una salida que llegue al destino solicitado.";root.appendChild(note);return;}
 const wanted=String(item.destino).trim().toLocaleLowerCase("es-AR");
 const trips=(window.fleetTrips||[]).filter(trip=>trip.tramo==="ida"&&trip.estado==="no_iniciado"&&trip.fechaIda===item.fechaIda);
 const choices=[];
 for(const trip of trips){
  const stops=trip.paradas||[];
  if(stops.some(stop=>String(stop.localidad).trim().toLocaleLowerCase("es-AR")===wanted)) continue;
  for(const stop of stops){
   if(String(stop.localidad).trim().toLocaleLowerCase("es-AR")!==wanted) choices.push({trip,stop});
  }
 }
 if(!choices.length){const note=document.createElement("p");note.textContent="No hay una salida del mismo día con una parada alternativa disponible. No ofrecer un descenso fuera del destino sin verificarlo.";root.appendChild(note);return;}
 const select=document.createElement("select");
 for(const choice of choices){const option=document.createElement("option");option.value=choice.trip.viajeId+"|"+choice.stop.id;option.textContent=choice.trip.fechaIda+" · Auto "+choice.trip.auto+" · bajar en "+choice.stop.localidad;select.appendChild(option);}
 const button=document.createElement("button");button.textContent="Ofrecer descenso alternativo (requiere aceptación)";
 button.onclick=async()=>{try{const parts=select.value.split("|");const result=await api("/admin/reservas/"+item.id+"/alternativa-descenso",{method:"POST",body:JSON.stringify({viajeId:Number(parts[0]),paradaId:Number(parts[1])})});status(result.mensaje,"success");const link=document.createElement("a");link.href=result.consentimientoUrl;link.target="_blank";link.rel="noopener";link.textContent="Abrir consentimiento del pasajero";$("estado").append(" ");$("estado").appendChild(link);}catch(error){status(error.message,"error");}};
 root.appendChild(select);root.appendChild(button);
}
async function loadReservations() {
  const rows = await api("/admin/reservas");
  const body = $("reservas"); body.replaceChildren();
  for (const item of rows) {
    const tr=document.createElement("tr");
    cell(tr,"#"+item.id);
    cell(tr,(item.nombrePasajero || "Pasajero")+" · "+(item.telefonoPasajero || ""));
    const extrasLabel=Object.entries(item.extras||{}).filter(([,enabled])=>enabled).map(([key])=>({reposera:"reposera",carpa:"carpa",heladerita:"heladerita",maletaAdicional:"maleta adicional"}[key])).join(", ");
    const destinationLabel=item.alternativaTipo==="descenso"&&item.fechaAlternativaConfirmada?item.destino+" (descenso aceptado en "+(item.destinoAlternativo||"parada alternativa")+")":item.destino;
    cell(tr,[item.zona,destinationLabel,item.fechaIda,item.fechaVuelta,item.tipoContratacion,extrasLabel?("Extras: "+extrasLabel):null].filter(Boolean).join(" → "));
    cell(tr,item.estado);
    cell(tr,item.total ? "$"+item.total : "A cotizar");
    const actionCell=document.createElement("td");
    if(item.desvioEstado&&item.desvioEstado!=="no_requerido"){
      const detour=document.createElement("p");
      detour.textContent="Recorrido: "+item.desvioEstado+(item.recorridoExtendidoMinutos!=null?" · +"+item.recorridoExtendidoMinutos+" min":"");
      actionCell.appendChild(detour);
    }
    if(item.desvioRespuestaEn){
      const consentAudit=document.createElement("p");
      consentAudit.textContent="Respuesta del pasajero registrada: "+new Date(item.desvioRespuestaEn).toLocaleString("es-AR");
      actionCell.appendChild(consentAudit);
    }
    if(item.desvioEstado==="rechazado") {addAlternativeControl(actionCell,item);addAlternativeDropControl(actionCell,item);}
    if(item.desvioEstado==="pendiente"||item.desvioEstado==="alternativa_ofrecida") {const wait=document.createElement("p");wait.textContent=item.desvioEstado==="pendiente"?"Esperando aceptación o rechazo del pasajero. No asignar todavía.":item.alternativaTipo==="descenso"?"Esperando aceptación del descenso alternativo. El pasajero debe organizar por su cuenta el tramo restante. No asignar todavía.":"Esperando confirmación de la salida directa por parte del pasajero. No asignar todavía.";actionCell.appendChild(wait);}
    if(item.desvioEstado==="revision_manual") {
      const wait=document.createElement("p");wait.textContent="Revisión manual obligatoria. Podés comparar los recorridos con ORS usando coordenadas verificadas. Pegá sólo puntos [longitud, latitud], nunca nombres ni direcciones.";actionCell.appendChild(wait);
      const original=document.createElement("textarea");original.rows=2;original.style.width="min(100%,520px)";original.placeholder='Recorrido actual: [[-58.38,-34.60],[-56.86,-37.11]]';original.setAttribute("aria-label","Coordenadas del recorrido actual en JSON");actionCell.appendChild(original);
      const proposed=document.createElement("textarea");proposed.rows=2;proposed.style.width="min(100%,520px)";proposed.placeholder='Recorrido propuesto: [[-58.38,-34.60],[-57.55,-36.35],[-56.86,-37.11]]';proposed.setAttribute("aria-label","Coordenadas del recorrido propuesto en JSON");actionCell.appendChild(proposed);
      const evaluate=document.createElement("button");evaluate.textContent="Comparar recorrido (ORS)";evaluate.onclick=async()=>{try{const originalCoordinates=JSON.parse(original.value);const proposedCoordinates=JSON.parse(proposed.value);const result=await api("/admin/reservas/"+item.id+"/evaluar-recorrido",{method:"POST",body:JSON.stringify({originalCoordinates,proposedCoordinates})});await loadReservations();status(result.mensaje||("Recorrido evaluado: +"+result.extraMinutes+" minutos."),"success");if(result.consentimientoUrl){const link=document.createElement("a");link.href=result.consentimientoUrl;link.target="_blank";link.rel="noopener";link.textContent="Abrir consentimiento del pasajero";$("estado").append(" ");$("estado").appendChild(link);}}catch(error){status(error.message||"Revisá el formato JSON de las coordenadas.","error");}};actionCell.appendChild(evaluate);
      const reason=document.createElement("input");reason.placeholder="Motivo de revisión directa (20 a 500 caracteres)";reason.maxLength=500;reason.style.width="min(100%,320px)";actionCell.appendChild(reason);
      const review=document.createElement("button");review.textContent="Registrar recorrido directo";review.onclick=async()=>{try{await api("/admin/reservas/"+item.id+"/confirmar-recorrido-directo",{method:"POST",body:JSON.stringify({motivo:reason.value})});await loadReservations();status("Revisión manual registrada. Ahora podés continuar con la asignación.","success");}catch(error){status(error.message,"error");}};actionCell.appendChild(review);
      addAlternativeDropControl(actionCell,item);
    }
    if (item.estado === "finalizada") {
      const invite=document.createElement("button");
      invite.textContent="Crear invitación de opinión";
      invite.onclick=async()=>{try{const result=await api("/admin/reservas/"+item.id+"/invitacion-resena",{method:"POST",body:"{}"});const link=document.createElement("a");link.href=result.invitacion;link.textContent="Abrir invitación";link.target="_blank";link.rel="noopener";actionCell.replaceChildren(link);status("Invitación creada. Compartila sólo con el pasajero de esta reserva.","success");}catch(e){status(e.message,"error");}};
      actionCell.appendChild(invite);
    } else {
      const detourBlocksAssignment=["pendiente","rechazado","alternativa_ofrecida","revision_manual"].includes(item.desvioEstado);
      if(!detourBlocksAssignment){
        addAssignmentControl(actionCell,item,"ida",item.fechaIda,item.viajeId);
        if(item.fechaVuelta) addAssignmentControl(actionCell,item,"vuelta",item.fechaVuelta,item.viajeVueltaId);
      }
      if(item.estado==="pendiente_confirmacion"){
        const related=(window.payments||[]).filter(p=>String(p.reservaId)===String(item.id));
        const latest=related[0];
        const approved=related.find(p=>p.estado==="aprobado");
        if(!related.length){
          const price=document.createElement("input");price.type="number";price.min="1";price.step="0.01";price.placeholder="Precio total ARS";price.value=item.total||"";price.style.width="130px";actionCell.appendChild(price);
          const save=document.createElement("button");save.textContent="Guardar precio";save.onclick=async()=>{try{await api("/admin/reservas/"+item.id,{method:"PATCH",body:JSON.stringify({total:Number(price.value),precioConfirmado:true})});await loadReservations();status("Precio confirmado por administración.","success");}catch(e){status(e.message,"error");}};actionCell.appendChild(save);
        }
        if(item.precioConfirmado && approved){
          const confirm=document.createElement("button");confirm.textContent="Confirmar reserva";confirm.onclick=async()=>{try{await api("/admin/reservas/"+item.id,{method:"PATCH",body:JSON.stringify({estado:"confirmada"})});await loadReservations();status("Reserva confirmada. Ya puede incluirse en la salida.","success");}catch(e){status(e.message,"error");}};actionCell.appendChild(confirm);
        } else if(item.precioConfirmado && latest && latest.estado==="pendiente_revision" && latest.comprobanteId){
          const wait=document.createElement("span");wait.textContent="Comprobante recibido: pendiente de revisión";actionCell.appendChild(wait);
        } else if(item.precioConfirmado){
          const transfer=document.createElement("button");transfer.textContent=latest&&latest.estado==="pendiente_revision"?"Renovar enlace de transferencia":"Solicitar transferencia";
          transfer.onclick=async()=>{try{const result=await api("/admin/reservas/"+item.id+"/solicitar-transferencia",{method:"POST",body:"{}"});const link=document.createElement("a");link.href=result.enlace;link.target="_blank";link.rel="noopener";link.textContent="Abrir pago · $"+Number(result.importe).toLocaleString("es-AR")+" · alias "+result.alias;actionCell.appendChild(link);status("Enlace de pago creado. Compartilo sólo con el pasajero de esta reserva.","success");await loadPayments();}catch(e){status(e.message,"error");}};
          actionCell.appendChild(transfer);
        }
      }
    }
    tr.appendChild(actionCell);
    body.appendChild(tr);
  }
  if (!rows.length) { const tr=document.createElement("tr"); cell(tr,"Todavía no hay solicitudes"); body.appendChild(tr); }
}

async function loadPayments() {
  const rows=await api("/admin/pagos");
  window.payments=rows;
  const root=$("pagos");root.replaceChildren();
  if(!rows.length){root.textContent="Todavía no hay transferencias.";return;}
  for(const payment of rows){
    const card=document.createElement("article");card.style.cssText="border:1px solid #e1e8e7;border-radius:9px;padding:12px;margin:10px 0";
    const heading=document.createElement("p");heading.textContent="Pago #"+payment.id+" · Reserva #"+payment.reservaId+" · $"+Number(payment.importe).toLocaleString("es-AR")+" · "+payment.estado+" · alias "+payment.alias;card.appendChild(heading);
    if(payment.comprobanteId){
      const link=document.createElement("a");link.href="/admin/pagos/"+payment.id+"/comprobante";link.textContent="Descargar comprobante";link.target="_blank";link.rel="noopener";card.appendChild(link);
    }else{
      const waiting=document.createElement("p");waiting.textContent="Esperando que el pasajero adjunte el comprobante.";card.appendChild(waiting);
    }
    if(payment.estado==="pendiente_revision"&&payment.comprobanteId){
      const approve=document.createElement("button");approve.textContent="Aprobar pago";
      approve.onclick=async()=>{try{await api("/admin/pagos/"+payment.id+"/revision",{method:"POST",body:JSON.stringify({estado:"aprobado"})});await loadPayments();await loadReservations();status("Pago aprobado. Confirmá la reserva por separado.","success");}catch(e){status(e.message,"error");}};card.appendChild(approve);
      const reason=document.createElement("input");reason.placeholder="Motivo si rechazás";reason.maxLength=500;card.appendChild(reason);
      const reject=document.createElement("button");reject.textContent="Rechazar pago";reject.className="secundario";
      reject.onclick=async()=>{try{await api("/admin/pagos/"+payment.id+"/revision",{method:"POST",body:JSON.stringify({estado:"rechazado",motivo:reason.value})});await loadPayments();await loadReservations();status("Pago rechazado. Se puede emitir otra solicitud.","success");}catch(e){status(e.message,"error");}};card.appendChild(reject);
    }
    root.appendChild(card);
  }
}

async function loadReviews() {
  const selectedState = $("filtro-resenas").value;
  const suffix = selectedState ? "?estado=" + encodeURIComponent(selectedState) : "";
  const rows = await api("/admin/resenas" + suffix);
  const root=$("resenas"); root.replaceChildren();
  if (!rows.length) { root.textContent=selectedState ? "No hay opiniones en este estado." : "Todavía no hay opiniones."; return; }
  for (const review of rows) {
    const card=document.createElement("article");
    card.style.cssText="border:1px solid #e1e8e7;border-radius:9px;padding:14px;margin:10px 0";
    const heading=document.createElement("h3"); heading.textContent="Reserva #"+review.reservaId+" · "+review.puntaje+"/5 · "+review.estado; card.appendChild(heading);
    const name=document.createElement("p"); name.textContent=review.nombrePublico || "Pasajero"; card.appendChild(name);
    const comment=document.createElement("p"); comment.textContent=review.comentario || "(Sin comentario)"; card.appendChild(comment);
    if (review.estado === "pendiente" || review.estado === "rechazada" || review.estado === "oculta") {
      const reason=document.createElement("input"); reason.placeholder="Motivo interno (obligatorio si rechazás)"; reason.maxLength=500; reason.style.width="min(100%,460px)"; card.appendChild(reason);
      const publish=document.createElement("button"); publish.textContent=review.estado === "pendiente" ? "Aprobar y publicar" : "Volver a publicar"; publish.onclick=async()=>{try{await api("/admin/resenas/"+review.id+"/moderacion",{method:"PATCH",body:JSON.stringify({estado:"publicada"})});await loadReviews();status("Opinión publicada.","success");}catch(e){status(e.message,"error");}}; card.appendChild(publish);
      if (review.estado === "pendiente") {
        const reject=document.createElement("button"); reject.textContent="Rechazar"; reject.className="secundario"; reject.onclick=async()=>{try{await api("/admin/resenas/"+review.id+"/moderacion",{method:"PATCH",body:JSON.stringify({estado:"rechazada",motivo:reason.value})});await loadReviews();status("Opinión rechazada con motivo interno.","success");}catch(e){status(e.message,"error");}}; card.appendChild(reject);
      }
    }
    if (review.estado === "publicada") {
      if (review.respuesta) { const previous=document.createElement("p"); previous.textContent="Respuesta publicada: "+review.respuesta; card.appendChild(previous); }
      const reply=document.createElement("textarea"); reply.maxLength=1500; reply.rows=3; reply.style.width="min(100%,560px)"; reply.placeholder="Respuesta pública (máximo 1500 caracteres)"; reply.value=review.respuesta || ""; card.appendChild(reply);
      const saveReply=document.createElement("button"); saveReply.textContent=review.respuesta ? "Actualizar respuesta" : "Publicar respuesta"; saveReply.onclick=async()=>{try{await api("/admin/resenas/"+review.id+"/respuesta",{method:"POST",body:JSON.stringify({respuesta:reply.value})});await loadReviews();status("Respuesta publicada.","success");}catch(e){status(e.message,"error");}}; card.appendChild(saveReply);
      const hide=document.createElement("button"); hide.textContent="Ocultar opinión"; hide.className="secundario"; hide.onclick=async()=>{try{await api("/admin/resenas/"+review.id+"/moderacion",{method:"PATCH",body:JSON.stringify({estado:"oculta"})});await loadReviews();status("Opinión ocultada.","success");}catch(e){status(e.message,"error");}}; card.appendChild(hide);
    }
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
$("filtro-resenas").addEventListener("change",()=>loadReviews().catch(error=>status(error.message,"error")));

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
  status("Cuenta de chofer creada y asignada al Auto "+result.auto+". Entregá la contraseña inicial por un canal privado y pedile cambiarla al ingresar por primera vez.","success");
 }catch(error){status(error.message,"error");}
});

$("form-password").addEventListener("submit",async(event)=>{
 event.preventDefault();
 try{
  const result=await api("/auth/change-password",{method:"POST",body:JSON.stringify({currentPassword:$("clave-actual").value,newPassword:$("clave-nueva").value})});
  $("form-password").reset();status(result.mensaje,"success");
 }catch(error){status(error.message,"error");}
});
