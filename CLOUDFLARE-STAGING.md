# Cloudflare Workers — migración de staging sin costo fijo

Estado: **preparación técnica; NO desplegado**. Esta rama se creó aislada desde `security/audit-hardening`. No modifica `main`, no toca datos de Neon y no activa pagos.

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
- El backend actual usa Express 5, CommonJS, `pg.Pool` global, `express.static` con lectura desde disco y un `app.listen()` condicionado a `require.main`.

## Bloqueos de adaptación que deben resolverse antes de desplegar

1. **Ciclo de vida del servidor:** el entrypoint Worker debe enrutar cada solicitud con `handleAsNodeRequest`; no debe depender del arranque tradicional del proceso Node.
2. **Configuración por request/runtime:** los bindings de Cloudflare (Hyperdrive y secretos) no son variables de entorno Node ordinarias. Hay que inyectarlos de forma segura antes de inicializar el backend, sin filtrar secretos ni mezclar configuraciones entre requests.
3. **PostgreSQL:** Cloudflare recomienda crear un `pg.Client` por request y dejar que Hyperdrive gestione el pool del origen. El `backend/db.js` actual crea un `pg.Pool` global y requiere una adaptación y pruebas específicas. No desplegar el pool actual sin verificar su comportamiento en Workers.
4. **Archivos estáticos:** `express.static` depende del filesystem del proyecto. En Workers los HTML, JS, CSS e imágenes deben servirse desde Static Assets con una allowlist estricta. Nunca publicar `backend/`, migraciones, documentación privada, archivos de entorno o código interno.
5. **Seguridad:** Basic Auth de staging, cabeceras, CSP Report-Only, CORS, CSRF, límites de peticiones y no-store deben aplicarse también a las rutas de Static Assets protegidas. No se debe servir `admin.html`, `bootstrap.html` ni `chofer.html` saltando el middleware.
6. **Tiempo de CPU:** el límite gratuito de 10 ms puede ser insuficiente para ciertas operaciones de hashing scrypt y procesamiento. Hay que medir bootstrap/login y cargas representativas; no asumir compatibilidad sólo porque Express arranca.
7. **Uploads:** los comprobantes se guardan como BYTEA en PostgreSQL; verificar memoria, límites de request y tiempo de CPU bajo Workers antes de habilitar la carga.
8. **Servicios externos:** ORS debe permanecer deshabilitado hasta cargar una clave como secret y comprobar su uso con puntos públicos. Mercado Pago debe seguir deshabilitado.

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

Hyperdrive ya fue creado manualmente en Cloudflare y el usuario confirmó que la conexión coincide con la rama Neon `puerta-costa-staging`.

- Configuración: `puerta-costa-staging`
- Tipo: PostgreSQL, conexión pública.
- ID de configuración: `cb13cde7552246aa9bd4f0e33c7610fc`
- Base de datos: `puerta_costa`
- Host verificado: `ep-wispy-bread-b62nacdc.c-2.sa-east-1.aws.neon.tech`
- El panel mostraba estado `Inactivo` y cero consultas al momento de la verificación; esto es esperable antes de enlazar un Worker y no demuestra por sí solo un error de credenciales.

Todavía no existe un Worker desplegado ni se ha probado una consulta real desde Cloudflare hacia Neon. La configuración Hyperdrive es un recurso existente, pero esta rama **no representa todavía un despliegue funcional**. No introducir contraseñas, API tokens o connection strings en el repositorio o en el chat.

## Adaptador Worker incorporado en la rama

La rama ahora incluye un primer adaptador ejecutable, todavía pendiente de validación en runtime:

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


### Despliegue manual controlado de staging

La compilación automatizada ya se ejecuta en GitHub, pero el despliegue remoto requiere autenticar Wrangler con la cuenta Cloudflare del propietario. No se guarda ningún token en el repositorio ni en el chat.

El Worker debe existir antes de poder administrar sus secretos desde el panel. Por eso, el primer envío crea el recurso pero queda **cerrado por defecto**: sin `STAGING_BASIC_PASSWORD`, la aplicación no arranca ni entrega páginas o datos.

1. En la PC autorizada, desde la carpeta `backend`, ejecutar `npx --yes wrangler@4.177.0 login` y completar la autorización en Cloudflare.
2. Ejecutar `npx --yes wrangler@4.177.0 deploy --config ../wrangler.jsonc`. El archivo apunta únicamente a `puerta-costa-staging`. Copiar la URL HTTPS `workers.dev` que entregue Wrangler. No compartirla ni habilitar pasajeros todavía.
3. En Cloudflare > Workers y Pages > `puerta-costa-staging` > Settings > Variables and Secrets, agregar como tipo **Secret**:
   - `STAGING_BASIC_PASSWORD`: contraseña aleatoria de al menos 24 caracteres.
   - `ADMIN_BOOTSTRAP_TOKEN`: token aleatorio fuerte y distinto.
4. Agregar `PUBLIC_BASE_URL` como variable con la URL HTTPS exacta de `workers.dev`, sin barra final. Dejar `ALLOWED_ORIGINS` vacío para same-origin; el Worker autoriza ese origen automáticamente. Guardar y desplegar los cambios desde el panel.
5. Mantener `ORS_API_KEY` sin configurar si aún no se tiene una clave; el cálculo de rutas permanecerá cerrado hasta configurarla como Secret. Mercado Pago continúa deshabilitado.
6. Abrir `/bootstrap.html` por HTTPS y crear el primer administrador con el token de inicialización y una contraseña propia de al menos 12 caracteres.
7. Cuando el administrador se haya creado correctamente, eliminar el Secret `ADMIN_BOOTSTRAP_TOKEN` desde Settings > Variables and Secrets; el bootstrap ya no debe quedar habilitado.
8. Ejecutar el smoke test remoto y revisar CPU de login/bootstrap bajo el límite Free antes de considerar staging aprobado.

No fusionar el PR ni modificar DNS, dominio, pagos o producción durante este proceso.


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
