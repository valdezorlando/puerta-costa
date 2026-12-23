"use strict";
document.getElementById("bootstrap").addEventListener("submit",async(event)=>{
 event.preventDefault();
 const message=document.getElementById("message");
 if(location.protocol!=="https:"){message.textContent="La inicialización sólo se permite mediante HTTPS.";return;}
 const token=document.getElementById("token").value;
 const username=document.getElementById("username").value;
 const password=document.getElementById("password").value;
 try{
  const response=await fetch("/auth/bootstrap",{method:"POST",headers:{"Content-Type":"application/json","X-Bootstrap-Token":token},body:JSON.stringify({username,password}),credentials:"same-origin"});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(data.error||"No se pudo crear el administrador");
  document.getElementById("bootstrap").reset();
  message.textContent="Administrador creado. Ya podés ingresar al panel administrativo.";
  setTimeout(()=>location.href="/admin.html",1000);
 }catch(error){message.textContent=error.message;}
});
