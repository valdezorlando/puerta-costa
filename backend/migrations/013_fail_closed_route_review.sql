-- Puerta Costa: las reservas nuevas requieren revisión explícita del recorrido.
-- La revisión manual directa queda auditada y no reemplaza el consentimiento si hay desvío.
ALTER TABLE reservas
  ALTER COLUMN desvio_estado SET DEFAULT 'revision_manual',
  ADD COLUMN IF NOT EXISTS desvio_revision_manual_por BIGINT REFERENCES usuarios(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS desvio_revision_manual_en TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS desvio_revision_manual_motivo TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='reservas_desvio_revision_manual_motivo_valido') THEN
    ALTER TABLE reservas ADD CONSTRAINT reservas_desvio_revision_manual_motivo_valido
      CHECK (desvio_revision_manual_motivo IS NULL OR char_length(desvio_revision_manual_motivo) BETWEEN 20 AND 500);
  END IF;
END $$;

UPDATE reservas
SET desvio_estado='revision_manual'
WHERE desvio_estado='no_requerido'
  AND viaje_id IS NULL
  AND viaje_vuelta_id IS NULL;

INSERT INTO schema_migrations(version)
VALUES ('013_fail_closed_route_review')
ON CONFLICT (version) DO NOTHING;
