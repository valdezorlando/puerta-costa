-- Puerta Costa: vincula por separado ida y vuelta y la parada individual de cada pasajero.
-- Aplicar únicamente en migration-test hasta completar pruebas.

ALTER TABLE reservas
  ADD COLUMN IF NOT EXISTS viaje_vuelta_id BIGINT REFERENCES viajes(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS auto_vuelta INTEGER,
  ADD COLUMN IF NOT EXISTS parada_id BIGINT REFERENCES viaje_paradas(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS parada_vuelta_id BIGINT REFERENCES viaje_paradas(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='reservas_auto_vuelta_valido') THEN
    ALTER TABLE reservas ADD CONSTRAINT reservas_auto_vuelta_valido
      CHECK (auto_vuelta IS NULL OR auto_vuelta BETWEEN 1 AND 6);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_reservas_viaje_vuelta ON reservas (viaje_vuelta_id);
CREATE INDEX IF NOT EXISTS idx_reservas_parada_ida ON reservas (parada_id);
CREATE INDEX IF NOT EXISTS idx_reservas_parada_vuelta ON reservas (parada_vuelta_id);

INSERT INTO schema_migrations (version)
VALUES ('006_round_trip_assignments')
ON CONFLICT (version) DO NOTHING;
