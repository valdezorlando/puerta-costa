# Configuración del backend PostgreSQL — Puerta Costa

Estado: candidato en `security/audit-hardening`. No configurar en producción ni desplegar todavía.

## Dependencias y comandos

Desde la carpeta `backend`:

```bash
npm ci
npm run check
npm test
npm run migrate
npm start
```

El comando `npm start` ejecuta el backend PostgreSQL (`server-postgres.js`). `npm run start:postgres` se conserva como alias. El punto de entrada SQLite heredado (`node index.js`) está deshabilitado en esta rama y no debe usarse. Estos cambios sólo pertenecen a `security/audit-hardening`; no modifican ni despliegan producción.

## Variables de entorno

| Variable | Uso |
|---|---|
| `DATABASE_URL` | Cadena de conexión PostgreSQL usando el rol restringido `pc_staging_runtime` en la rama `puerta-costa-staging`; nunca usar el propietario/admin en el proceso de la aplicación. Nunca guardar el valor en Git. |
| `NODE_ENV` | Usar `production` al publicar con HTTPS. |
| `PORT` | Puerto del servicio; Render lo proporciona. |
| `ALLOWED_ORIGINS` | Lista exacta de orígenes HTTPS separados por coma y sin barra final. Es obligatoria para operaciones administrativas: las mutaciones autenticadas exigen un encabezado Origin presente y permitido. |
| `PUBLIC_BASE_URL` | URL pública HTTPS usada en enlaces de pago y reseñas. |
| `ADMIN_BOOTSTRAP_TOKEN` | Secreto temporal, aleatorio y de un solo uso para crear el primer administrador. Retirarlo del entorno después de crear la cuenta. |
| `TRUST_PROXY` | `true` sólo si el servicio está detrás de un proxy confiable, como Render. |
| `PG_POOL_MAX` | Máximo de conexiones PostgreSQL; por defecto 10. |
| `PGSSL` | No configurar. Sólo `NODE_ENV=test` junto con `PGSSL=disable` permite desactivar TLS en el PostgreSQL efímero de CI. En staging y producción se exige validación del certificado. |
| `PGSSL_CA` | CA en formato PEM opcional si el proveedor usa una autoridad privada. Mantiene `rejectUnauthorized: true`; no usar para desactivar la validación. |
| `ORS_API_KEY` | Clave privada de OpenRouteService. Sólo servidor; nunca incluirla en Git, HTML, JavaScript del navegador ni respuestas HTTP. Dejar vacía/desconfigurada mantiene el cálculo deshabilitado. |

Los parámetros TLS `ssl`, `sslmode`, `sslcert`, `sslkey`, `sslrootcert`, `sslnegotiation` y `uselibpqcompat` se eliminan de `DATABASE_URL` antes de crear el pool, para que no puedan reemplazar la política TLS del backend. Si se requiere una CA privada, usar `PGSSL_CA`.
No configurar `MP_ACCESS_TOKEN`: Mercado Pago permanece deshabilitado. El primer cobro es transferencia manual, con aprobación humana.

## Inicialización

1. Configurar `DATABASE_URL` con el usuario `pc_staging_runtime` de la rama `puerta-costa-staging`. El rol ya fue creado con lectura/escritura en `public`, sin permiso `CREATE`.
2. Ejecutar `npm run migrate` y verificar las dieciséis migraciones.
3. Configurar temporalmente `ADMIN_BOOTSTRAP_TOKEN` con un secreto aleatorio largo.
4. Abrir `/bootstrap.html` mediante HTTPS y crear el usuario administrador.
5. Retirar `ADMIN_BOOTSTRAP_TOKEN` del entorno y reiniciar el servicio.
6. Ingresar a `/admin.html`, cambiar la contraseña inicial y crear cuentas de chofer.
7. No cargar datos reales ni abrir pagos hasta completar pruebas de integración.

## Datos de comprobantes

Los archivos PDF, PNG y JPEG se guardan en la tabla privada `comprobantes` como BYTEA, con límite de 5 MiB por archivo. Sólo un administrador autenticado puede descargarlos. No se habilitó Object Storage externo.

## Pendientes antes de publicar

- Aprobación de proveedor de rutas y tratamiento de coordenadas de pasajeros.
- La pantalla de administración ya permite comparar recorrido actual y propuesto con coordenadas JSON verificadas; falta validarlo con un ORS_API_KEY real en staging y con recorridos de prueba autorizados.\n- Pruebas HTTP de extremo a extremo del consentimiento y de la oferta/confirmación de salida directa.
- Pruebas de integración de la API contra `migration-test` con `DATABASE_URL` de prueba.
- Configuración de variables en el servicio de staging y pruebas de extremo a extremo.
- Confirmación de dominio/orígenes HTTPS y aprobación de publicación.
- Revisión final de credencial antigua de Mercado Pago antes de habilitar cualquier pago online.

## Motor de rutas — proveedor y umbral aprobados

El titular autorizó OpenRouteService Standard y un umbral de **15 minutos** para advertir un recorrido extendido. El adaptador aislado está en `backend/routing.js`; acepta únicamente listas de coordenadas `[longitud, latitud]`, solicita métricas de duración/distancia y no adjunta nombres, teléfonos, direcciones ni identificadores de reservas. No registra coordenadas ni cuerpos de solicitud.

La clave se configura como `ORS_API_KEY` en el entorno del servidor, nunca en Git ni en el navegador. Sin esa clave, el adaptador falla de forma cerrada y no realiza llamadas. El módulo aún no está conectado al flujo de asignación: **todavía no se envían coordenadas a ORS**.

La comparación usa dos recorridos: ruta actual y ruta propuesta con la nueva parada. Si el tiempo adicional redondeado hacia arriba alcanza 15 minutos, el resultado exige consentimiento expreso. La integración debe persistir el cálculo y la respuesta del pasajero en la reserva; si rechaza, debe ofrecer una salida directa disponible y esperar confirmación. No se confirma ni asigna automáticamente por el mero cálculo.

Antes de habilitar llamadas reales: actualizar la política de privacidad para informar el tratamiento de coordenadas, incorporar atribución visible a OpenRouteService/HeiGIT y cumplir CC-BY-SA 4.0. El límite operativo y la disponibilidad del proveedor deben tratarse como externos: ante error, timeout o falta de clave, no inventar tiempos y derivar a revisión manual.

\n## Consentimiento de recorridos extendidos — candidato\n\nLa migración `012_detour_consent_state` incorpora estados persistentes para la evaluación, aceptación/rechazo y alternativa directa. El administrador autenticado puede evaluar un desvío mediante `POST /admin/reservas/:id/evaluar-recorrido`, enviando dos listas de coordenadas revisadas: `originalCoordinates` y `proposedCoordinates`, en formato `[[lng,lat], ...]`. El servidor consulta OpenRouteService y, si el extra alcanza 15 minutos, genera un enlace de un solo uso en `/recorrido.html` con vencimiento de 48 horas. El pasajero acepta o rechaza expresamente; el sistema no confirma la reserva.\n\nSi rechaza, administración puede ofrecer una salida futura directa mediante `POST /admin/reservas/:id/alternativa-directa` con `viajeId` y `paradaId`. La salida debe estar sin iniciar, ser de ida, tener parada coincidente con el destino y una fecha posterior a la solicitada. El pasajero debe confirmar esa alternativa desde el mismo tipo de enlace. La asignación queda bloqueada mientras la decisión esté pendiente, rechazada, en revisión manual o la alternativa no esté confirmada. La migración 013 cambia el estado predeterminado de toda reserva nueva a revisión manual: sólo una evaluación ORS por debajo del umbral o una revisión directa manual documentada habilita la asignación ordinaria.\n\n**Límite actual:** la pantalla de administración todavía no construye ni envía automáticamente las dos listas de coordenadas; la evaluación requiere una acción operativa autenticada y coordenadas verificadas. No usar coordenadas aproximadas ni cargar direcciones o datos personales en el proveedor. Si faltan puntos, falla el proveedor o no está configurada la clave, el sistema deriva a revisión manual. La oferta de salida directa también requiere que administración compruebe disponibilidad real antes de enviarla.\n\nLa acción manual `POST /admin/reservas/:id/confirmar-recorrido-directo` requiere un motivo de 20 a 500 caracteres y registra usuario/fecha. Sólo puede usarse cuando el administrador comprobó que el recorrido es directo; no sirve para aceptar desvíos ni reemplaza el consentimiento del pasajero.\n\nLa migración 014 actualiza la integridad de butacas para que las reservas canceladas no sigan bloqueando asientos en futuras asignaciones. La oferta de una alternativa directa también comprueba conflictos de butacas/exclusividad bajo bloqueo transaccional antes de enviarla; el trigger vuelve a comprobar al asignar, por si la disponibilidad cambia después de la aceptación.\n

## Descenso alternativo con aceptación

Cuando una salida del mismo día no llega al destino solicitado, administración puede proponer una parada alternativa sólo para solicitudes de ida sin vuelta contratada. El pasajero recibe el nombre del destino solicitado, la parada propuesta y un aviso de que el tramo restante queda fuera del servicio y no está garantizado por Puerta Costa. La asignación sólo se habilita después de su aceptación expresa y queda limitada a esa parada exacta. Si rechaza o el enlace vence, no se asigna.

Esta opción no está habilitada para reservas ida/vuelta. No debe ofrecerse una parada insegura, no verificada o sin acceso público; la revisión de la parada y su idoneidad es responsabilidad operativa de administración. No se promete ni se sugiere transporte de continuación.

## Limitador de solicitudes y proxy — condiciones de despliegue

El servidor incluye un limitador en memoria por proceso: 12 solicitudes por minuto compartidas entre las rutas `/auth` y los intentos fallidos de Basic Auth del staging (compartidos entre páginas protegidas), y 240 solicitudes por minuto compartidas para las demás rutas por IP cliente. La ventana es de 60 segundos; al responder 429 incluye `Retry-After`. El almacenamiento tiene un máximo de 10.000 claves y, cuando se llena, expulsa la menos reciente. Esta expulsión puede reiniciar un contador y los contadores se pierden al reiniciar el proceso; tampoco se comparten entre instancias. El limitador se aplica antes del desafío Basic Auth para impedir que los intentos fallidos de acceso al staging queden fuera del contador. Es una defensa básica y acotada en memoria, no un control distribuido ni una protección DDoS. Antes de escalar horizontalmente o recibir tráfico significativo, añadir un límite compartido en CDN/WAF o almacenamiento distribuido y probarlo con la topología real.

En Render, configurar `TRUST_PROXY=true` para que Express confíe en el salto de proxy configurado en el código y pueda obtener la IP cliente correcta. No copiar esta opción a un despliegue directo o detrás de una cadena de proxies distinta sin revisar primero la topología; una configuración incorrecta puede hacer que todos los usuarios compartan IP o permitir suplantación de IP mediante encabezados reenviados.

## Lista de configuración para un staging aislado en Render

No crear el servicio conectado a producción. Usar una rama de Neon de prueba (`migration-test`) y un servicio independiente. Cargar los secretos directamente en el panel de Render; no copiarlos a Git, tickets ni conversaciones.

1. Repositorio y rama: `valdezorlando/puerta-costa`, rama candidata `security/audit-hardening`; Root Directory: `backend`; runtime Node.js 22; Build Command: `npm ci`; Start Command: `npm run staging:smoke && npm start`. No ejecutar migraciones con el rol de aplicación.
2. Variables no secretas: `NODE_ENV=production`, `APP_STAGE=staging`, `TRUST_PROXY=true`, `DETOUR_CONSENT_THRESHOLD_MINUTES=15`, `PUBLIC_BASE_URL` con la URL HTTPS del servicio de staging, y `ALLOWED_ORIGINS` con el origen HTTPS exacto del frontend, sin barra final.
3. Secretos en el panel: `DATABASE_URL` de la rama de Neon de prueba; `STAGING_BASIC_USER`; `STAGING_BASIC_PASSWORD` de al menos 24 caracteres; `ADMIN_BOOTSTRAP_TOKEN` temporal, aleatorio y de un solo uso. Configurar `ORS_API_KEY` sólo cuando se vaya a probar ORS y esté aprobada la comunicación de coordenadas.
4. Mantener `PGSSL` sin definir en staging. No configurar `PGSSL_REJECT_UNAUTHORIZED=false`. No cargar `MP_ACCESS_TOKEN`: Mercado Pago debe permanecer deshabilitado.
5. Confirmar que `/health` responde sin filtrar secretos y que el resto del staging exige Basic Auth. Las 16 migraciones ya están aplicadas en la rama staging. El inicio ejecuta `npm run staging:smoke`: comprueba las variables de staging, TLS real de la conexión PostgreSQL, el rol restringido (sin permiso CREATE), permisos de tablas/secuencias, todas las migraciones y tablas requeridas. Exige `ALLOWED_ORIGINS` con un único origen idéntico al de `PUBLIC_BASE_URL`, `PGSSL` sin configurar, sin `PGSSL_REJECT_UNAUTHORIZED=false` y sin `MP_ACCESS_TOKEN`. Si `ORS_API_KEY` está configurada, prueba una ruta entre puntos públicos de Buenos Aires sin datos de pasajeros; para hacer ORS obligatorio, establecer `STAGING_REQUIRE_ORS=true`. Después crear el primer administrador, retirar `ADMIN_BOOTSTRAP_TOKEN`, y validar login, CSRF/Origin, reservas, reseñas, pagos ficticios, consentimiento, comprobantes y cabeceras desde navegador.
6. Ejecutar pruebas de TLS contra Neon, validar IP cliente/rate limit, backups y restauración. Registrar las violaciones CSP en navegador antes de cambiar Report-Only a enforce.

La conexión actual de Render no muestra servicios para este proyecto. Este documento es una guía de configuración; no implica que el staging exista ni que alguna variable haya sido cargada.



## Estado del entorno de validación — 23 de diciembre de 2026

- Neon: rama aislada `puerta-costa-staging` creada como hija de `migration-test`; las 16 migraciones aparecen aplicadas y las tablas sensibles verificadas estaban vacías al preparar staging.
- Recuperación: se creó `puerta-costa-restore-check` desde un punto temporal de la rama staging; se verificó que recuperó el mismo esquema/migraciones y que los registros sensibles seguían vacíos. Esto valida recuperación PITR por rama; no es una prueba de snapshot manual.
- Plan gratuito: Neon rechazó proteger ramas y crear snapshot manual desde la rama hija; esas funciones requieren otro plan o rama raíz.
- Render: la cuenta respondió `402 billing_suspended` al crear el servicio. No existe servicio staging publicado; regularizar la facturación desde Render antes de iniciar el servicio.
- No se realizó una conexión de aplicación desde Render, ni se verificaron cabeceras HTTP, Basic Auth, cookies, navegación real o una llamada ORS autenticada. La consulta administrativa MCP no sustituye la comprobación TLS de la aplicación.
- Cuando Render esté disponible, configurar el servicio sólo con la rama `puerta-costa-staging`, variables del runbook y secretos ingresados directamente en el panel. No configurar Mercado Pago ni conectar la rama principal.


### Política de privilegios de base de datos para staging

- Se creó el rol `pc_staging_runtime` sólo en la rama Neon `puerta-costa-staging`, con acceso `read_write` limitado a la base `puerta_costa` y el esquema `public`.
- Verificación de permisos en Neon: `USAGE=true`, `CREATE=false`; lectura/escritura en las 14 tablas requeridas y `USAGE` en las 12 secuencias confirmados. El control de arranque también exige permisos sobre todas las tablas y secuencias que usa la aplicación. Sus validaciones de entorno tienen pruebas unitarias en `backend/test/staging-smoke.test.js`.
- No configurar el propietario de la base como `DATABASE_URL` de la aplicación. Las migraciones requieren privilegios DDL; deben aplicarse fuera del proceso web con una conexión de propietario/admin, y después arrancar la aplicación con `pc_staging_runtime`.
- El secreto de conexión del rol se recupera desde Neon al configurar el servicio; no se guarda en Git ni se imprime en logs.


### Verificación automatizada de cabeceras y configuración — run 236

- GitHub Actions run [236](https://github.com/valdezorlando/puerta-costa/actions/runs/51255842967), commit `800092349ad484148cb55d746ebd4a2a3d8e9bce`: `success`.
- `npm audit --omit=dev --audit-level=high`: 0 vulnerabilidades.
- `npm run check`: correcto; `npm test`: 45 aprobadas, 0 fallidas.
- La prueba HTTP comprueba `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, HSTS, ausencia de `X-Powered-By`, cacheo de Basic Auth y CSP en modo Report-Only.
- Se agregaron siete pruebas unitarias a la política de inicio: exige Node en producción, Basic Auth largo, HTTPS/origen exacto, PostgreSQL con verificación TLS, umbral válido y pagos online deshabilitados.
- Esta verificación usa PostgreSQL efímero de CI. No prueba todavía el certificado TLS de Neon desde Render ni los encabezados emitidos por el proxy real.


## Verificación HTTP remota después del despliegue de staging

Una vez que Render esté activo y se haya confirmado el usuario Basic Auth, ejecutar desde un equipo confiable y con conexión HTTPS:

```bash
STAGING_BASE_URL=https://<servicio-staging>.onrender.com \\
STAGING_BASIC_USER='<usuario-basic>' \\
STAGING_BASIC_PASSWORD='<contraseña-basic>' \\
npm run staging:http-check
```

El comprobador remoto:

- solicita `/health` sin credenciales y verifica PostgreSQL y las cabeceras de seguridad, incluido HSTS;
- confirma que `/admin.html` exige Basic Auth;
- recorre las páginas HTML públicas y revisa los enlaces/recursos internos del mismo origen;
- comprueba que las API de administración y chofer siguen requiriendo sesión de aplicación;
- verifica que documentación, backend y migraciones no sean servidos como archivos públicos;
- comprueba que `POST /crear-pago` siga respondiendo 503 y no habilite Mercado Pago.

No crea reservas, usuarios, pagos ni comprobantes y no modifica la base. No imprime usuarios, contraseñas ni encabezados Basic Auth.

Este chequeo no sustituye la navegación interactiva de un navegador real: después de ejecutarlo, abrir el sitio y probar inicio de sesión, panel admin, panel chofer, reseñas, consentimiento de desvío y carga/revisión de un comprobante ficticio. Nunca cargar comprobantes ni datos reales en el staging.
