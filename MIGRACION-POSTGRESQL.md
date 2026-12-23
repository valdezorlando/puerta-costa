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
- Las reservas deben crearse en transacción al asignar auto/butacas, para evitar sobreventa concurrente.

## Procedimiento obligatorio
1. Confirmar si existe una base SQLite con reservas reales en el servicio anterior o en un respaldo del propietario.
2. Hacer respaldo verificable antes de migrar datos.
3. Aplicar y probar esta migración primero en `migration-test`.
4. Implementar acceso PostgreSQL con `pg` y consultas parametrizadas.
5. Comparar conteos y muestras anonimizadas entre origen y destino.
6. Solo entonces configurar `DATABASE_URL` en Render y hacer un despliegue controlado.

## No hacer todavía
- No ejecutar migración sobre la rama principal de Neon.
- No cambiar variables de Render ni desplegar.
- No borrar archivos SQLite ni respaldos.
- No habilitar Mercado Pago; queda para la etapa final.
