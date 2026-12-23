-- Puerta Costa: integridad de asignación de vehículos y butacas bajo concurrencia.
-- La reserva toma un bloqueo transaccional por fecha y auto antes de validar conflictos.
CREATE OR REPLACE FUNCTION validar_conflicto_reserva()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.auto IS NULL OR NEW.fecha_ida IS NULL THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended(NEW.fecha_ida || ':' || NEW.auto::text, 0)
  );

  IF EXISTS (
    SELECT 1
    FROM reservas r
    WHERE r.fecha_ida = NEW.fecha_ida
      AND r.auto = NEW.auto
      AND r.id <> NEW.id
      AND (
        r.destino IS DISTINCT FROM NEW.destino
        OR r.tipo_contratacion = 'exclusivo'
        OR NEW.tipo_contratacion = 'exclusivo'
        OR (
          r.tipo_contratacion = 'butaca'
          AND NEW.tipo_contratacion = 'butaca'
          AND EXISTS (
            SELECT 1
            FROM jsonb_array_elements_text(r.butacas_seleccionadas) AS asiento(id)
            WHERE NEW.butacas_seleccionadas ? asiento.id
          )
        )
      )
  ) THEN
    RAISE EXCEPTION 'RESERVA_NO_DISPONIBLE'
      USING ERRCODE = '23P01';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validar_conflicto_reserva ON reservas;
CREATE TRIGGER trg_validar_conflicto_reserva
BEFORE INSERT OR UPDATE OF auto, destino, tipo_contratacion, butacas_seleccionadas, fecha_ida
ON reservas
FOR EACH ROW
EXECUTE FUNCTION validar_conflicto_reserva();

INSERT INTO schema_migrations (version)
VALUES ('003_reservation_integrity')
ON CONFLICT (version) DO NOTHING;
