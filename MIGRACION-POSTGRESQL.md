# Migración SQLite → Neon PostgreSQL

## Estado
- Proyecto Neon exclusivo: `Puerta Costa`, región `aws-sa-east-1`.
- Rama Neon de prueba: `migration-test`; la rama principal permanece sin cambios.
- Esta etapa prepara el esquema; no copia datos ni conecta Render.
- La base nueva está vacía. No se asume que las reservas antiguas estén disponibles en Render o en el repositorio.

## Correspondencia de tablas
- `reservas`: conserva identificador, datos del pasajero, viaje, butacas, importes, direcciones, coordenadas y estado de recogida.
- `viajes`: conserva estado operativo, tramo y horarios.
- `ubicaciones`: conserva última ubicación reportada por vehículo.
- `schema_migrations`: registra versiones aplicadas.

## Decisiones de diseño
- Nombres SQL en snake_case; el backend deberá mapearlos a los nombres JSON actuales para no romper el frontend.
- `butacas_seleccionadas` se guarda como JSONB.
- `mascota` se guarda como boolean.
- `total` se guarda como NUMERIC(12,2), no como texto.
- Índices para búsquedas de disponibilidad y reservas recientes.
- Restricciones de rango y unicidad para evitar viajes duplicados.
- La migración `003_reservation_integrity.sql` agrega un trigger con bloqueo transaccional por fecha/auto para rechazar destinos incompatibles, autos exclusivos ya ocupados y butacas superpuestas, incluso ante solicitudes concurrentes.
- El backend todavía debe traducir el conflicto SQL `23P01` a HTTP 409 y seleccionar/reintentar otro auto cuando corresponda.

## Procedimiento obligatorio
1. No importar las reservas antiguas: el propietario confirmó que eran ficticias.
2. Aplicar y probar las migraciones `001`, `002` y `003` primero en `migration-test`.
3. Implementar acceso PostgreSQL con `pg`, consultas parametrizadas y transacciones.
4. Adaptar el backend y mapear snake_case a los nombres JSON actuales.
5. Probar disponibilidad, conflictos simultáneos, autenticación y autorización.
6. Solo entonces configurar `DATABASE_URL` en Render y hacer un despliegue controlado.

## No hacer todavía
- No ejecutar migración sobre la rama principal de Neon.
- No cambiar variables de Render ni desplegar.
- No borrar archivos SQLite ni respaldos.
- No habilitar Mercado Pago; queda para la etapa final.
