-- Puerta Costa: estado de recogida independiente para cada tramo.
ALTER TABLE reservas
  ADD COLUMN IF NOT EXISTS estado_recogida_vuelta TEXT NOT NULL DEFAULT 'pendiente',
  ADD COLUMN IF NOT EXISTS hora_recogida_vuelta TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='reservas_estado_recogida_vuelta_valido') THEN
    ALTER TABLE reservas ADD CONSTRAINT reservas_estado_recogida_vuelta_valido
      CHECK (estado_recogida_vuelta IN ('pendiente', 'recogido'));
  END IF;
END $$;

INSERT INTO schema_migrations(version)
VALUES ('007_round_trip_pickups')
ON CONFLICT (version) DO NOTHING;
