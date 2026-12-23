# Cloudflare Workers — migración de staging sin costo fijo

Estado: **Worker de staging desplegado, aislado y todavía no habilitado para acceso externo**. El recurso Cloudflare `puerta-costa` ejecuta el commit `9eccc31dc4eb18c45bbe9399179610d82e740e6b` desde `cloudflare/zero-cost-staging`; el último deployment figura como exitoso (versión `2e7c7d58`) y con 0% de tráfico. `workers.dev` y Preview siguen apagados. Faltan los secretos de autenticación y `PUBLIC_BASE_URL`, por lo que el smoke test remoto no puede comenzar. No modifica `main`, no usa datos reales ni habilita pagos.

## Decisión de plataforma

Cloudflare Workers Free es una alternativa de costo fijo cero y permite uso comercial sujeto a sus términos y límites publicados. Límites vigentes consultados el 23-12-2026:

- 100.000 solicitudes por día para Workers Free.
- 10 ms de CPU por invocación en Free.
- 128 MB de memoria.
- Hyperdrive está incluido en Free y limita a 100.000 consultas a base de datos por día.
- Hyperdrive Free admite aproximadamente 20 conexiones al origen por configuración.
- Al alcanzar los límites, las operaciones pueden fallar; no se debe asumir escalado ilimitado ni disponibilidad garantizada.

Fuentes oficiales:
- https://developers.cloudflare.com/workers/platform/limits/
- https://developers.cloudflare.com/hyperdrive/platform/pricing/
- https://developers.cloudflare.com/hyperdrive/platform/limits/
- https://developers.cloudflare.com/workers/databases/third-party-integrations/neon/
- https://developers.cloudflare.com/workers/tutorials/deploy-an-express-app/

## Compatibilidad confirmada

- Cloudflare documenta Express sobre Workers mediante `nodejs_compat` y la integración HTTP de `cloudflare:node`; esta rama usa `handleAsNodeRequest` para envolver cada solicitud.
- Cloudflare documenta la conexión a Neon mediante Hyperdrive.
- La dependencia actual `pg` es 8.16.3, que cumple la versión mínima documentada por Cloudflare para Hyperdrive.
- El backend conserva Express 5 y CommonJS; en Workers usa un adaptador `pg.Client` por solicitud con `AsyncLocalStorage` y Static Assets detrás de middleware. El pool tradicional se mantiene para ejecución Node.

## Riesgos y verificaciones pendientes

1. **TLS extremo a extremo:** confirmar desde el Worker, a través de Hyperdrive, que la conexión a Neon usa TLS y la identidad `pc_staging_runtime`.
2. **CPU en Workers Free:** medir bootstrap y login con scrypt bajo el límite de 10 ms; el éxito del simulador local no prueba el presupuesto CPU real.
3. **Uploads:** comprobar un comprobante ficticio menor a 5 MiB, uso de memoria y revisión administrativa.
4. **Servicios externos:** ORS permanece deshabilitado hasta disponer de una clave de staging y probar rutas con puntos públicos. Mercado Pago permanece deshabilitado.
5. **Operación:** probar reservas, asignaciones, reseñas/moderación, CSRF, roles, cookies, cabeceras, rate limit, navegación y recuperación desde backup en una rama Neon desechable.



## Arquitectura objetivo de staging

- Worker Express adaptado con `cloudflare:node` / `handleAsNodeRequest`.
- Static Assets con allowlist, sin servir el directorio backend.
- Hyperdrive conectado exclusivamente a la rama Neon `puerta-costa-staging` y con rol de mínimo privilegio.
- Variables y secretos configurados desde el panel Cloudflare, nunca en Git.
- URL `workers.dev` HTTPS como `PUBLIC_BASE_URL` y origen exacto en `ALLOWED_ORIGINS`.
- Ninguna conexión a Neon `main` ni a datos reales.
- Sin dominio propio, DNS, producción, pagos reales ni merge hasta completar pruebas y revisión humana final.

## Pruebas obligatorias antes de considerar staging listo

- Build y ejecución local con Wrangler y compatibilidad Workers.
- Pruebas de API: health, login, bootstrap de un solo uso, CSRF, roles admin/chofer, reservas, asignaciones, reseñas y moderación.
- Navegación real de todas las páginas y recursos estáticos; confirmar que rutas internas y backend no se publican.
- Verificación de TLS hacia Neon, identidad `pc_staging_runtime`, privilegios mínimos y esquema/migraciones.
- Rate limit y Basic Auth; validar headers, cookies Secure, no-store y CSP en navegador.
- Prueba ORS sólo con landmarks públicos y clave de staging.
- Upload de comprobante ficticio de menos de 5 MiB y revisión administrativa.
- Prueba de carga dentro de límites Free y comportamiento seguro al superar límites.
- Backup lógico y restauración comprobada en una rama Neon desechable.

## Situación actual

- Worker: `puerta-costa` (nombre del recurso Cloudflare).
- Repositorio y rama conectados: `valdezorlando/puerta-costa` / `cloudflare/zero-cost-staging`.
- Último deployment: versión `2e7c7d58`, exitoso, commit `9eccc31dc4eb18c45bbe9399179610d82e740e6b`; tráfico asignado: 0%.
- Hyperdrive: `puerta-costa-staging`, ID `cb13cde7552246aa9bd4f0e33c7610fc`, base `puerta_costa`, host Neon `ep-wispy-bread-b62nacdc.c-2.sa-east-1.aws.neon.tech`.
- Neon staging: 16 migraciones aplicadas; rol runtime con LOGIN y sin superuser/CREATEDB/CREATEROLE/REPLICATION/BYPASSRLS ni CREATE sobre `public` o la base. `schema_migrations` es de solo lectura; `pagos_eventos` y `resenas_eventos` no permiten UPDATE/DELETE.
- Las tablas funcionales están vacías: sin usuarios, reservas, viajes, reseñas, pagos ni comprobantes.
- Variables de Cloudflare presentes: `APP_STAGE`, `DETOUR_CONSENT_THRESHOLD_MINUTES`, `NODE_ENV`, `PC_WORKERS_RUNTIME`, `STAGING_BASIC_USER`, `TRUST_PROXY`. Binding `HYPERDRIVE` presente.
- **No hay secretos cifrados configurados**. Faltan `STAGING_BASIC_PASSWORD`, `ADMIN_BOOTSTRAP_TOKEN` y la variable `PUBLIC_BASE_URL`.
- `workers.dev` y Preview URLs están desactivados. No hay dominios personalizados ni rutas de zona.

La configuración de Hyperdrive existe, pero todavía no se ha ejecutado una solicitud real desde el Worker a Neon. La verificación directa del conector de Neon no sustituye la prueba TLS y de consulta desde Cloudflare.

## Adaptador Worker incorporado en la rama

La rama incluye el adaptador Worker y pasó las pruebas automatizadas y el simulador local de Workers; la validación remota con Hyperdrive sigue pendiente:

- `worker.mjs` usa el servidor HTTP de Workers con `handleAsNodeRequest` y monta la app Express existente.
- `backend/worker-db.js` crea un `pg.Client` por solicitud, con aislamiento mediante `AsyncLocalStorage`; las consultas y transacciones de una misma solicitud comparten cliente y éste se cierra al finalizar.
- `backend/db.js` conserva el pool tradicional para Node y selecciona el adaptador por solicitud sólo cuando `PC_WORKERS_RUNTIME=1`.
- El binding `ASSETS` sirve los archivos estáticos después de que Express aplique Basic Auth, cabeceras y allowlist. `.assetsignore` limita lo que se empaqueta; no se incluye el backend ni la documentación.
- `wrangler.jsonc` enlaza el Hyperdrive ya creado. La configuración usa el entorno staging y no habilita Mercado Pago.

### Configuración requerida en Cloudflare antes del primer acceso

Configurar desde Workers > Settings > Variables and Secrets (no guardar secretos en Git):

- Variable: `STAGING_BASIC_USER` (nombre de usuario de acceso al staging).
- Secret: `STAGING_BASIC_PASSWORD` (mínimo 24 caracteres).
- Secret: `ADMIN_BOOTSTRAP_TOKEN` (token aleatorio fuerte, para crear el primer administrador una sola vez).
- Variable: `PUBLIC_BASE_URL` (URL HTTPS exacta `workers.dev` que entregue Cloudflare después del primer despliegue).
- Variable opcional: `ALLOWED_ORIGINS` (orígenes HTTPS adicionales, separados por coma; el mismo origen se reconoce automáticamente).
- Secret opcional: `ORS_API_KEY`; dejar sin configurar hasta que se pruebe el servicio de rutas.

El Worker no debe exponerse públicamente hasta que Basic Auth esté configurado. El primer despliegue sólo puede ser staging y debe probarse antes de cualquier publicación o dominio.

### Validación automatizada agregada

El workflow ejecuta pruebas unitarias de aislamiento de conexiones y un `wrangler deploy --dry-run` para compilar el bundle sin desplegarlo. Esto no reemplaza el smoke test remoto contra Hyperdrive ni las pruebas reales de login, scrypt, reservas, pagos manuales, reseñas, assets y restauración.


### Habilitación controlada pendiente

La integración Git de Cloudflare ya desplegó el Worker desde la rama de staging. No hace falta ejecutar Wrangler ni crear otro Worker. El recurso existe, pero sus URLs públicas siguen desactivadas y el último deployment tiene 0% de tráfico.

Antes de habilitar `workers.dev` se deben agregar desde Workers & Pages > `puerta-costa` > Settings > Variables and Secrets:

- Secret `STAGING_BASIC_PASSWORD`: contraseña aleatoria de al menos 24 caracteres.
- Secret `ADMIN_BOOTSTRAP_TOKEN`: token aleatorio fuerte y distinto.
- Variable `PUBLIC_BASE_URL`: `https://puerta-costa.lapampayelombu-bac.workers.dev` (sin barra final).
- `STAGING_BASIC_USER` ya está presente como variable de texto (`pc-staging`).
- No configurar `ORS_API_KEY` por ahora; dejar Mercado Pago deshabilitado.

Una vez guardados los dos secretos y `PUBLIC_BASE_URL`, habilitar `workers.dev` sólo para ejecutar pruebas de staging. Basic Auth debe proteger todas las páginas y APIs salvo `/health`. Crear el primer administrador en `/bootstrap.html` con el token de inicialización; después eliminar inmediatamente `ADMIN_BOOTSTRAP_TOKEN` del panel y volver a desplegar. Mantener Preview URLs apagadas.

No fusionar el PR ni modificar DNS, dominio propio, pagos o producción durante este proceso.

### Refuerzo aplicado en Neon staging (23-12-2026)

En la rama aislada `puerta-costa-staging` se verificó que:
- Las 16 migraciones del proyecto están aplicadas.
- Las tablas funcionales están vacías; no se copiaron reservas, usuarios, viajes, reseñas, pagos ni comprobantes de prueba.
- El rol `pc_staging_runtime` puede iniciar sesión, no es superusuario, no puede crear bases ni roles y no puede crear objetos en `public`.
- Se retiraron a ese rol los permisos INSERT/UPDATE/DELETE de `schema_migrations`; conserva lectura para la verificación del arranque.
- Se retiraron UPDATE/DELETE sobre `pagos_eventos` y `resenas_eventos`; conserva SELECT/INSERT para mantener los registros de auditoría append-only.

La verificación de TLS real desde Cloudflare hacia Neon sigue pendiente del primer Worker con Hyperdrive. Una consulta directa ejecutada por el conector de administración no sustituye esa prueba de extremo a extremo.


### Integración Git de Cloudflare (23-12-2026)

- Worker existente: `puerta-costa` (nombre inmutable del recurso Cloudflare).
- Repositorio conectado: `valdezorlando/puerta-costa`.
- Rama de producción de la integración: `cloudflare/zero-cost-staging`.
- Directorio raíz: `/`.
- Build command: `npm --prefix backend ci --no-audit --no-fund` para instalar el lockfile y las dependencias reales del backend antes de empaquetar.
- Deploy command: `npx wrangler deploy` (Wrangler se ejecuta una sola vez).
- `workers_dev` y preview URLs permanecen desactivados en `wrangler.jsonc`; las URLs públicas del panel siguen apagadas hasta completar los secretos y el smoke test remoto.
