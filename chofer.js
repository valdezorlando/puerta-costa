"use strict";
let csrfToken=null;
const $=(id)=>document.getElementById(id);
async function api(url,options={}){
 const headers={...(options.headers||{})};
 if(options.body)headers["Content-Type"]="application/json";
 if(csrfToken&&!["GET","HEAD"].includes((options.method||"GET").toUpperCase()))headers["X-CSRF-Token"]=csrfToken;
 const response=await fetch(url,{credentials:"same-origin",...options,headers});
 const data=await response.json().catch(()=>({}));
 if(!response.ok)throw new Error(data.error||"No se pudo completar la operación");
 return data;
}
async function load(){
 const me=await api("/auth/me");
 if(me.user.rol!=="chofer")throw new Error("Esta cuenta no tiene permisos de chofer");
 csrfToken=(await api("/auth/csrf")).csrfToken;
 $("login").hidden=true;$("panel").hidden=false;$("salir").hidden=false;
 const trips=await api("/chofer/me");window.assignedVehicle=trips.length?trips[0].auto:null;$("ubicacion").disabled=!window.assignedVehicle;const root=$("salidas");root.replaceChildren();
 if(!trips.length){root.textContent="Todavía no tenés salidas asignadas.";return;}
 for(const trip of trips){
  const card=document.createElement("article");
  const title=document.createElement("h3");title.textContent="Auto "+trip.auto+" · "+(trip.fecha_ida||"Fecha pendiente")+" · "+(trip.tramo||"");card.appendChild(title);
  const state=document.createElement("p");state.textContent="Estado: "+(trip.estado||"Sin salida");card.appendChild(state);
  for(const booking of trip.reservas||[]){
   const p=document.createElement("p");p.textContent="#"+booking.id+" · "+(booking.nombrePasajero||"Pasajero")+" · "+(booking.destino||"")+" · "+(booking.direccionDestino||"")+" · "+(booking.estadoRecogida||"pendiente");card.appendChild(p);
   if(booking.estadoRecogida!=="recogido"){
    const pickup=document.createElement("button");pickup.textContent="Marcar pasajero recogido";pickup.onclick=async()=>{try{await api("/chofer/reservas/"+booking.id+"/recoger",{method:"POST",body:JSON.stringify({viajeId:trip.viaje_id})});await load();}catch(e){$("estado").textContent=e.message;}};card.appendChild(pickup);
   }
  }
  if(trip.viaje_id){
   for(const [value,label] of [["en_curso","Iniciar salida"],["finalizado","Finalizar salida"]]){
    const button=document.createElement("button");button.textContent=label;button.disabled=value==="en_curso"?trip.estado!=="no_iniciado":trip.estado!=="en_curso";
    button.onclick=async()=>{try{await api("/chofer/viajes/"+trip.viaje_id+"/estado",{method:"POST",body:JSON.stringify({estado:value})});await load();}catch(e){$("estado").textContent=e.message;}};card.appendChild(button);
   }
  }
  root.appendChild(card);
 }
}
$("form-login").addEventListener("submit",async(e)=>{e.preventDefault();$("login-msg").textContent="Ingresando…";try{const result=await api("/auth/login",{method:"POST",body:JSON.stringify({username:$("usuario").value,password:$("clave").value})});csrfToken=result.csrfToken;await load();$("clave").value="";}catch(error){$("login-msg").textContent=error.message;}});
$("salir").addEventListener("click",async()=>{try{await api("/auth/logout",{method:"POST",body:"{}"});}catch(_){}csrfToken=null;location.reload();});
$("ubicacion").addEventListener("click",()=>{
 if(!navigator.geolocation){$("estado").textContent="Este dispositivo no permite compartir ubicación.";return;}
 $("estado").textContent="Obteniendo ubicación…";
 navigator.geolocation.getCurrentPosition(async(position)=>{
  try{await api("/chofer/ubicacion",{method:"POST",body:JSON.stringify({auto:window.assignedVehicle,lat:position.coords.latitude,lng:position.coords.longitude})});$("estado").textContent="Ubicación actualizada."; }
  catch(error){$("estado").textContent=error.message;}
 },()=>{$("estado").textContent="No se pudo obtener la ubicación. Revisá los permisos del navegador.";},{enableHighAccuracy:true,timeout:10000,maximumAge:30000});
});
load().catch(error=>{if(!String(error.message).includes("Iniciá sesión"))$("estado").textContent=error.message;});

$("form-password").addEventListener("submit",async(event)=>{
 event.preventDefault();
 try{
  const result=await api("/auth/change-password",{method:"POST",body:JSON.stringify({currentPassword:$("clave-actual").value,newPassword:$("clave-nueva").value})});
  $("form-password").reset();$("estado").textContent=result.mensaje;
 }catch(error){$("estado").textContent=error.message;}
});
