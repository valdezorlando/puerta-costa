# Puerta Costa — staging Cloudflare + Neon

Estado verificado: **staging desplegado, aislado y cerrado al acceso externo**. Las credenciales Basic Auth y bootstrap fueron recreadas como Secrets según confirmación del propietario; la presencia y uso efectivo deben validarse con un despliegue y smoke test remoto. Este documento refleja la rama `cloudflare/zero-cost-staging` y no autoriza publicar producción.

## Estado actual verificado (23-12-2026)

- Repositorio: `valdezorlando/puerta-costa`.
- Rama de staging: `cloudflare/zero-cost-staging`.
- PR: [#1](https://github.com/valdezorlando/puerta-costa/pull/1), abierto, en borrador y sin fusionar.
- Último commit de código previamente desplegado: `30246f9d4b487c098903d6e993d273b4366769f3`. La rama contiene cambios posteriores; el deployment no se considera actualizado hasta verificarlo.
- Cloudflare Worker: `puerta-costa`; último deployment observado: versión `b19761ff`, estado exitoso, 49 segundos, 0% de tráfico.
- GitHub Actions para el último commit: ejecución `51442162858`, conclusión `success`.
- Hyperdrive: binding `HYPERDRIVE` conectado a `puerta-costa-staging`; Static Assets binding `ASSETS` presente.
- Cloudflare variables observadas: `PUBLIC_BASE_URL`, `STAGING_BASIC_USER`, `APP_STAGE`, `DETOUR_CONSENT_THRESHOLD_MINUTES`, `NODE_ENV`, `PC_WORKERS_RUNTIME` y `TRUST_PROXY`.
- **Credenciales:** el propietario confirmó que `STAGING_BASIC_PASSWORD` y `ADMIN_BOOTSTRAP_TOKEN` fueron recreados como Secrets cifrados. No se leen ni se copian sus valores. Su validación funcional remota sigue pendiente.
- `workers.dev` y Preview URLs: mantener desactivados hasta confirmar Secrets y Basic Auth. No hay dominio personalizado ni rutas de producción.
- No se habilitó acceso externo ni se asignó tráfico.

## Neon staging

- Proyecto: `rough-leaf-64760282`.
- Rama: `puerta-costa-staging` (`br-morning-brook-b6vxae6q`).
- Base: `puerta_costa`.
- 16 migraciones aplicadas y 15 tablas públicas.
- Las tablas funcionales permanecen vacías; no se copiaron datos reales.
- Consulta de solo lectura ejecutada como `pc_staging_runtime`: rol efectivo correcto, base `puerta_costa`, PostgreSQL 17.12.
- El rol no es superusuario ni tiene CREATEDB, CREATEROLE, REPLICATION o BYPASSRLS; no puede crear objetos en la base.
- `schema_migrations`: SELECT permitido; INSERT/UPDATE/DELETE denegados.
- `pagos_eventos` y `resenas_eventos`: SELECT/INSERT permitidos; UPDATE/DELETE denegados.
- La prueba anterior confirma permisos e identidad del rol en Neon. **No demuestra todavía TLS extremo a extremo desde Cloudflare Worker/Hyperdrive**.

## Arquitectura y controles implementados

- Express 5 adaptado a Cloudflare Workers mediante `worker.mjs` y `handleAsNodeRequest`.
- En Workers, `backend/worker-db.js` usa un `pg.Client` por solicitud, con aislamiento `AsyncLocalStorage`; Node conserva su pool habitual.
- Hyperdrive apunta exclusivamente a la rama Neon de staging.
- Static Assets se sirve detrás del middleware de autenticación y allowlist; backend, migraciones y documentación no deben publicarse.
- Basic Auth debe proteger todas las páginas y APIs salvo `/health`; el control es fail-closed si faltan credenciales.
- Mercado Pago y ORS permanecen deshabilitados.
- La rama incluye pruebas automatizadas y `wrangler deploy --dry-run`; el workflow más reciente terminó correctamente.

## Pasos pendientes antes de abrir staging

1. En Cloudflare Workers & Pages → `puerta-costa` → Settings → Variables and Secrets, eliminar las Variables de texto `STAGING_BASIC_PASSWORD` y `ADMIN_BOOTSTRAP_TOKEN`.
2. Crear ambas nuevamente como **Secret**, con valores aleatorios nuevos y distintos. No enviar los valores por chat.
3. Confirmar `PUBLIC_BASE_URL` como Variable y `STAGING_BASIC_USER` como Variable.
4. Verificar que `workers.dev` esté habilitado sólo para staging y que Preview URLs sigan apagadas.
5. Desplegar nuevamente y comprobar sin credenciales que `/health` responde y que las demás rutas exigen Basic Auth.
6. Ejecutar pruebas autenticadas de navegación, API, CSRF, cookies, cabeceras, rate limits, login/scrypt y conexión Hyperdrive a Neon. Confirmar TLS e identidad runtime desde el propio Worker.
7. Crear el primer administrador mediante `/bootstrap.html` con el token de un solo uso; eliminar inmediatamente `ADMIN_BOOTSTRAP_TOKEN` del Worker y volver a desplegar.
8. Probar reservas, asignaciones, consentimiento de desvíos, reseñas/moderación y comprobante ficticio. Probar backup/restauración sólo en una rama Neon desechable.
9. Mantener ORS y Mercado Pago deshabilitados hasta disponer de credenciales de staging y pruebas específicas.

## Límites de publicación

No fusionar el PR, no modificar `main`, DNS, dominio propio ni producción. No habilitar pagos reales. El proyecto no debe declararse listo para entrega pública hasta completar las verificaciones remotas anteriores y una revisión humana final.

## Costos

La configuración objetivo usa Cloudflare Workers Free y Neon staging existente. No agregar servicios pagos, saldo, tokens ni planes. Respetar los límites gratuitos de CPU, solicitudes, almacenamiento y conexiones; al alcanzar límites, fallar de forma segura.
