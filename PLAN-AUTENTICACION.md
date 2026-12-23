# Plan de autenticación y autorización — Puerta Costa

Fecha: 22/12/2026
Rama: `security/audit-hardening`
Estado: diseño técnico previo a implementación. No habilita producción.

## 1. Diagnóstico verificado

- El archivo administrativo existente es `admin (1).html`; no existe `panel.html` en la raíz.
- `admin (1).html` consulta directamente `/reservas`, `/flota` y `/ubicaciones` usando `http://localhost:3000`.
- `chofer.html` identifica al vehículo con el parámetro modificable `?auto=N`; ese dato no demuestra identidad.
- El panel de chofer consulta `/config` y `/chofer/:auto`, y envía acciones de viaje, recogida y ubicación sin credenciales.
- El backend no tiene middleware de autenticación ni roles.
- El servidor sirve los HTML de paneles como archivos estáticos. Ocultar un enlace o proteger solo la pantalla no protegería la API.

## 2. Modelo requerido

### Roles
- `admin`: acceso a reservas, flota, viajes, ubicaciones, cancelaciones y gestión de usuarios.
- `chofer`: acceso únicamente a los viajes y pasajeros asignados a su propio vehículo; puede iniciar/finalizar sus tramos, marcar recogidas y publicar ubicación mientras tenga una asignación válida.
- `public`: puede consultar disponibilidad y crear una solicitud de reserva; nunca puede leer datos de pasajeros ni datos operativos.

### Sesiones
- Inicio de sesión con usuario y contraseña; contraseñas almacenadas únicamente como hash fuerte con salt (Node.js `crypto.scrypt`), nunca en texto plano.
- Sesión opaca aleatoria generada en servidor; guardar solo su hash en base de datos.
- Cookie `HttpOnly`, `Secure` en producción, `SameSite=Lax`, expiración y rotación al iniciar sesión.
- Cierre de sesión y revocación de sesiones.
- Protección CSRF y validación de origen para operaciones que cambian datos.
- No guardar contraseñas, tokens ni claves dentro de HTML, JavaScript público o repositorio.

## 3. Matriz de permisos de API

| Ruta | Público | Chofer | Admin |
|---|---:|---:|---:|
| `GET /disponibilidad` | Sí | Sí | Sí |
| `POST /reservas` (solicitud validada) | Sí | Sí | Sí |
| `GET /reservas` | No | No | Sí |
| `GET /flota` | No | No | Sí |
| `GET /viajes` | No | No | Sí |
| `GET /ubicaciones` | No | No | Sí |
| `GET /chofer/:auto` | No | Solo su auto | Sí |
| `POST /viajes/iniciar` y `/finalizar` | No | Solo su auto | Sí |
| `POST /reservas/:id/recoger` | No | Solo reserva asignada | Sí |
| `POST /ubicacion` | No | Solo su auto | No |
| `DELETE /reservas/:id` | No | No | Sí |
| `GET /config` | No | No | No; retirar y reemplazar por datos mínimos según necesidad |

La autorización debe verificarse en el servidor para cada petición. Nunca confiar en `auto`, `id`, rol o identidad enviados por el navegador.

## 4. Orden seguro de implementación

1. Definir y probar el almacenamiento persistente antes de guardar usuarios y sesiones.
2. Crear tablas de usuarios, sesiones y asignaciones de chofer.
3. Implementar login, logout, expiración, revocación, hash de contraseñas y bootstrap inicial del administrador mediante variables de entorno de un solo uso.
4. Agregar middleware `requireAuth`, `requireRole` y comprobación de propiedad de vehículo/reserva.
5. Cerrar las rutas privadas antes de modificar los paneles.
6. Actualizar ambos paneles para iniciar sesión y usar cookies de sesión; eliminar `?auto=` como mecanismo de identidad y quitar URLs localhost.
7. Configurar HTTPS, cookies seguras, CSRF, CORS con origen permitido, límites de frecuencia y auditoría.
8. Probar con cuentas ficticias: público no lee datos, chofer A no ve auto B, chofer no cancela reservas, admin sí opera, sesión expirada bloquea acciones.
9. Solo después habilitar paneles y datos reales.

## 5. Criterios de aceptación

- Todas las rutas privadas responden 401 sin sesión.
- Las rutas de admin responden 403 a un chofer autenticado.
- Un chofer no puede cambiar el número de auto para leer otro itinerario.
- Las acciones de chofer validan que la reserva pertenezca a su asignación.
- No hay teléfonos, direcciones, coordenadas ni listados operativos accesibles públicamente.
- No hay secretos de autenticación en archivos públicos.
- Las pruebas automatizadas pasan antes de desplegar.

## 6. Bloqueos externos

- El titular debe revocar/rotar en Mercado Pago la credencial que estuvo expuesta; el cambio de código no revoca una credencial.
- No cargar credenciales de producción ni datos reales hasta completar la implementación y las pruebas.
- No desplegar, cambiar DNS ni conectar el Asistente Puerta Costa en esta etapa.

## 7. Límites de esta revisión

Este documento es un diseño. No se implementó login, no se cerraron todavía las rutas, no se migró la base de datos y no se ejecutaron pruebas de integración ni de penetración.
