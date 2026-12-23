# Auditoría de seguridad — Puerta Costa

Fecha de revisión: 22/12/2026
Rama de trabajo: `security/audit-hardening`
Alcance: revisión estática de `backend/index.js`, `app.js`, `index.html` y `chofer.html`.

## Estado y límites
- Esta auditoría no es una certificación ni una prueba de penetración.
- No se desplegó ningún cambio.
- La rama `main` no debe modificarse durante esta etapa.
- El backend aún no está listo para producción ni para conectarse al asistente IA.

## Corrección aplicada
- La credencial de Mercado Pago dejó de estar escrita en el código.
- El backend lee `MP_ACCESS_TOKEN` desde el entorno.
- Si no está configurada, `POST /crear-pago` responde 503 sin intentar crear un pago.
- Esta corrección no revoca la credencial que estuvo expuesta en el historial. El titular debe revocarla/rotarla en Mercado Pago y no reutilizarla.

## Hallazgos críticos

### Exposición de datos
- `GET /reservas`: devuelve el listado completo de reservas y datos personales.
- `GET /flota`: incluye reservas, nombres, teléfonos, direcciones y detalles operativos.
- `GET /chofer/:auto`: expone el itinerario y datos de pasajeros sin autenticar al chofer.
- `GET /viajes`: devuelve datos operativos de viajes.
- `GET /ubicaciones`: expone coordenadas de vehículos.
- `GET /config`: revela teléfonos administrativos y de choferes.

### Acciones sin autorización
- `POST /viajes/iniciar` y `POST /viajes/finalizar` permiten cambiar estados de viaje.
- `POST /reservas/:id/recoger` permite marcar pasajeros como recogidos.
- `POST /ubicacion` permite publicar ubicaciones de vehículos.
- `DELETE /reservas/:id` permite borrar reservas.
- Estas rutas no muestran autenticación ni autorización por rol.

### Reservas y pagos
- `POST /reservas` confía en campos enviados por el navegador, incluido `total`.
- La validación de fechas, modalidad, cantidad de pasajeros y butacas es insuficiente.
- La asignación de vehículo/butacas no está protegida por una transacción que evite carreras de reservas simultáneas.
- `POST /crear-pago` acepta monto y referencia enviados por el cliente; el importe debe salir de la reserva persistida en el servidor.
- Las URLs de retorno de Mercado Pago apuntan a localhost y no sirven para producción.

### Protección general
- CORS está abierto con `cors()` sin lista de orígenes.
- No se observa limitación de frecuencia ni configuración explícita de cabeceras de seguridad.
- SQLite se guarda en el filesystem local del servicio; en plataformas con disco efímero los datos pueden perderse al reiniciar o desplegar.
- El formulario muestra “¡Reserva confirmada!” al guardar, aunque el pago no se haya verificado.

## Orden de corrección obligatorio

1. Diseñar autenticación real con sesiones seguras y roles separados (administrador y chofer); no usar secretos incrustados en HTML.
3. Proteger todas las rutas administrativas, de chofer y de datos personales. Eliminar listados públicos.
4. Rehacer reservas con validación estricta del servidor y transacciones para disponibilidad/asignación.
5. Separar estado de reserva y estado de pago; transferencia y comprobante quedan pendientes hasta revisión humana.
6. Configurar CORS por origen, cabeceras de seguridad, límites de frecuencia y registros de auditoría.
7. Migrar a base persistente y probar restauración de copias de seguridad.
8. Añadir pruebas automatizadas de autorización, privacidad, reservas simultáneas y pagos.
9. Recién después, integrar el Asistente Puerta Costa y evaluar WhatsApp Business.
10. Como última etapa, antes de habilitar pagos o publicar producción, revocar y rotar la credencial anterior de Mercado Pago y configurar el medio de pago aprobado.

## Regla de publicación
No desplegar, cambiar DNS ni conectar el asistente a datos reales hasta resolver los hallazgos críticos y superar las pruebas de aceptación con datos ficticios.


## Evaluación para reemplazar el sistema de reservas (22/12/2026)

Se confirma que el backend SQLite actual debe ser sustituido por el backend PostgreSQL nuevo, no parcheado para producción. La revisión de la rama `security/audit-hardening` encontró:

- `backend/index.js` sigue inicializando `node:sqlite` y creando `backend/reservas.db`; todavía no usa Neon PostgreSQL.
- `backend/package.json` y `backend/package-lock.json` no incluyen `pg`; no se debe cambiar el backend a PostgreSQL dejando ambos manifiestos desincronizados.
- Las rutas de lectura de reservas, flota, viajes, ubicaciones y datos de chofer siguen expuestas sin autenticación.
- La asignación SQLite impone un destino único por vehículo y fecha; contradice el modelo nuevo de viajes con múltiples paradas y destinos.
- El precio enviado por el navegador se guarda como importe de reserva; el nuevo backend debe calcularlo/validarlo del lado servidor antes de persistir.
- El panel del chofer aún usa `?auto=N` como identidad y los paneles tienen llamadas a `localhost:3000`; ambos deben migrarse a sesión y API relativa.
- Hallazgo del formulario original: mostraba confirmación inmediata. Corregido en esta rama para informar que la solicitud queda pendiente y que no se debe pagar hasta recibir instrucciones.

### Componentes que se conservan como referencia funcional

- Formulario público: origen, destino, fechas, ida/vuelta, modalidad compartida/exclusiva, butacas, mascota, equipaje y datos de contacto.
- Mapa para indicar direcciones de recogida y destino.
- Panel administrativo: reservas, flota y mapa de ubicación en vivo, sujeto a autenticación.
- Panel del chofer: itinerario, navegación, recogidas, inicio/finalización y ubicación, limitado al vehículo asignado.
- Avisos de WhatsApp como acción iniciada por el operador; no se automatizan mensajes masivos sin consentimiento.

### Reglas del reemplazo

- Toda la implementación nueva permanece en `security/audit-hardening` y Neon `migration-test`; `main` de GitHub y Neon permanece intacta.
- No importar reservas SQLite ficticias ni borrar los archivos SQLite/respaldo durante la transición.
- Un vehículo puede llevar pasajeros a distintos destinos en una misma salida, con paradas ordenadas y conflictos de butacas controlados en PostgreSQL.
- Un recorrido extendido exige aviso claro y aceptación expresa. Si el pasajero no acepta, se ofrece una salida directa alternativa y se espera su confirmación.
- La transferencia manual con comprobante y aprobación humana queda como primer flujo de cobro. Mercado Pago permanece deshabilitado hasta la etapa final.
- No modificar Render, DNS ni publicar hasta completar backend, autenticación, paneles, reseñas y pruebas.

### Bloqueo técnico identificado

El entorno de trabajo no pudo consultar el registro npm durante esta revisión. Por eso no se debe inventar ni editar manualmente el lockfile de `pg`. La sustitución del backend debe continuar cuando se pueda generar y verificar el lockfile con el gestor de paquetes; mientras tanto, no se cambia el punto de entrada de producción ni se deja una instalación inconsistente.


## Avance técnico posterior — migración 005

Se agregó `backend/migrations/005_payments_and_reviews.sql` en la rama de trabajo y se aplicó sólo en Neon `migration-test`. Verificación posterior: migraciones 001–005 registradas, tablas `pagos`, `resena_invitaciones`, `resenas`, `resenas_eventos` presentes y cero reservas de prueba persistidas. Neon `main` no se tocó. Esto no cerraba por sí solo los hallazgos: en ese momento el backend SQLite seguía siendo el punto de entrada. Más adelante se añadieron rutas candidatas autenticadas de pagos y reseñas; aún no están activas porque no se cambió el punto de entrada.


## Backend PostgreSQL candidato y paneles (avance 23/12/2026)

Se agregaron archivos candidatos sin reemplazar todavía el punto de entrada actual:
- `backend/db.js`: pool PostgreSQL y transacciones.
- `backend/migrate.js`: ejecución ordenada y transaccional de migraciones con bloqueo asesor.
- `backend/server-postgres.js`: API aislada con sesiones, hash scrypt, roles admin/chofer, CSRF, limitación básica de solicitudes, solicitudes de reserva pendientes, gestión de salidas/paradas, panel de chofer por asignación y reseñas con invitación de un solo uso/moderación.
- `backend/domain.js` y `backend/test/domain.test.js`: validación de datos de reserva y pruebas.
- `admin.html/admin.js`, `chofer.html/chofer.js`, `opinar.html/opinar.js`: interfaces nuevas.
- El formulario público ya no afirma que una solicitud está confirmada ni muestra el botón de Mercado Pago; informa que debe verificarse.

GitHub Actions instaló `pg`, generó el lockfile consistente y ejecutó comprobación de sintaxis y 8 pruebas unitarias: 8 aprobadas, 0 fallidas. Las ejecuciones posteriores a los cambios de backend también finalizaron correctamente.

Límites aún abiertos: el servidor SQLite sigue siendo `backend/index.js` y no se cambió el comando de inicio. El candidato PostgreSQL no fue conectado a una URL de base desde CI ni desplegado. La asignación todavía es operativa/manual: falta motor de rutas reales para comparar desvíos y calcular minutos adicionales; no se debe fingir una estimación. El circuito de comprobantes y revisión manual se implementó después en el servidor candidato y usa almacenamiento privado BYTEA. El panel admin ya permite crear salidas/paradas, asignar tramos y fijar precios; falta validarlo con API conectada a la base de prueba. No hay bootstrap de administrador ejecutado ni cuentas reales creadas.


## Integridad de viajes ida/vuelta — migraciones 006–008

Se añadieron asignaciones y paradas independientes para ida y vuelta, estados de recogida por tramo y un trigger que valida exclusividad/butacas en ambos tramos. En Neon `migration-test` constan las migraciones 001–008. Prueba específica: dos reservas con butacas diferentes para el mismo vehículo/fecha/tramo fueron aceptadas; una reserva con butaca repetida sólo en el vehículo de vuelta fue rechazada; datos de prueba eliminados. La tabla `reservas` quedó vacía. Neon `main` continúa sin modificaciones.


## Transferencia manual y comprobantes

Se implementó en el backend candidato el circuito: administración fija precio y asigna todos los tramos; genera enlace temporal de pago; el pasajero ve total, seña del 20%, saldo y alias `envara2027`; sube PDF/PNG/JPEG de hasta 5 MiB; el archivo queda como BYTEA privado en PostgreSQL; administración descarga y aprueba/rechaza; sólo un pago aprobado por el importe exacto de la seña permite confirmar la reserva. La operación queda auditada en `pagos_eventos`. Mercado Pago sigue deshabilitado.

La migración 009/010 fue aplicada en `migration-test`. Prueba de tabla y archivo ficticio completada y limpiada. El endpoint y las pantallas aún no están activas en producción porque `backend/index.js` sigue siendo SQLite; falta probar la API conectada a la base mediante entorno de prueba antes de cambiar el punto de entrada.


## Datos de extras y precio orientativo

La migración 011 agrega `reservas.extras`; el formulario envía los cuatro extras y el panel admin los muestra. El total del navegador se ignora y se presenta sólo como orientativo. Administración debe cargar el precio definitivo en el servidor antes de solicitar la seña.


## Aprobación humana pendiente: proveedor de rutas

No se ha integrado ningún motor de rutas ni se han enviado coordenadas a terceros. La alternativa investigada es OpenRouteService Standard gratuito, sujeto a límites, atribución y licencia CC-BY-SA 4.0. Antes de usarlo se requiere autorización expresa para transmitir sólo coordenadas de origen/destino y definir el umbral de minutos que dispara el aviso de recorrido extendido. Hasta entonces, no se calcula ni promete tiempo extra; las asignaciones siguen siendo manuales.


## Estado consolidado — 23/12/2026

- Neon `migration-test`: migraciones 001–011 aplicadas; tablas de reservas, pagos y comprobantes sin filas de prueba al cierre.
- GitHub Actions: instalación reproducible desde `package-lock.json`, comprobación de sintaxis de servidor y pantallas, 9 pruebas unitarias aprobadas.
- GitHub: rama `security/audit-hardening` adelantada respecto de `main`, sin commits faltantes de `main`. No se modificó `main`.
- No se cambió el punto de entrada `backend/index.js`: continúa SQLite. El servidor PostgreSQL es candidato y todavía no se desplegó ni se conectó por HTTP a Neon.
- Pendientes de aprobación/configuración humana: proveedor de rutas y transmisión de coordenadas; umbral de desvío para consentimiento; tabla tarifaria definitiva; secreto de conexión de prueba para pruebas HTTP integrales; después, entorno de staging y aprobación de publicación.


## Reauditoría técnica — 23/12/2026 (verificación directa)

### Estado verificado de ramas y datos
- Comparación GitHub: `security/audit-hardening` está 169 commits por delante de `main`, 0 por detrás. La cifra anterior de 11 commits quedó obsoleta; no se integró nada en `main`.
- Neon proyecto `rough-leaf-64760282`: rama `migration-test` en estado ready; se verificaron las migraciones 001–014 (14 versiones) y 15 tablas públicas.
- Recuento directo al auditar: 0 filas en `reservas`, `usuarios`, `sesiones`, `pagos`, `comprobantes` y `resenas`. No hay usuarios administrativos ni sesiones creadas.
- Neon `main` no tiene `schema_migrations`; no se aplicaron las migraciones a la rama principal.
- El espacio de trabajo Render conectado no devuelve servicios visibles. No existe evidencia de staging o producción desplegados desde esta conexión.

### Hallazgos que impiden publicar
1. `backend/index.js` sigue siendo el punto de entrada SQLite; `backend/package.json` declara `main: index.js` y no declara un script `start`. Existe `start:postgres`, pero no se ha validado como comando de servicio ni conectado por HTTP a Neon.
2. La API PostgreSQL candidata tiene código de autenticación, reservas, paneles, pagos y reseñas, pero las pruebas existentes son unitarias/de dominio y rutas simuladas. Falta prueba integral contra `migration-test` con credenciales de entorno, sin datos reales.
3. El bootstrap de administrador no se ejecutó; no hay cuentas reales. Debe realizarse una sola vez en un entorno controlado, con token temporal y contraseña fuerte.
4. El motor de rutas está implementado como adaptador opcional; sin `ORS_API_KEY` falla de forma cerrada. No se enviaron coordenadas a un proveedor externo. Sigue pendiente autorización expresa del titular para el proveedor y la transmisión de coordenadas, además del umbral comercial definitivo.
5. No hay tabla tarifaria definitiva cargada ni reglas comerciales verificadas para todos los recorridos.
6. La rama de trabajo tiene un volumen considerable de cambios (169 commits sobre main); requiere revisión de diferencias y pruebas antes de cualquier integración.

### Verificaciones positivas
- `server-postgres.js` utiliza sesiones opacas almacenadas como hash, roles, hash de contraseña scrypt, token CSRF, comprobación de origen, cookies HttpOnly/SameSite y límites básicos de solicitudes.
- Los endpoints administrativos y de chofer inspeccionados exigen sesión y rol; las mutaciones administrativas/chofer requieren CSRF.
- La reserva pública normaliza los datos y no persiste el total enviado por el navegador; se crea como solicitud sin confirmar.
- Transferencia manual conserva el alias `envara2027`, seña del 20%, comprobante privado en PostgreSQL y aprobación humana. Mercado Pago continúa deshabilitado.
- Las reseñas públicas sólo consultan las publicadas; la moderación y respuesta administrativa requieren rol admin y CSRF.
- El cálculo de desvío no inventa minutos: requiere proveedor configurado y, ante error, deja la reserva en revisión manual.
- El workflow de GitHub instala dependencias desde lockfile, comprueba sintaxis y ejecuta pruebas unitarias; debe revisarse su última ejecución antes de considerar aceptado el candidato.

### Próxima secuencia segura
1. Mantener intactas GitHub `main` y Neon `main`.
2. Obtener resultado vigente del workflow CI y ampliar pruebas HTTP/API con base de prueba.
3. Corregir hallazgos detectados por las pruebas; validar login, CSRF, roles, reserva, asignaciones ida/vuelta, conflictos concurrentes, pago, comprobante, aprobación y moderación de reseñas.
4. Revisar CORS, cabeceras y configuración del servicio en un staging aislado; configurar secretos sólo en el entorno de staging.
5. Recién después solicitar aprobación para proveedor de rutas/coordenadas, acordar umbral y tarifas, crear staging y presentar plan de publicación.
6. La rotación/revocación de la credencial anterior de Mercado Pago queda para el final, antes de habilitar pagos o publicar producción.

Esta reauditoría es estática y de lectura directa de GitHub/Neon; no constituye prueba de penetración ni certificación de seguridad.


### Continuación de trabajo — 23/12/2026
- Endurecimiento aplicado en `backend/server-postgres.js`: la respuesta de `GET /pagos/detalle` ahora establece `Cache-Control: no-store` y `Referrer-Policy: no-referrer`. El enlace temporal de pago actúa como credencial bearer; evitar caché y filtración por Referer reduce exposición accidental.
- Commit: `683e7b9` en `security/audit-hardening`.
- Se consultó GitHub Actions para el commit; la integración no devolvió ejecuciones asociadas. Por lo tanto, este cambio aún no tiene validación automatizada confirmada.
- No se modificaron datos de reservas, cuentas, pagos, comprobantes, ni la rama principal.


### Pruebas y corrección posterior — 23/12/2026

- Se detectó y corrigió una condición en `PATCH /admin/reservas/:id/asignacion`: la API podía intentar asignar un tramo a una reserva cancelada/finalizada o sobrescribir un tramo ya asignado si se llamaba directamente, aunque el panel normal no ofreciera esa acción. Ahora sólo permite reservas en estado `solicitud` o `pendiente_confirmacion`, y exige que el tramo solicitado todavía no tenga viaje asignado. Commit: `53e6ebb`.
- GitHub Actions para ese commit terminó correctamente: instalación reproducible con `npm ci`, comprobación de sintaxis y **14 pruebas unitarias aprobadas, 0 fallidas** (Node 22). Ejecución 79, workflow `Prepare PostgreSQL backend`.
- Neon `migration-test` confirma las migraciones `001` a `015` registradas y 15 tablas públicas. Las tablas de negocio principales se mantienen como entorno de pruebas; no se ha creado ningún usuario ni dato real.
- La prueba CI anterior no es una prueba HTTP/E2E ni se conectó a Neon: no demuestra todavía login real, autorización por rol, CSRF, flujo completo de reserva/asignación, carga/descarga de comprobantes ni moderación con API viva.
- No se cambió `backend/index.js`, no se desplegó Render y no se modificaron GitHub `main` ni Neon `main`.

### Riesgos aún no cerrados

1. La pantalla admin no ofrece un flujo guiado que construya y envíe las coordenadas de recorrido actual/propuesto a `/admin/reservas/:id/evaluar-recorrido`; la API existe, pero la evaluación ORS no está integrada operativamente en la interfaz. No inferir waypoints a partir de direcciones ni enviar coordenadas sin revisión.
2. El backend PostgreSQL sigue siendo candidato. Falta prueba integral HTTP contra una instancia aislada de Neon, incluyendo concurrencia y transiciones de estado.
3. No se verificó un servicio Render de staging, ni sus secretos, origen HTTPS, dominio, copias de seguridad o restauración.
4. La tabla tarifaria definitiva y la configuración de publicación continúan sin confirmación operativa.

La ejecución CI valida sintaxis y lógica unitaria únicamente. No equivale a aprobación para producción.


## Continuación de pruebas y correcciones — 23/12/2026

### Corrección del panel de opiniones
- Se detectó que el panel mostraba sólo reseñas pendientes y no ofrecía el flujo de respuesta pública, aunque la API ya lo soportaba.
- Se agregó filtro por pendientes, publicadas, rechazadas, ocultas y todas; las opiniones publicadas ahora permiten publicar/actualizar una respuesta y ocultar la opinión. Las rechazadas u ocultas pueden volver a publicarse tras revisión.
- El filtro recarga la lista al cambiar.
- Commits: `847f55a` (panel JS), `82ceaa7` (filtro HTML), `22b8c2f` (recarga al filtrar).

### Corrección de integridad al reactivar reservas canceladas
- La inspección del trigger SQL mostró que liberar plazas al cancelar estaba bien, pero reactivar una reserva sólo cambiando `estado_reserva` no disparaba la validación de conflictos.
- Se añadió migración `015_revalidate_cancelled_reservation_reactivation.sql`: el trigger ahora se ejecuta también al cambiar `estado_reserva`; una reserva cancelada no bloquea plazas, pero al reactivarla vuelve a validar ida y vuelta y exclusividad con bloqueo asesor transaccional.
- Commit: `52c8dda`.
- Migración aplicada sólo a Neon `migration-test`; Neon `main` permanece intacta.
- Prueba SQL aislada en bloque con rollback: reactivación conflictiva en ida, vuelta y servicio exclusivo fue rechazada por el trigger. Se verificó que los seis registros ficticios de prueba no quedaron persistidos.

### CI verificado
- GitHub Actions run `51238100415` (run 80), commit `52c8dda`: finalizó `success`.
- Node 22; `npm ci` correcto; comprobación de sintaxis correcta; 14 pruebas unitarias aprobadas, 0 fallidas.
- Las 14 pruebas son unitarias de dominio y adaptador de rutas; no equivalen a pruebas HTTP integrales del servidor.

### Estado de pruebas y publicación
- Neon `migration-test`: migraciones 001–015 aplicadas; 15 tablas; cero reservas y cero usuarios administrativos al verificar.
- Se probaron triggers de conflicto con datos sintéticos dentro de bloques que hicieron rollback; no quedaron filas de prueba.
- Sigue sin estar disponible una URL/servicio de staging conectado a la API PostgreSQL, por lo que no se ha validado login, CSRF, endpoints HTTP, pagos y reseñas extremo a extremo contra un servidor desplegado.
- El punto de entrada del backend sigue siendo SQLite; no se cambió a PostgreSQL ni se desplegó. No se activaron cobros ni se modificó DNS.

- La pantalla administrativa se amplió para permitir la comparación de recorrido actual/propuesto mediante dos listas JSON de coordenadas verificadas, llamando a `POST /admin/reservas/:id/evaluar-recorrido`. El enlace de consentimiento del pasajero queda visible tras actualizar el panel. La interfaz advierte que sólo deben pegarse coordenadas, sin nombres ni direcciones. Esto resuelve la ausencia del control operativo, pero no sustituye la verificación de coordenadas ni la prueba real con una clave ORS en staging.


### Verificación de cierre de esta sesión — 23/12/2026

- El workflow de GitHub Actions para la interfaz de evaluación de recorridos finalizó en **success**: `npm ci`, `npm run check` y `npm test`; 14/14 pruebas unitarias pasaron, sin fallos ni omisiones. Ejecución 82.
- La interfaz de administración ahora incluye campos separados para el recorrido actual y el propuesto, formato JSON `[[lng,lat],...]`, y un botón que llama al endpoint de evaluación. Tras una evaluación que exige consentimiento, el enlace se presenta en el estado del panel. La interfaz advierte que no se ingresen nombres ni direcciones.
- Revisión de Neon: `migration-test` está `ready`, registra 15 migraciones (001–015) y tiene 15 tablas públicas. Recuento confirmado: cero filas en reservas, usuarios, sesiones, pagos, comprobantes y reseñas.
- Revisión de Neon `main`: no existe `schema_migrations` y no hay tablas públicas creadas; no se aplicó el esquema candidato en la rama principal.
- Revisión de Render: el workspace consultado devuelve una lista vacía de servicios. No hay staging o producción verificable para ejecutar pruebas HTTP reales.
- GitHub: `security/audit-hardening` continúa sin commits faltantes respecto de `main`, pero acumula 183 commits por delante. No se integró ni se modificó `main`.

**Resultado:** las comprobaciones de sintaxis y unidad pasan, y se cerró una brecha de interfaz del flujo de rutas. El proyecto todavía no puede declararse terminado ni seguro para publicar: no se ha ejecutado una batería HTTP/E2E con la API viva, no hay servicio de staging, no se configuraron secretos/administrador inicial, no se validó ORS con una clave real ni se cargó una tarifa comercial definitiva. No habilitar producción, pagos ni dominio hasta completar esos puntos.


## Pruebas HTTP integrales y endurecimiento de staging — 23/12/2026

### CI reproducible con PostgreSQL efímero
- El workflow `.github/workflows/postgres-prep.yml` ahora levanta PostgreSQL 17 efímero en GitHub Actions, instala desde `package-lock.json`, aplica las migraciones 001–015 y ejecuta `npm run check` y `npm test`.
- La última ejecución verificada (run 103) terminó correctamente: **15 pruebas aprobadas, 0 fallidas, 0 omitidas**. El job incluye 14 pruebas unitarias de dominio/rutas y una prueba HTTP integral contra PostgreSQL real (efímero).
- La prueba HTTP cubre autenticación/bootstrap, roles admin/chofer, CSRF, reserva pendiente, revisión manual de recorrido, asignación, precio, seña del 20%, página privada de pago, carga y descarga de comprobante, reuso de token, rechazo de Mercado Pago, inicio/finalización de viaje, invitación y moderación de reseñas.
- También comprueba ida y vuelta con vehículos distintos, bloqueo de confirmación y pago cuando falta la vuelta, dos asignaciones simultáneas de la misma butaca (sólo una se acepta), liberación de asientos al cancelar, rechazo de reactivación conflictiva, conflictos de servicio exclusivo y destinos diferentes en una misma salida.
- Los enlaces de pago, reseña y consentimiento eliminan el token de la barra de direcciones en el navegador; las páginas con credenciales temporales usan `no-store` y `no-referrer`. Los endpoints de pago/consentimiento envían esas cabeceras incluso para tokens inválidos. Los nombres públicos de reseñas también se filtran para ocultar teléfonos/correos.

### Staging
- Se añadió `APP_STAGE=staging` como modo de protección por HTTP Basic Auth. En staging, todos los recursos quedan protegidos salvo `/health`, que sólo devuelve estado técnico; el proceso no arranca si faltan usuario y contraseña de staging.
- CI ejecuta la prueba HTTP con esa protección activada y comprueba que `/admin.html` no se sirve sin credenciales.
- No se creó un servicio Render: la transferencia automática de la cadena secreta de Neon a Render fue bloqueada por la capa de seguridad de credenciales. No se expuso ni se escribió la cadena en Git o en registros. Render sigue sin servicios para Puerta Costa.
- No se configuró `ORS_API_KEY`; las pruebas del adaptador usan respuestas simuladas y la API real permanece en revisión manual hasta configurar una clave. No se habilitó Mercado Pago.
- Neon `migration-test` continúa como destino de pruebas; GitHub `main` y Neon `main` siguen intactas.

**Conclusión:** la aplicación candidata supera las pruebas unitarias y HTTP automatizadas en un PostgreSQL limpio, pero no está publicada. El despliegue de staging requiere cargar manualmente la variable secreta `DATABASE_URL` de la rama `migration-test` en Render desde el panel del titular, además de confirmar la URL HTTPS del servicio para `PUBLIC_BASE_URL` y `ALLOWED_ORIGINS`. No se debe copiar esa contraseña a Git ni a mensajes públicos.


### Descenso alternativo con aceptación expresa — 23/12/2026

- Se agregó la migración `016_alternative_dropoff_consent`: la reserva conserva el tipo de alternativa y la parada concreta propuesta, con FK a `viaje_paradas` y restricciones para impedir ofertas incompletas.
- El panel administrativo puede ofrecer una parada de la misma salida y fecha cuando esa salida no llega al destino solicitado. Esta opción sólo se ofrece en reservas de ida sin vuelta contratada; las reservas ida/vuelta siguen bloqueadas para este caso hasta resolver ambos tramos por separado.
- El pasajero recibe una advertencia explícita: el tramo desde la parada alternativa hasta su destino final no forma parte del servicio ni está garantizado por Puerta Costa. Debe aceptar expresamente bajo su responsabilidad; si rechaza, no se asigna.
- El enlace es de un solo uso y vence a las 48 horas. Tras aceptar, la API sólo permite asignar la parada exacta que el pasajero aceptó; una parada distinta devuelve conflicto. La administración ve el destino solicitado y el punto de descenso acordado.
- Se mantiene el control de butacas/exclusividad bajo bloqueo transaccional. La disponibilidad se comprueba de nuevo al asignar, por si otro pasajero ocupó la butaca entre la oferta y la respuesta.
- Prueba HTTP añadida: salida con paradas Mar de Cobo/Miramar para destino solicitado Mar del Plata; consentimiento de descenso en Mar de Cobo; token de un solo uso; rechazo de asignación a Miramar; aceptación de asignación sólo en Mar de Cobo.
- Esta alternativa no está habilitada para ida/vuelta. La API la rechaza de forma segura y el panel lo informa; no se promete transporte posterior al punto elegido.


### Endurecimiento adicional — umbral de desvío configurable — 23/12/2026

- Se encontró una regla comercial implícita: el endpoint de evaluación de recorrido llamaba al motor ORS con un umbral fijo de 15 minutos, aunque el umbral definitivo todavía no había sido aprobado.
- Se eliminó el valor predeterminado del motor. Ahora el servidor sólo evalúa el recorrido si existe `DETOUR_CONSENT_THRESHOLD_MINUTES` con un entero entre 1 y 240.
- Si la variable falta o es inválida, el endpoint devuelve 503 y deja la solicitud en `revision_manual`; no inventa minutos ni envía un consentimiento automático.
- El mensaje al pasajero toma el umbral configurado, no un número fijo.
- Se añadieron pruebas unitarias para umbrales ausentes, vacíos, fuera de rango, decimales y configuración explícita.
- El workflow de CI define 15 minutos exclusivamente para su base PostgreSQL efímera y datos ficticios. Esto no configura el umbral comercial de staging ni producción.
- Cambios realizados sólo en `security/audit-hardening`. No se modificó `main`, Neon ni Render. La consulta de ejecuciones de GitHub Actions no devolvió todavía una ejecución asociada a los commits recientes; la validación CI queda pendiente de confirmación.

## Correcciones defensivas aplicadas — 23/12/2026

### P0 — punto de entrada SQLite heredado deshabilitado
- backend/index.js dejó de iniciar el servidor SQLite heredado. Si se ejecuta directamente, termina con código de error y muestra que debe usarse el servidor PostgreSQL.
- backend/package.json ahora declara server-postgres.js como punto de entrada y npm start inicia el backend PostgreSQL.
- Esto evita arrancar accidentalmente el servidor anterior, que tenía rutas de operación sin autenticación y servía la raíz completa del repositorio.
- Verificación local/staging: desde backend, ejecutar node index.js debe terminar con código distinto de cero y sin abrir un puerto; npm start debe iniciar PostgreSQL y responder /health. Confirmar también en Render que Root Directory sea backend y Start Command sea npm start.
- No se ha eliminado el código histórico ni se migraron automáticamente datos SQLite. Si existieran reservas reales en esa base, su migración requiere un procedimiento separado y controlado.

### P1 — TLS de PostgreSQL con validación estricta
- backend/db.js ahora exige validación del certificado TLS por defecto y siempre en NODE_ENV=production.
- La excepción PGSSL=disable sólo se acepta cuando NODE_ENV=test, para el PostgreSQL efímero de CI.
- Verificación: en staging/producción comprobar que NODE_ENV=production, no definir PGSSL=disable, y realizar una conexión real a Neon. Una CA/certificado inválido debe hacer fallar la conexión, no degradar a TLS sin validación.

### P1 — CI con permisos mínimos y lockfile inmutable
- .github/workflows/postgres-prep.yml ahora usa permissions: contents: read, elimina la generación automática/actualización del lockfile y no realiza commits desde CI.
- Las dependencias se instalan con npm ci usando el lockfile versionado.
- Verificación: ejecutar el workflow y comprobar que instalación, npm audit --omit=dev --audit-level=high, migraciones, npm run check y npm test terminen correctamente; confirmar que el job no escribe commits.
- La ejecución disparada por los cambios todavía no aparece en GitHub Actions al momento de esta anotación.

### Pendientes no resueltos por un cambio de código
- Confirmar en Render el Root Directory, Start Command, HTTPS, TRUST_PROXY=true, ALLOWED_ORIGINS, PUBLIC_BASE_URL, DATABASE_URL de staging y credenciales Basic Auth únicas. No se escribieron ni mostraron secretos.
- Confirmar el servicio correcto y probar headers TLS/HTTP en staging. No hay servicio Render verificable conectado en esta sesión.
- CSP sigue pendiente de inventario de scripts/estilos/mapas externos. No se aplicó una política estricta a ciegas para evitar romper mapas, formularios o recursos existentes.
- Rate limiting continúa en memoria por instancia; para despliegue con varias instancias se requiere almacenamiento compartido o protección equivalente en CDN/WAF.
- Fijar GitHub Actions de terceros por SHA completo, revisar permisos de Neon/Render y preparar rotación de credenciales en el momento de habilitar producción.
- Estos cambios no prueban el dominio público ni autorizan publicar, activar pagos o modificar DNS.\n### P0 adicional — raíz estática restringida a recursos públicos\n- El servidor PostgreSQL ya no entrega directamente la raíz completa del repositorio. Sólo permite las páginas HTML operativas, los scripts/estilos frontend declarados y recursos con extensiones gráficas/webmanifest dentro de /imagenes.\n- Se bloquea el acceso estático a archivos de backend, migraciones SQL, documentación interna, archivos auxiliares y texto no público de imágenes.\n- La prueba HTTP ahora comprueba que / y una imagen legítima respondan correctamente y que AUDITORIA-SEGURIDAD.md, ASISTENTE-PUERTA-COSTA.md, backend/db.js, migraciones, imagenes/about.txt y la copia admin (1).html respondan 404.\n- Verificación: GitHub Actions debe ejecutar de nuevo la suite HTTP con estos casos. En staging repetir GET a esos recursos con Basic Auth válida: todos los archivos internos deben responder 404, mientras /, /admin.html y los recursos legítimos deben seguir funcionando.\n- Impacto: cualquier recurso frontend nuevo debe agregarse explícitamente a PUBLIC_STATIC_FILES o, si está en /imagenes, usar una extensión permitida. Esto es intencional para evitar publicación accidental.\n### P1 — CSP de transición en modo Report-Only\n- Se añadió Content-Security-Policy-Report-Only para que el navegador registre violaciones sin bloquear recursos. La política contempla los orígenes verificados en el frontend: scripts Leaflet de unpkg, CSS de Font Awesome en cdnjs, mosaicos OpenStreetMap y geocodificación Nominatim.\n- Se conserva unsafe-inline sólo para estilos porque las páginas actuales contienen bloques style inline. No se permite unsafe-inline ni eval en script-src.\n- La prueba HTTP verifica la presencia de la política y las directivas base/script/connect.\n- Verificación manual en staging: abrir portada, formulario, selector de mapa, panel admin y páginas chofer/pago/opinión; revisar consola del navegador y registrar cualquier violación legítima antes de pasar a CSP enforce.\n- Impacto: Report-Only no bloquea ni mitiga por sí solo; es una etapa de observación. No promover a enforce hasta limpiar las violaciones y confirmar todos los recursos requeridos.
### P1 — workflow reproducible y acciones fijadas por SHA
- Las acciones actions/checkout y actions/setup-node quedaron fijadas a commits SHA inmutables de sus releases estables actuales (checkout v7.0.1 y setup-node v7.2.0).
- Se quitó el checkout explícito de la rama viva; GitHub Actions ahora usa el commit exacto que disparó esa ejecución, evitando que dos ejecuciones concurrentes prueben accidentalmente un HEAD posterior.
- Verificación: revisar el workflow y confirmar que las acciones usan SHA completo y que checkout no especifica la rama de trabajo. La ejecución del commit debe terminar con npm ci, npm audit, migraciones, check y test exitosos.
### P1 — no almacenar respuestas de APIs privadas
- El middleware agrega Cache-Control: no-store y Referrer-Policy: no-referrer en lecturas y escrituras de las rutas /auth/, /admin/, /chofer/, /pagos/, /recorridos/ y /reservas/.
- Esto cierra el caso de respuestas GET privadas que antes podían depender del comportamiento de caché predeterminado del navegador/proxy.
- La prueba HTTP ahora exige ambas cabeceras en endpoints admin y chofer que devuelven 401 sin sesión, y no-store en la sesión. La verificación debe repetirse también en llamadas autenticadas durante staging.
### P2 — renderizado de respuestas mediante DOM seguro
- app.js dejó de interpolar valores del formulario y respuestas del servidor dentro de innerHTML. Los resúmenes y mensajes de error/confirmación ahora se construyen con createElement, textContent y nodos de texto.
- Se mantiene el contenido, orden de campos y mensajes del flujo de reserva; los valores externos se presentan como texto, no como HTML ejecutable.
- Verificación: npm run check valida sintaxis; en staging completar una reserva válida y otra rechazada, comprobando que los mensajes se muestren y que una cadena HTML recibida como error se vea como texto literal. La revisión estática debe confirmar que app.js no conserva innerHTML para esos mensajes.
- Se amplió el filtro paths del workflow para que los cambios en app.js, otros scripts frontend y estilos también disparen CI.
### P2 — regresiones DOM seguras vigiladas en CI
- Se incorporó backend/test/frontend-security.test.js. La prueba analiza todos los scripts frontend y falla si reaparecen innerHTML, outerHTML, insertAdjacentHTML o document.write; también falla si una página vuelve a incorporar atributos de eventos inline.
- package.json incluye la sintaxis de esta prueba en npm run check; npm test la ejecuta automáticamente por el descubrimiento de node --test.
- Verificación: GitHub Actions debe mostrar las nuevas dos pruebas aprobadas junto con la suite HTTP y de dominio.
## Verificación automatizada consolidada — 23/12/2026

- GitHub Actions run 174, commit probado `767ade58b1c65b42b9399f05bb855d0672f8ba22`: `success`.
- `npm audit --omit=dev --audit-level=high`: 0 vulnerabilidades encontradas en dependencias de producción.
- Migraciones PostgreSQL: aplicadas y verificadas nuevamente como idempotentes en PostgreSQL efímero.
- `npm run check`: correcto.
- `npm test`: 19 pruebas aprobadas, 0 fallidas, 0 canceladas, 0 omitidas.
- La suite cubre la API HTTP integrada, autenticación/CSRF/roles, reservas y asignaciones concurrentes, pagos ficticios, comprobantes, reseñas, rutas y consentimiento, exposición de ficheros estáticos, cabeceras CSP/no-store y ausencia de sinks HTML/eventos inline inseguros.
- La suite corre sobre PostgreSQL efímero de GitHub Actions; no valida secretos, certificados ni respuestas HTTP de un staging/producción real.

### Estado operativo después de la verificación
- GitHub `main` permanece sin cambios y no se realizó merge.
- Render sigue sin mostrar servicios asociados al workspace consultado; no hay staging operativo verificable desde esta conexión.
- No se verificaron DNS, certificado TLS del dominio público, cabeceras reales, credenciales de Neon, proveedor ORS real ni permisos del administrador inicial.
- Los pagos de Mercado Pago continúan deshabilitados. No se habilitó producción ni se modificó el DNS.
### P0/P1 — TLS PostgreSQL inmune a parámetros inseguros en DATABASE_URL
- La documentación oficial de node-postgres indica que sslmode, sslcert, sslkey y sslrootcert en connectionString pueden sustituir el objeto ssl suministrado por la aplicación. Para evitar que sslmode=no-verify o ssl=0 debiliten la conexión, se separó la construcción del pool en backend/db-config.js y se eliminan los parámetros TLS de la URL antes de crear el Pool.
- La validación del certificado queda obligatoria en todos los entornos excepto el PostgreSQL efímero de pruebas (NODE_ENV=test y PGSSL=disable). PGSSL_REJECT_UNAUTHORIZED ya no puede desactivarla. Una CA privada debe entregarse por PGSSL_CA.
- backend/test/db-security.test.js prueba que sslmode=no-verify, ssl=0, PGSSL=disable y PGSSL_REJECT_UNAUTHORIZED=false no pueden degradar TLS fuera de test; también valida CA custom y URLs inválidas.
- Verificación: npm test debe incluir cinco pruebas de configuración TLS; después, staging debe conectar a Neon sin parámetros SSL en DATABASE_URL (se eliminan automáticamente) y fallar ante certificados no confiables.
- Referencia técnica: documentación oficial node-postgres SSL: https://github.com/brianc/node-postgres-docs/blob/master/content/features/6-ssl.mdx
## Verificación de protección TLS de DATABASE_URL — 23/12/2026

- GitHub Actions run 178, commit `5ac2c40a1dc5d1dec9c0277a103c9f565e50d7b7`: `success`.
- `npm audit --omit=dev --audit-level=high`: 0 vulnerabilidades.
- `npm run check`: correcto.
- `npm test`: 24 pruebas aprobadas, 0 fallidas, 0 omitidas.
- Cinco pruebas nuevas validan que `sslmode=no-verify`, `ssl=0`, `PGSSL=disable` y `PGSSL_REJECT_UNAUTHORIZED=false` no pueden desactivar TLS fuera del entorno efímero de test; comprueban además CA privada y rechazo de URL inválida.
- La suite sigue usando PostgreSQL efímero. La conexión a Neon real requiere el secreto `DATABASE_URL` cargado por el titular en el servicio de staging; no se ha expuesto ni trasladado desde la cuenta conectada.
- `backend/CONFIGURACION-POSTGRESQL.md` quedó alineado con el comando de inicio PostgreSQL y la nueva política TLS.
## Cierre de verificación de esta tanda — 23/12/2026

- GitHub Actions run 184, commit `e0265211c46c291cf5433ff9c6fd55a1d67fe448`: `success`, incluyendo el workflow fijado por SHA y `persist-credentials: false`.
- `npm audit --omit=dev --audit-level=high`: 0 vulnerabilidades.
- `npm run check`: correcto.
- `npm test`: 26 aprobadas, 0 fallidas, 0 canceladas y 0 omitidas.
- Incluye pruebas de no exposición de ficheros internos y traversal codificado, cinco pruebas de downgrade TLS, ausencia de sinks DOM inseguros, y bloqueo del punto de entrada SQLite heredado.
- Run 181 para los casos de traversal y runs 182/183 para el bloqueo del servidor antiguo también finalizaron `success`.
- El workflow instala exclusivamente desde el lockfile, tiene permisos `contents: read`, usa acciones fijadas por SHA, prueba el commit que disparó el workflow y deshabilita la persistencia de credenciales de checkout.
- Se creó el `.gitignore` real en la raíz para ignorar secretos locales, bases SQLite, uploads, logs, dependencias y claves/certificados privados. El árbol Git actual no contiene nombres de archivos `.env`, claves privadas o credenciales obvias; los scripts y páginas frontend revisados tampoco contienen tokens o claves hardcodeadas. Esto no sustituye un escaneo histórico de secretos de todos los commits.
- CSP sigue en modo Report-Only: las violaciones se muestran en la consola del navegador; todavía no hay collector remoto ni bloqueo efectivo.

### Estado final del candidato
- Rama `security/audit-hardening`: 304 commits por delante de `main` y 0 detrás en la comparación verificada. No se hizo merge ni se abrió despliegue.
- No hay servicios Render visibles en el workspace conectado. No se pudo ejecutar prueba HTTP contra staging ni comprobar certificado del dominio público, configuración real de Neon, DNS o variables secretas.
- Todas las pruebas PostgreSQL reportadas arriba usan una base efímera creada por GitHub Actions. No certifican conectividad/TLS de Neon en vivo.
- Mantener pagos online deshabilitados, no modificar DNS ni publicar hasta completar staging, prueba manual de navegador, backups/restauración, configuración de secretos y aprobación de despliegue.
### Última verificación HTTP — bootstrap sin caché — 23/12/2026
- GitHub Actions run 186, commit `a89eea4673d1f05fb2dd4957752e9e3699ec70f6`: `success`.
- `npm audit --omit=dev --audit-level=high`: 0 vulnerabilidades.
- `npm test`: 26 aprobadas, 0 fallidas, 0 omitidas; `npm run check`, instalación lockfile y migraciones repetidas correctas.
- La prueba HTTP abre `/bootstrap.html` y exige `Cache-Control: private, no-store` y `Referrer-Policy: no-referrer`. Así se protege la página de inicialización del primer administrador contra caché del navegador/proxy y filtración por Referer.
- El comentario y esta documentación dejan claro que CSP está en Report-Only, sólo visible en consola del navegador y sin collector remoto configurado.
## Tokens de invitación fuera de las URL de red — 23/12/2026

- Los nuevos enlaces de pago, reseña y consentimiento se generan con `#token=` (fragmento), no con `?token=`. El fragmento no se envía en la petición HTTP de la página ni se incluye en el encabezado Referer.
- `pagar.js`, `opinar.js` y `recorrido.js` leen primero el fragmento, limpian la barra de direcciones mediante `history.replaceState` y envían la credencial al backend por el cuerpo de una petición POST.
- Se incorporaron `POST /pagos/detalle` y `POST /recorridos/consentimiento/detalle`. Los endpoints GET con query se mantienen temporalmente sólo para enlaces antiguos ya compartidos; no deben usarse al generar nuevas invitaciones.
- Los nuevos tests verifican que todos los enlaces recién emitidos tengan query vacía y que el cliente obtenga el token desde el fragmento; la suite comprueba también que los endpoints legacy sigan funcionando durante la transición.
- La compatibilidad GET no debe retirarse antes de que caduque el último enlace viejo: las invitaciones de reseña pueden durar 30 días; pagos y consentimientos de recorridos duran 48 horas.
- Verificación: abrir los enlaces nuevos en navegador, confirmar que la petición del documento no lleva `token` en query y que las llamadas POST a los endpoints de detalle contienen el token sólo en el body. Comprobar que los enlaces antiguos siguen funcionando hasta su expiración.
- Esta mitigación reduce exposición en access logs y Referer; no sustituye HTTPS ni la protección de los tokens contra captura en el dispositivo del destinatario.
## Origen obligatorio en operaciones administrativas — 23/12/2026

- `requireCsrf` ahora exige que toda mutación autenticada tenga un encabezado `Origin` presente y exactamente incluido en `ALLOWED_ORIGINS`. Un origen ausente, `null` o no permitido se rechaza con 403 incluso si el token CSRF es correcto.
- El workflow de CI configura `ALLOWED_ORIGINS=https://puerta-costa.test`; el helper HTTP simula el mismo origen de la aplicación.
- Se añadieron pruebas que verifican rechazo con origen externo y con encabezado Origin ausente. Las mutaciones normales del flujo de integración usan el origen permitido.
- Impacto: clientes administrativos no navegador o integraciones que antes omitían Origin deberán enviarlo explícitamente y estar en ALLOWED_ORIGINS. El frontend del propio sitio ya usa peticiones same-origin y no debería necesitar cambios.
- Verificación en staging: intentar una mutación administrativa autenticada con CSRF válido pero sin Origin y con Origin externo; ambas deben devolver 403. Repetir desde el panel bajo el origen oficial y comprobar que la operación legítima siga funcionando.
### Regresión de cliente — tokens fuera de query verificada por CI
- Se amplió `backend/test/frontend-security.test.js` para exigir que los clientes de pago, opinión y consentimiento lean el token desde `window.location.hash`, y que los detalles de pago/recorrido se soliciten mediante POST sin query token.
- Esta prueba impide que una modificación futura reintroduzca accidentalmente tokens bearer en las URL de las peticiones fetch.
### P1/P2 — respuesta temporal uniforme al enumerar usuarios
- El login ahora ejecuta una derivación `scrypt` con un salt efímero también cuando el nombre de usuario no existe o está inactivo. La contraseña incorrecta de una cuenta existente ya ejecutaba el mismo tipo de cálculo; esto reduce la diferencia temporal obvia entre ambos casos.
- La API sigue devolviendo el mismo 401 y el mismo mensaje genérico para cuenta inexistente y contraseña incorrecta.
- La prueba HTTP compara ambos estados y mensajes. No se hace una afirmación de tiempo constante absoluta: la latencia de base de datos, el scheduler y la red siguen variando.
### Robustez de cookie de sesión malformada
- `readCookie` ahora trata un valor de cookie con percent-encoding inválido como ausencia de sesión, en vez de lanzar una excepción que terminaba como 500.
- La prueba HTTP envía `pc_session=%ZZ` y exige 401. Una cookie rota no debe convertir una solicitud anónima en un error interno.
## Gobierno de ramas — configuración manual necesaria

- La lectura de GitHub del 23/12/2026 confirma que el repositorio es público, `main` es la rama predeterminada y no hay branch protection en `main` ni en `security/audit-hardening`; tampoco hay rulesets activos.
- No se puede exigir revisión ni checks de CI mientras esa protección no esté configurada. Esto no cambia el código de la web, pero deja abierta la posibilidad de pushes directos o force-push por colaboradores con permisos.
- Acción manual en Settings → Branches / Rules: proteger `main` y `security/audit-hardening`; exigir pull request antes de integrar; al menos una aprobación; invalidar aprobaciones obsoletas al cambiar commits; exigir el check de CI `lock-and-test`; bloquear force-push y borrado de ramas; no habilitar bypass salvo política explícita.
- El workflow vive actualmente en la rama candidata. Para exigir su check en `main`, primero debe incorporarse el workflow de forma revisada a la rama base; no se recomienda fusionar automáticamente los 309+ commits de la rama candidata para lograrlo.
- La conexión GitHub utilizada en esta sesión sólo permitió leer reglas y ramas, no activar branch protection. No se cambió la configuración del repositorio.
## Consolidado de la tanda adicional — 23/12/2026

- GitHub Actions run 201, commit `51ace2a4290623027f6fabb12b6ffe8a747433ea`: `success`.
- `npm audit --omit=dev --audit-level=high`: 0 vulnerabilidades.
- `npm run check`: correcto.
- `npm test`: 27 aprobadas, 0 fallidas, 0 canceladas, 0 omitidas.
- Casos nuevos cubiertos: invitaciones con token en fragmento y detalle por POST; clientes no vuelven a usar query para credenciales; Origin ausente o externo rechazado con 403; errores genéricos de login para usuario inexistente/contraseña incorrecta con scrypt ficticio en el caso inexistente; cookie de sesión malformada responde 401 en lugar de 500.
- GitHub Actions posteriores a la migración final de tokens, `ALLOWED_ORIGINS` y protección de login/cookies completaron con éxito. Los fallos intermedios correspondieron a commits de transición ejecutados antes de que el servidor, clientes, tests y variable de origen estuvieran actualizados en conjunto; la ejecución 201 valida el conjunto completo de esos cambios.
- La documentación de configuración ahora exige `ALLOWED_ORIGINS` exacto para mutaciones administrativas y conserva GET por query sólo durante la expiración máxima de enlaces ya enviados (30 días para reseñas).

## Estado actualizado de la rama y límites operativos — 23/12/2026

Esta sección reemplaza los estados operativos y cifras de rama anteriores, que permanecen sólo como histórico.

### Verificación de código más reciente
- Commit de código validado por CI: `dee032048e86915f76c8be18bde5ce338f8ae14c`.
- GitHub Actions run [212](https://github.com/valdezorlando/puerta-costa/actions/runs/51251471238): `success`.
- `npm audit --omit=dev --audit-level=high`: 0 vulnerabilidades.
- Migraciones PostgreSQL aplicadas dos veces e idempotentes.
- `npm run check`: correcto.
- `npm test`: 36 aprobadas, 0 fallidas, 0 omitidas.
- Las pruebas nuevas cubren el limitador acotado (ventana, límites separados para auth/general, `Retry-After`, expulsión de la entrada menos reciente y validación de configuración) y un control estático de rutas Express.
- La inspección detecta 42 declaraciones de rutas: 20 administrativas y 4 de chofer. Todas las administrativas exigen sesión y rol admin; todas las de chofer, sesión y rol chofer; todas las mutaciones de ambos grupos exigen además CSRF. La nueva prueba automatiza estas condiciones para evitar regresiones.

### Limitador de solicitudes
- El limitador anterior almacenaba contadores por IP y ruta y no tenía un techo estricto de memoria ante muchas rutas distintas. Se sustituyó por `backend/rate-limit.js`: 12 solicitudes/minuto compartidas por el espacio `/auth`, 240 solicitudes/minuto compartidas para el resto de las rutas API por IP, ventana de 60 segundos, cabecera `Retry-After` al responder 429 y almacenamiento acotado a 10.000 entradas con expulsión de la menos reciente.
- Sigue siendo local a cada proceso. Los contadores se pierden al reiniciar y no se comparten entre instancias. La expulsión por presión de capacidad puede reiniciar un contador; por lo tanto, reduce abuso ordinario y crecimiento de memoria, pero no es protección DDoS ni limitador de identidad persistente. Antes de tráfico significativo o escalado horizontal, añadir CDN/WAF o almacenamiento distribuido y probar con IPs reales.

### Estado de repositorio y operación
- `main` conserva el commit `7de6f529c7db1b2b6fc353992a407c6379882be1`. El commit de código candidato validado arriba es independiente; no se hizo merge ni se modificó `main`.
- Los cambios posteriores a ese commit de código son exclusivamente documentales; no alteran código de ejecución, migraciones, pruebas ni workflow.
- La consulta actual de rulesets devuelve una lista vacía. La lectura directa de Branch protection para `main` respondió 403 por permisos de la integración; su estado exacto debe confirmarse desde GitHub Settings antes de aceptar un PR.
- Render sigue devolviendo una lista vacía de servicios en el workspace conectado. No hay staging desplegado ni verificable desde esta conexión.
- En Render, configurar `TRUST_PROXY=true` sólo al confirmar que el servicio está detrás del proxy confiable esperado por la aplicación (un salto). Revisar que las IPs cliente observadas sean correctas; una cadena de proxy distinta exige revisar la configuración.
- Permanecen pendientes de validación real: conexión TLS a Neon, variables secretas y Basic Auth de staging, clave ORS y pruebas de recorridos con coordenadas autorizadas, DNS/certificado/cabeceras del dominio, pruebas desde navegador, backups/restauración y permisos del administrador inicial.
- Mercado Pago continúa deshabilitado. No cargar `MP_ACCESS_TOKEN`, aceptar pagos reales, modificar DNS, publicar ni fusionar hasta completar staging y revisión focalizada de la diferencia con `main`.


## Validación aislada de staging y endurecimiento operativo — 23/12/2026

### Neon — ambiente de prueba
- Proyecto Neon existente: `Puerta Costa` (PostgreSQL 17, región `aws-sa-east-1`). No se creó un segundo proyecto porque Neon rechazó el alta en la organización Free.
- Rama de staging `puerta-costa-staging` creada como hija de `migration-test`; la inspección confirmó cero filas en reservas, usuarios, sesiones, pagos, comprobantes, reseñas, viajes, paradas y ubicaciones.
- Las 16 migraciones (001–016) aparecen aplicadas en staging. El mismo inventario de tablas/migraciones se verificó en una rama de recuperación.
- Rama `puerta-costa-restore-check` creada mediante recuperación temporal/PITR desde un timestamp de staging; ambas ramas quedaron `ready` y conservaron el esquema/migraciones y las tablas sensibles vacías. Esto valida recuperación PITR por rama, **no** una restauración desde snapshot manual ni un ciclo `pg_dump/pg_restore`.
- Neon Free no permitió proteger ramas ni crear snapshots manuales desde la rama hija. Ambas ramas de prueba siguen sin protección de rama nativa; no se debe tratarlas como copias independientes inmutables.

### Rol de ejecución restringido
- Se creó `pc_staging_runtime` sólo en la rama `puerta-costa-staging`, con `read_write` sobre la base `puerta_costa` y el esquema `public`.
- Verificado en Neon: permiso `USAGE` de esquema, sin permiso `CREATE`; lectura/escritura en las 14 tablas requeridas y permiso `USAGE` en las 12 secuencias. La aplicación no debe conectarse como propietario ni administrador.
- Las migraciones DDL se aplican por separado con un rol privilegiado, nunca usando `pc_staging_runtime` en el proceso web.

### Control de arranque del staging
- Se añadió `backend/staging-smoke.js` y el comando `npm run staging:smoke`. La configuración documentada de Render lo ejecuta antes de iniciar el servidor.
- El smoke check exige entorno staging, HTTPS/origen permitido, contraseñas Basic Auth, política TLS con validación de certificado, conexión PostgreSQL realmente cifrada (`pg_stat_ssl`), base y rol esperados, ausencia de permiso CREATE, privilegios requeridos, las 16 migraciones y las 14 tablas.
- Cuando exista `ORS_API_KEY`, el smoke check prueba una ruta entre puntos públicos de Buenos Aires; no adjunta nombres, teléfonos, direcciones ni identificadores de reservas. Con `STAGING_REQUIRE_ORS=true`, la falta de clave hace fallar el arranque.
- Se corrigió el orden de middleware para que los intentos fallidos de Basic Auth del staging compartan el bucket de autenticación del limitador (12/minuto/IP) y no queden fuera por ocurrir antes de la API. Se añadieron pruebas unitarias y una prueba estática de orden.

### CI más reciente
- GitHub Actions run [230](https://github.com/valdezorlando/puerta-costa/actions/runs/51255261869), commit `980d06c4df2f310045da35d4663b81ceba56bd0d`: `success`.
- GitHub Actions run [231](https://github.com/valdezorlando/puerta-costa/actions/runs/51255268720), commit documental `35dbf59380935bd50f2b8e149fd47110a1a9baad`: `success`.
- En ambos: `npm audit --omit=dev --audit-level=high` encontró 0 vulnerabilidades; las migraciones se aplicaron dos veces; `npm run check` pasó; `npm test` reportó 38 aprobadas y 0 fallidas.

### Bloqueo externo y límites que permanecen
- La creación del servicio Render independiente respondió `402 billing_suspended`; la lista de servicios del workspace sigue vacía. **No hay servicio de staging desplegado**.
- Por esa razón, aún no se verificaron desde la aplicación en Render: handshake TLS real contra Neon, Basic Auth en navegador, cookies Secure, cabeceras/HSTS/CSP sobre HTTP real, navegación de páginas y paneles, flujo completo con datos ficticios ni ORS con clave real.
- La consulta MCP de Neon no sustituye el handshake TLS de la aplicación; la verificación definitiva es el smoke check al conectarse desde el servicio.
- No se completó una copia lógica `pg_dump/pg_restore` ni un snapshot manual. La recuperación PITR por rama sí se comprobó.
- Para continuar: regularizar la facturación de Render; crear el servicio de staging en `security/audit-hardening`; cargar los secretos directamente en Render (DATABASE_URL del rol restringido, Basic Auth y token bootstrap temporal; ORS sólo cuando se vaya a probar); ejecutar el smoke check, retirar el token bootstrap después de crear admin y realizar la matriz de pruebas desde navegador.
- `main` de GitHub conserva `7de6f529c7db1b2b6fc353992a407c6379882be1`. La rama candidata está 364 commits por delante y 0 detrás; no integrar ese historial completo. No se hizo merge, deploy de producción ni cambio DNS. Mercado Pago continúa deshabilitado.


### Revalidación de cabeceras y control de arranque — 23/12/2026

- GitHub Actions run [236](https://github.com/valdezorlando/puerta-costa/actions/runs/51255842967), commit `800092349ad484148cb55d746ebd4a2a3d8e9bce`: `success`.
- `npm audit --omit=dev --audit-level=high`: 0 vulnerabilidades; `npm run check`: correcto; `npm test`: 45 aprobadas y 0 fallidas; las 16 migraciones se aplicaron y luego se repitieron correctamente.
- La prueba HTTP ahora exige cabeceras `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, HSTS en modo producción y ausencia de `X-Powered-By`. Confirma además que CSP sigue como Report-Only, sin presentarla como bloqueo efectivo.
- Se añadieron siete pruebas unitarias del control `staging-smoke`: modo producción, Basic Auth, HTTPS y origen único exacto, TLS no degradable, Mercado Pago deshabilitado y umbral de desvío válido.
- El control de arranque comprueba el rol `pc_staging_runtime`, falta de permiso `CREATE`, permisos de las tablas y secuencias, inventario exacto de migraciones y TLS desde la conexión de la aplicación. ORS se prueba sólo cuando existe una `ORS_API_KEY`; puede hacerse obligatorio con `STAGING_REQUIRE_ORS=true`.
- Resultado de CI no equivale a prueba en Render: el workflow usa PostgreSQL efímero. Siguen sin verificar la conexión TLS desde Render a Neon, certificado/headers del proxy real, cookies en navegador, navegación real, credencial ORS y backup lógico.
- GitHub `main` continúa en `7de6f529c7db1b2b6fc353992a407c6379882be1`; la rama candidata está 371 commits adelante y 0 detrás. No se fusionó ni modificó `main`.


### Comprobación HTTP remota preparada — 23/12/2026

- Se añadió `backend/staging-http-check.js` y el comando `npm run staging:http-check` para ejecutarlo desde un equipo confiable cuando el servicio Render exista.
- Comprueba `/health` y cabeceras HTTP, desafío Basic Auth, carga de las ocho páginas HTML, enlaces y recursos locales encontrados en ellas, autorización de APIs admin/chofer, denegación de documentación/código interno y respuesta 503 de pagos online.
- No crea reservas, usuarios, pagos ni comprobantes. Sólo hace GET de páginas/recursos y un POST sin efectos a `/crear-pago`, que debe quedar deshabilitado.
- Se añadieron cinco pruebas de configuración del comprobador remoto. CI run [240](https://github.com/valdezorlando/puerta-costa/actions/runs/51256186808), commit `6def575d785cb4a428588bb5c1c1ce00ee80a3bf`: `success`; auditoría de dependencias: 0 vulnerabilidades; migraciones idempotentes; `npm run check` correcto; `npm test`: 50 aprobadas, 0 fallidas.
- Esta prueba HTTP está preparada pero no ejecutada contra Render, porque la cuenta continúa suspendida por facturación. Después de que el servicio exista, sigue siendo obligatoria una revisión interactiva real de login, cookies, formularios, paneles, consentimiento, reseñas y comprobantes con datos ficticios.

- El run de CI [241](https://github.com/valdezorlando/puerta-costa/actions/runs/51256246097), commit documental `bf681924122c0da90052c3ae0ebca7cd41802067`, también finalizó `success`; confirma el runbook con las instrucciones del comprobador HTTP remoto.
