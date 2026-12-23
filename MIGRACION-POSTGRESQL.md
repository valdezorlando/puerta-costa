# Migración SQLite → Neon PostgreSQL

## Estado
- Proyecto Neon exclusivo: `Puerta Costa`, región `aws-sa-east-1`.
- Rama Neon de prueba: `migration-test`; la rama principal permanece sin cambios.
- Esta etapa prepara el esquema; no copia datos ni conecta Render.
- La base nueva está vacía. No se asume que las reservas antiguas estén disponibles en Render o en el repositorio.

## Correspondencia de tablas
- `reservas`: conserva identificador, datos del pasajero, viaje, butacas, importes, direcciones, coordenadas y estado de recogida.
- `viajes`: representa una salida de un vehículo en una fecha y tramo, con varios destinos/paradas, estado operativo y horarios.
- `ubicaciones`: conserva última ubicación reportada por vehículo.
- `schema_migrations`: registra versiones aplicadas.

## Decisiones de diseño
- Nombres SQL en snake_case; el backend deberá mapearlos a los nombres JSON actuales para no romper el frontend.
- `butacas_seleccionadas` se guarda como JSONB.
- `mascota` se guarda como boolean.
- `total` se guarda como NUMERIC(12,2), no como texto.
- Índices para búsquedas de disponibilidad y reservas recientes.
- Restricciones de rango y unicidad para evitar viajes duplicados.
- La migración `004_multi_destination_trips.sql` permite un único viaje por auto/fecha/tramo con múltiples destinos, agrega `viaje_paradas` y registra consentimiento de recorrido extendido y confirmación de fecha alternativa.
- La migración `004` reemplaza la regla de destino único de `003`: ahora se permiten destinos diferentes en el mismo auto/fecha; siguen bloqueándose butacas solapadas y reservas exclusivas incompatibles. La comparación de butacas convierte correctamente ambos arrays JSONB a texto.
- La migración `003_reservation_integrity.sql` agrega un trigger con bloqueo transaccional por fecha/auto para rechazar destinos incompatibles, autos exclusivos ya ocupados y butacas superpuestas, incluso ante solicitudes concurrentes.
- El backend todavía debe traducir el conflicto SQL `23P01` a HTTP 409 y seleccionar/reintentar otro auto cuando corresponda.
- La base de prueba tiene las cuatro migraciones registradas; las pruebas de multi-destino aceptaron dos destinos distintos en un mismo auto y rechazaron butacas duplicadas y contratación exclusiva incompatible. Se limpiaron las filas de prueba y la tabla `reservas` quedó vacía.

## Procedimiento obligatorio
1. No importar las reservas antiguas: el propietario confirmó que eran ficticias.
2. Aplicar y probar las migraciones `001` a `004` primero en `migration-test`.
3. Implementar acceso PostgreSQL con `pg`, consultas parametrizadas y transacciones.
4. Adaptar el backend y mapear snake_case a los nombres JSON actuales.
5. Probar disponibilidad, conflictos simultáneos, autenticación y autorización.
6. Solo entonces configurar `DATABASE_URL` en Render y hacer un despliegue controlado.

## No hacer todavía
- No ejecutar migración sobre la rama principal de Neon.
- No cambiar variables de Render ni desplegar.
- No borrar archivos SQLite ni respaldos.
- No habilitar Mercado Pago; queda para la etapa final.


## Migración 005 — pagos y reseñas (22/12/2026)

Archivo: `backend/migrations/005_payments_and_reviews.sql`.

Aplicada y verificada únicamente en Neon `migration-test` (branch `br-autumn-star-b6i7pw6t`):
- estados de reserva `solicitud`, `pendiente_confirmacion`, `confirmada`, `cancelada`, `finalizada`;
- tabla `pagos` con método inicial transferencia, importe ARS, alias de destino, comprobante y revisión administrativa;
- `resena_invitaciones` con hash único de token y expiración;
- `resenas` con puntaje, moderación, respuesta y estado;
- `resenas_eventos` para auditoría;
- trigger que impide crear/actualizar reseñas si el viaje asociado no está finalizado.

Verificación en ese corte: las cinco migraciones aparecían en `schema_migrations`, existían las cuatro tablas nuevas y `reservas` tenía 0 filas. Neon `main` no fue modificada. Las APIs y paneles se implementaron luego como candidato separado; ver `AUDITORIA-SEGURIDAD.md`.


## Migraciones 006 y 007 — tramos de ida/vuelta (22/12/2026)

- `006_round_trip_assignments`: agrega vínculo separado a la salida de vuelta, vehículo de vuelta y parada de descenso para cada tramo.
- `007_round_trip_pickups`: agrega estado/hora de recogida independiente para la vuelta.
- Ambas aplicadas únicamente en Neon `migration-test`. Verificación: migraciones 001–007 registradas, seis columnas nuevas esperadas presentes y tabla `reservas` con cero filas.


## Migraciones 008 — integridad de ida y vuelta (23/12/2026)

La migración `008_round_trip_conflict_integrity` reemplaza el trigger de conflictos para validar por separado el vehículo/fecha del tramo de ida y el vehículo/fecha del tramo de vuelta. Mantiene la compatibilidad de destinos múltiples y bloquea exclusividad o butacas solapadas dentro del mismo tramo. Aplicada sólo en Neon `migration-test`; prueba: dos reservas con butacas distintas en ambos tramos se aceptaron y una tercera que repetía butaca en el vehículo de vuelta fue rechazada. Las filas de prueba se eliminaron.


## Migraciones 009 y 010 — transferencias y comprobantes privados (23/12/2026)

- `009_transfer_receipts`: invitaciones de pago con token hash de 48 horas y tabla `comprobantes` con archivo BYTEA privado (PDF, PNG o JPEG, máximo 5 MiB), hash SHA-256 y metadatos.
- `010_payment_audit`: bitácora de solicitud, recepción, aprobación y rechazo de transferencias.
- Ambas aplicadas sólo en Neon `migration-test`. Prueba de almacenamiento: inserté un archivo PDF ficticio en la tabla, leí sus metadatos/tamaño y eliminé los registros de prueba. Verificación final: migraciones 001–010, cero reservas, cero pagos y cero comprobantes de prueba.


## Migración 011 — extras de equipaje (23/12/2026)

Agrega `reservas.extras` como JSONB validado. La solicitud conserva reposera, carpa, heladerita y maleta adicional, sin confiar en el total enviado por el navegador. Aplicada sólo en Neon `migration-test`.
