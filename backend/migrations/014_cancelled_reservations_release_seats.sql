-- Puerta Costa: las reservas canceladas dejan de bloquear butacas.
CREATE OR REPLACE FUNCTION validar_conflicto_reserva()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  fecha_vuelta_efectiva TEXT;
BEGIN
  IF NEW.auto IS NOT NULL AND NEW.fecha_ida IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.fecha_ida || ':' || NEW.auto::text || ':ida', 0));
    IF EXISTS (
      SELECT 1 FROM reservas r
      WHERE r.id <> NEW.id
        AND r.estado_reserva <> 'cancelada'
        AND r.auto=NEW.auto AND r.fecha_ida=NEW.fecha_ida
        AND (
          r.tipo_contratacion='exclusivo' OR NEW.tipo_contratacion='exclusivo'
          OR (
            r.tipo_contratacion='butaca' AND NEW.tipo_contratacion='butaca'
            AND EXISTS (
              SELECT 1
              FROM jsonb_array_elements_text(r.butacas_seleccionadas) a(id)
              JOIN jsonb_array_elements_text(NEW.butacas_seleccionadas) b(id) ON a.id=b.id
            )
          )
        )
    ) THEN
      RAISE EXCEPTION 'RESERVA_NO_DISPONIBLE_IDA' USING ERRCODE='23P01';
    END IF;
  END IF;

  fecha_vuelta_efectiva := COALESCE(NEW.fecha_vuelta, NEW.fecha_ida);
  IF NEW.auto_vuelta IS NOT NULL AND fecha_vuelta_efectiva IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(fecha_vuelta_efectiva || ':' || NEW.auto_vuelta::text || ':vuelta', 0));
    IF EXISTS (
      SELECT 1 FROM reservas r
      WHERE r.id <> NEW.id
        AND r.estado_reserva <> 'cancelada'
        AND r.auto_vuelta=NEW.auto_vuelta
        AND COALESCE(r.fecha_vuelta, r.fecha_ida)=fecha_vuelta_efectiva
        AND (
          r.tipo_contratacion='exclusivo' OR NEW.tipo_contratacion='exclusivo'
          OR (
            r.tipo_contratacion='butaca' AND NEW.tipo_contratacion='butaca'
            AND EXISTS (
              SELECT 1
              FROM jsonb_array_elements_text(r.butacas_seleccionadas) a(id)
              JOIN jsonb_array_elements_text(NEW.butacas_seleccionadas) b(id) ON a.id=b.id
            )
          )
        )
    ) THEN
      RAISE EXCEPTION 'RESERVA_NO_DISPONIBLE_VUELTA' USING ERRCODE='23P01';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

INSERT INTO schema_migrations(version)
VALUES ('014_cancelled_reservations_release_seats')
ON CONFLICT (version) DO NOTHING;
