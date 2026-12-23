# Asistente Puerta Costa

## Objetivo
Incorporar un asistente de atención con IA en la web de Puerta Costa. Su nombre visible será **Asistente Puerta Costa**. La primera integración será el chat web; WhatsApp quedará para una segunda etapa.

Este documento define el alcance y las reglas. No instala dependencias, no modifica el backend y no activa ningún servicio externo.

## Funciones previstas

### Primera etapa: chat web informativo
- Responder preguntas frecuentes sobre destinos, modalidades, equipaje, mascotas, horarios y medios de pago usando únicamente información aprobada por Puerta Costa.
- Guiar al pasajero para iniciar una búsqueda o completar una reserva.
- Aclarar cuándo un precio es orientativo y cuándo está confirmado por el sistema.
- Derivar a una persona cuando falte información, haya una excepción o el pasajero lo solicite.

### Segunda etapa: consulta de reservas
- Consultar una reserva mediante código de reserva y una verificación adicional del titular (por ejemplo, código de un solo uso enviado al teléfono registrado).
- Informar solamente estados operativos permitidos: recibida, pendiente de verificación del pago, confirmada, cancelada o finalizada.
- Mostrar al pasajero únicamente los datos mínimos necesarios de su propia reserva.
- No permitir búsquedas públicas por nombre, teléfono o listados de reservas.

### Tercera etapa: WhatsApp
- Reutilizar la misma lógica de respuestas y las mismas reglas del chat web.
- Conectar un número empresarial mediante la plataforma oficial de WhatsApp Business.
- Mantener historial mínimo necesario, controles de acceso y derivación a una persona.
- No depender de automatizaciones no oficiales que puedan comprometer el número.

## Reglas de seguridad obligatorias
1. La IA no consulta directamente la base de datos ni recibe credenciales de base de datos.
2. El asistente accede solamente a endpoints específicos, autenticados y de solo lectura para consultas del pasajero.
3. La consulta de reserva requiere código y verificación adicional del titular.
4. Nunca revelar reservas de terceros, teléfonos completos, direcciones, ubicaciones de vehículos ni datos internos de choferes.
5. La IA no puede aprobar pagos, verificar transferencias, cambiar tarifas, asignar vehículos o butacas, cancelar reservas ni modificar estados.
6. Un comprobante adjunto no equivale a pago acreditado.
7. Si no hay información fiable, el asistente debe reconocerlo y derivar la consulta.
8. Aplicar límites de frecuencia, registros de auditoría sin datos personales innecesarios y protección contra abuso.
9. No enviar secretos, tokens ni datos personales a proveedores de IA salvo que exista una base legal, configuración y minimización aprobadas.

## Dependencias previas
El asistente no se conectará a reservas reales hasta que:
- Las rutas administrativas, de chofer y de reservas tengan autenticación y autorización.
- Se eliminen los endpoints públicos que exponen listados o información personal.
- Exista un endpoint limitado para que el pasajero consulte exclusivamente su reserva después de verificar su identidad.
- La creación de reservas, disponibilidad y asignación de butacas se validen en el servidor.
- Los estados de reserva y pago estén separados y tengan una transición controlada.
- La base de datos tenga almacenamiento persistente y copias de seguridad verificables.
- Se hayan rotado las credenciales de pago que pudieron quedar expuestas y se utilicen variables de entorno privadas.
- Existan pruebas automatizadas de autorización, privacidad y abuso.

## Experiencia propuesta
- Botón discreto de chat en la web, accesible desde celular y escritorio.
- Mensaje inicial: “¡Hola! Soy el Asistente Puerta Costa. Puedo ayudarte con destinos, reservas y pagos”.
- Accesos rápidos: “Consultar un viaje”, “Consultar mi reserva” y “Hablar con una persona”.
- El asistente no debe bloquear ni reemplazar el formulario de reservas.

## Criterios de aceptación
- El chat responde correctamente preguntas frecuentes aprobadas.
- No inventa tarifas, horarios, disponibilidad ni confirmaciones.
- No revela datos de otra persona aunque se le solicite.
- No puede ejecutar acciones administrativas o financieras.
- Las consultas de reservas quedan protegidas por verificación del titular.
- Si falla la IA o el servicio externo, el formulario normal sigue funcionando.
- Se prueba con datos ficticios antes de publicar.

## Orden de implementación
1. Corregir y probar seguridad del backend y almacenamiento.
2. Definir la fuente única de tarifas, destinos, políticas y preguntas frecuentes.
3. Crear endpoints limitados y seguros de consulta de reservas.
4. Integrar el chat web en modo informativo.
5. Habilitar consultas verificadas de reservas.
6. Evaluar y conectar WhatsApp Business.
7. Probar privacidad, seguridad, costos y continuidad antes de producción.
