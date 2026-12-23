# Sistema de opiniones y reseñas — Puerta Costa

## Objetivo
Permitir que pasajeros que hayan realizado un viaje compartido o exclusivo publiquen una opinión sobre su experiencia, con moderación humana obligatoria desde el panel de administración.

Este documento define el alcance funcional y los controles. No habilita publicación pública ni modifica producción.

## Flujo del pasajero
1. Una reserva debe alcanzar el estado de viaje finalizado para habilitar una invitación de reseña.
2. El pasajero accede mediante un enlace o código de un solo uso asociado a esa reserva. No se debe permitir enviar reseñas públicas anónimas sin verificar una reserva.
3. Se permite una reseña por reserva. Si se habilita una edición posterior, debe conservarse el historial y volver a estado pendiente.
4. El formulario solicita puntuación de 1 a 5 estrellas y comentario opcional. No debe exigir una opinión positiva.
5. Al enviar, la reseña queda pendiente y el pasajero recibe confirmación de recepción, no de publicación.

## Moderación desde el panel de administración
La sección se llamará **Opiniones y reseñas** y mostrará pendientes, publicadas y rechazadas, con búsqueda por fecha, puntuación y código de reserva. La puntuación promedio se calcula únicamente con reseñas publicadas e indica la cantidad de opiniones.

Acciones: **Aprobar y publicar**, **Rechazar** (motivo interno obligatorio), **Ocultar** (sin borrar el historial) y **Responder** (opcional, con fecha y autor).

Toda acción administrativa requiere sesión autenticada y rol administrador, validación CSRF/Origin y registro de quién hizo el cambio y cuándo.

## Criterios de moderación y transparencia
- Todas las reseñas válidas, positivas, neutras o negativas, reciben el mismo tratamiento.
- No rechazar una opinión por ser negativa, por mencionar un problema o por no coincidir con la empresa.
- Motivos admisibles de rechazo: spam, suplantación o falsedad demostrable, contenido ajeno al viaje, amenazas/acoso, discriminación, datos personales sensibles o información privada de terceros, enlaces maliciosos o contenido ilegal.
- No editar el texto del pasajero para cambiar su sentido. Si requiere corrección por datos privados, solicitar una versión corregida o rechazar con motivo claro.
- No publicar teléfonos, direcciones, datos de pago, códigos de reserva ni información de otros pasajeros.
- Mostrar nombre reducido o alias; nunca teléfono ni nombre completo por defecto.
- La etiqueta **Viaje verificado** sólo aparece si existe una reserva finalizada vinculada.
- Conservar el texto original y el registro de moderación. No borrar automáticamente reseñas rechazadas.

## Modelo de datos previsto
Crear una migración posterior, sólo en la rama y base de pruebas:
- resenas: id, reserva_id (FK única), puntuacion (1..5), comentario, estado (pendiente, aprobada, rechazada, oculta), nombre_publico, creada_en, actualizada_en, moderada_por, moderada_en y motivo_rechazo.
- resenas_eventos: historial append-only de envío, aprobación, rechazo, ocultamiento y respuesta; actor, fecha y metadatos mínimos.
- Restricción única por reserva para impedir duplicados.
- Validación de servidor para aceptar reseñas sólo de reservas finalizadas.
- Índices por estado y fecha para la cola administrativa.

Los nombres y tipos definitivos se alinearán con el esquema PostgreSQL existente antes de escribir la migración.

## API prevista
- POST /reservas/:id/resena: requiere prueba de titularidad mediante token de invitación de un solo uso; crea estado pendiente.
- GET /admin/resenas?estado=pendiente: sólo administrador.
- PATCH /admin/resenas/:id/moderacion: sólo administrador; acciones aprobar, rechazar u ocultar, con motivo cuando corresponda.
- POST /admin/resenas/:id/respuesta: sólo administrador.
- GET /resenas: público; devuelve exclusivamente reseñas aprobadas y campos públicos mínimos.

No exponer listados internos, identificadores de pasajeros, reservas, teléfonos, direcciones ni notas de moderación en endpoints públicos.

## Pruebas obligatorias
- Reserva no finalizada no puede enviar reseña.
- Token inexistente, vencido o reutilizado no puede enviar reseña.
- Una reserva no puede generar más de una reseña.
- Reseña pendiente, rechazada u oculta nunca aparece en la web pública ni en el promedio.
- Sólo administrador puede aprobar, rechazar, ocultar o responder.
- Una opinión negativa válida puede aprobarse y publicarse.
- La salida pública no contiene datos personales ni identificadores internos.
- Cada decisión administrativa queda auditada.

## Orden de implementación
1. Terminar autenticación, autorización y migración PostgreSQL del backend.
2. Implementar y probar la transición de reserva a viaje finalizado.
3. Crear migración de reseñas en la rama/base de pruebas.
4. Implementar API protegida y tokens de invitación de un solo uso.
5. Añadir la sección de moderación al panel administrativo autenticado.
6. Añadir la sección pública de opiniones aprobadas.
7. Ejecutar pruebas de privacidad, autorización, duplicados y moderación antes de cualquier despliegue.

## Estado
**Especificación definida; implementación pendiente.** No mostrar una sección ficticia ni afirmar que las reseñas ya están operativas hasta completar backend, panel y pruebas.

## Estado de implementación — 22/12/2026

La migración SQL 005 ya creó en Neon `migration-test` las tablas `resena_invitaciones`, `resenas` y `resenas_eventos`, con token hash único, una reseña por reserva, puntaje 1–5, estados de moderación, respuesta y registro de eventos. Un trigger de base exige que la reserva esté en estado `finalizada` al crear o cambiar la reserva asociada a una reseña.

Esto es únicamente la capa de datos. Todavía faltan endpoints, emisión/consumo seguro de invitaciones, interfaz de moderación, protección por rol admin y pruebas de API. No presentar las reseñas como disponibles al público hasta completar esas partes.


## API y pantalla candidatas (23/12/2026)

Se implementaron en `backend/server-postgres.js` las rutas candidatas de invitación manual, envío con token de un solo uso, lectura pública sólo de publicadas, cola admin, moderación y respuesta. Se añadieron `opinar.html/opinar.js` y una sección de moderación en `admin.html/admin.js`. La invitación sólo se puede generar para reserva finalizada y requiere `PUBLIC_BASE_URL` HTTPS. Estas rutas aún no están activas porque el servidor PostgreSQL sigue separado del punto de entrada SQLite; no se desplegó.
