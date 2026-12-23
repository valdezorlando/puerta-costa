-- Puerta Costa: consentimiento para bajar en una parada anterior al destino solicitado.
-- La parada alternativa sólo se asigna después de aceptación expresa del pasajero.
ALTER TABLE reservas
  ADD COLUMN IF NOT EXISTS alternativa_tipo TEXT,
  ADD COLUMN IF NOT EXISTS parada_alternativa_id BIGINT REFERENCES viaje_paradas(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='reservas_alternativa_tipo_valido') THEN
    ALTER TABLE reservas ADD CONSTRAINT reservas_alternativa_tipo_valido
      CHECK (alternativa_tipo IS NULL OR alternativa_tipo IN ('directa','descenso'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_reservas_parada_alternativa
  ON reservas (parada_alternativa_id) WHERE parada_alternativa_id IS NOT NULL;

INSERT INTO schema_migrations(version)
VALUES ('016_alternative_dropoff_consent')
ON CONFLICT (version) DO NOTHING;
