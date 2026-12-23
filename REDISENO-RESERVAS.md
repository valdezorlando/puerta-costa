# Rediseño del sistema de reservas — Puerta Costa

## Estado
Documento de diseño para trabajar en la rama `security/audit-hardening`. No modifica la web publicada ni la rama `main`. El formulario actual se conserva hasta que el reemplazo esté implementado y probado.

## Objetivo
Reemplazar el formulario largo actual por un recorrido guiado, simple en celular y con información clara antes de reservar. Se conservan mapas, flota, disponibilidad, selección de butacas y vistas de choferes, pero se conectan a un flujo de reserva más ordenado.

## Flujo propuesto

### Paso 1 — Buscar viaje
Campos:
- Origen: localidad/zona y dirección de retiro (con buscador y mapa).
- Destino: localidad y dirección de llegada (con buscador y mapa).
- Modalidad: solo ida, solo vuelta o ida y vuelta.
- Fecha de cada tramo, mostrando únicamente las fechas necesarias.
- Cantidad de pasajeros.
- Tipo de servicio: compartido o exclusivo.

Validaciones:
- No permitir fechas anteriores a hoy.
- En ida y vuelta, la fecha de regreso debe ser posterior a la ida.
- No aceptar origen y destino iguales.
- La búsqueda no crea una reserva ni bloquea butacas.

### Paso 2 — Disponibilidad y servicio
- Consultar disponibilidad en el servidor para cada tramo/fecha.
- Compartido: mostrar vehículos y butacas realmente libres; permitir elegir la cantidad de asientos solicitada.
- Exclusivo: reservar la unidad completa; no mostrar selección individual de butacas.
- Mostrar claramente si no hay disponibilidad y permitir cambiar fecha o modalidad.
- Mantener el mapa para precisar retiro y llegada.
- Mostrar precio calculado por servidor, nunca confiar en importes enviados por el navegador.

### Paso 3 — Pasajeros y confirmación
- Solicitar nombre y teléfono de contacto.
- Si hay más de un pasajero, permitir cargar los datos necesarios de cada uno.
- Mostrar resumen: recorrido, fechas, modalidad, cantidad de pasajeros, butacas, equipaje/extras y precio.
- Mostrar seña del 20% y saldo restante.
- Método de pago previsto: transferencia al alias `envara2027` y carga de comprobante.
- Estado inicial del pago/reserva: pendiente de verificación. Adjuntar un comprobante no acredita el ingreso del dinero ni confirma el viaje.
- El administrador verifica el ingreso y cambia el estado; recién entonces se confirma la reserva.

## Referencia de tarifa disponible
- Recorrido de referencia: Constitución → Pinamar.
- Servicio compartido: aproximadamente ARS 90.000 por pasajero.
- Seña ilustrativa del 20%: ARS 18.000 por pasajero.
- Saldo ilustrativo: ARS 72.000 por pasajero.

Esta es la única tarifa confirmada como referencia comercial por ahora. No se deben extrapolar automáticamente esos ARS 90.000 a otros orígenes, destinos, fechas o modalidades. El servicio exclusivo y los demás recorridos quedan como “precio a cotizar” hasta que se defina una tabla aprobada.

## Reglas de precio
1. La tarifa definitiva se calcula y valida en backend.
2. La tarifa compartida se multiplica por la cantidad de pasajeros.
3. La seña se calcula como el 20% del total validado por servidor.
4. Los extras (mascota con butaca, reposera, carpa, heladerita, equipaje adicional) no deben sumar importes hasta que sus precios estén definidos y aprobados.
5. El precio mostrado debe indicar si es estimado o confirmado.
6. No usar el valor actual del frontend como autoridad de cobro.

## Reglas de seguridad y operación antes de integrar
- Proteger con autenticación y autorización las rutas administrativas y de chofer.
- No exponer listados completos ni datos personales de pasajeros públicamente.
- Validar en backend origen, destino, fechas, pasajeros, modalidad, butacas y precio.
- Evitar doble reserva mediante una operación atómica/transacción.
- Verificar comprobantes y mantener auditoría de cambios de estado.
- Resolver almacenamiento persistente de la base de datos antes de desplegar en un entorno con filesystem efímero.
- Rotar/revocar cualquier credencial de pago que haya quedado publicada; nunca volver a guardar secretos en el repositorio.
- Configurar URLs de retorno reales sólo si se vuelve a integrar una pasarela de pago.

## Criterios de aceptación
- El flujo se puede completar desde un teléfono sin desplazarse por un formulario interminable.
- No se puede reservar más pasajeros que butacas disponibles.
- La ida y la vuelta consultan disponibilidad por separado.
- El servidor calcula el precio y la seña.
- Una carga de comprobante deja la reserva pendiente, nunca pagada automáticamente.
- Los paneles de administración y chofer no revelan información a usuarios no autorizados.
- Se prueba el recorrido completo con datos ficticios antes de publicar.
