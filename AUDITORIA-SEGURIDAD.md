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

1. Revocar/rotar la credencial de Mercado Pago expuesta.
2. Diseñar autenticación real con sesiones seguras y roles separados (administrador y chofer); no usar secretos incrustados en HTML.
3. Proteger todas las rutas administrativas, de chofer y de datos personales. Eliminar listados públicos.
4. Rehacer reservas con validación estricta del servidor y transacciones para disponibilidad/asignación.
5. Separar estado de reserva y estado de pago; transferencia y comprobante quedan pendientes hasta revisión humana.
6. Configurar CORS por origen, cabeceras de seguridad, límites de frecuencia y registros de auditoría.
7. Migrar a base persistente y probar restauración de copias de seguridad.
8. Añadir pruebas automatizadas de autorización, privacidad, reservas simultáneas y pagos.
9. Recién después, integrar el Asistente Puerta Costa y evaluar WhatsApp Business.

## Regla de publicación
No desplegar, cambiar DNS ni conectar el asistente a datos reales hasta resolver los hallazgos críticos y superar las pruebas de aceptación con datos ficticios.
