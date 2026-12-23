-- Puerta Costa: estados explícitos para consentimiento de recorridos extendidos.
-- Aplicar sólo en migration-test hasta completar integración y revisión.
ALTER TABLE reservas
  ADD COLUMN IF NOT EXISTS desvio_estado TEXT NOT NULL DEFAULT 'no_requerido',
  ADD COLUMN IF NOT EXISTS desvio_token_hash TEXT,
  ADD COLUMN IF NOT EXISTS desvio_token_expira_en TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS viaje_alternativo_id BIGINT REFERENCES viajes(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='reservas_desvio_estado_valido') THEN
    ALTER TABLE reservas ADD CONSTRAINT reservas_desvio_estado_valido
      CHECK (desvio_estado IN ('no_requerido','pendiente','aceptado','rechazado','alternativa_ofrecida','alternativa_confirmada','revision_manual'));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_reservas_desvio_token_hash
  ON reservas (desvio_token_hash) WHERE desvio_token_hash IS NOT NULL;

INSERT INTO schema_migrations(version)
VALUES ('012_detour_consent_state')
ON CONFLICT (version) DO NOTHING;
