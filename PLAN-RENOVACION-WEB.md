# Plan de renovación visual y funcional — Puerta Costa

Rama: `security/audit-hardening`
Estado: propuesta de trabajo; no publicada.

## Objetivo de diseño
Convertir la página actual en una experiencia moderna, confiable y mobile-first para contratar traslados puerta a puerta a la Costa Atlántica. Mantener la identidad Puerta Costa, pero ordenar jerarquía visual, navegación y reserva.

## Diagnóstico de la fachada actual
- Encabezado simple, sin navegación móvil ni jerarquía de marca consistente.
- Hero con imagen de fondo y texto genérico; falta una propuesta de valor concreta y un acceso destacado al buscador.
- Beneficios en tarjetas básicas; deben explicar servicios reales sin promesas no verificadas.
- Carrusel de destinos muy largo: en escritorio usa filas grandes y en móvil necesita composición adaptable.
- Sección de reseñas contiene nombres y testimonios de ejemplo que no están verificados. No deben presentarse como opiniones reales; reemplazar por testimonios autorizados y comprobables o retirar la sección.
- El pie tiene un teléfono de WhatsApp de ejemplo (`54911XXXXXXXX`) y perfiles sociales que deben verificarse antes de publicar.
- El texto “Pago seguro online” no coincide con el flujo actual de pagos pendiente de corrección; retirar hasta que exista un medio operativo y verificado.
- Hay afirmaciones comerciales (mascotas, puerta a puerta, equipaje) que deben coincidir con las condiciones reales del servicio.

## Nueva fachada propuesta
1. Barra superior con logo, navegación simple y botón “Reservar”.
2. Hero visual con fotografía auténtica/licenciada de la costa o flota real, título claro, subtítulo y botón principal.
3. Buscador compacto: origen, destino, fecha, pasajeros y modalidad.
4. Bloque “Cómo funciona” en tres pasos: buscá, elegí, confirmá.
5. Servicios disponibles: compartido y exclusivo, con diferencias claras.
6. Destinos agrupados por zona, con tarjetas visuales livianas.
7. Bloque de confianza con información verificable: equipaje, mascotas, atención, medios de pago y condiciones.
8. Preguntas frecuentes.
9. Contacto y WhatsApp reales, una vez confirmado el número.
10. Pie con datos de empresa, políticas y redes verificadas.

## Interiores que necesitan revisión
- Formulario largo actual: reemplazar por flujo guiado en 3 etapas, priorizando celular.
- Panel de administración: resumen de reservas, filtros, estados de pago y auditoría; permisos exclusivos de administrador.
- Panel de chofer: solo viajes asignados, datos estrictamente necesarios y botones de estado protegidos.
- Detalle de reserva: código, recorrido, fechas, pasajeros, estado y canal de contacto; no exponer datos a terceros.
- Pagos: transferencia/alias y comprobante con estado “pendiente de verificación”; solo un administrador puede confirmar ingreso.
- Asistente Puerta Costa: widget discreto, integrado luego de asegurar las APIs; consultar reservas con código y verificación adicional.
- WhatsApp: segunda etapa, usando un canal oficial y la misma lógica de permisos.

## Reglas de contenido
- No inventar reseñas, habilitaciones, seguros, seguimiento GPS, horarios, flota, disponibilidad ni condiciones.
- No mostrar tarifas no aprobadas. La única referencia aportada hasta ahora es Constitución–Pinamar, compartido, aproximadamente ARS 90.000 por pasajero; no extrapolar.
- No publicar números de contacto ni redes hasta verificar que pertenecen al negocio.
- No mostrar “reserva confirmada” ni “pago aprobado” hasta que el backend y la verificación humana lo indiquen.

## Orden de implementación
1. Resolver hallazgos críticos de seguridad y persistencia.
2. Preparar sistema de diseño responsive (tipografía, paleta, espaciado, botones, tarjetas y estados).
3. Renovar header, hero, navegación y footer con datos verificados.
4. Rediseñar el formulario en tres etapas, conectado a APIs seguras.
5. Renovar panel de administración y panel de chofer con permisos por rol.
6. Añadir preguntas frecuentes y asistente web.
7. Integrar WhatsApp oficial.
8. Pruebas visuales y funcionales en móvil/escritorio con datos ficticios.
9. Publicar sólo tras aprobación.

## Criterios de aceptación
- No hay desbordes horizontales ni controles diminutos en móvil.
- La navegación y el CTA principal son visibles y funcionales.
- Los textos y testimonios son verificables.
- El formulario no crea una reserva al buscar disponibilidad.
- Estados de reserva y pago son inequívocos.
- Paneles no muestran datos a roles no autorizados.
- La página pasa pruebas funcionales antes de desplegar.
