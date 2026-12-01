-- Planificador provisional de SMA.
-- El paquete sigue siendo una unidad histórica, pero puede contener preguntas
-- producidas por varios métodos. El Documento Maestro no se modifica.

ALTER TABLE sma_exam_packages
    ADD COLUMN method_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN method_plan JSONB NOT NULL DEFAULT '{}'::jsonb;

UPDATE sma_exam_packages
SET method_ids = jsonb_build_array(method_id)
WHERE jsonb_array_length(method_ids) = 0;

ALTER TABLE sma_exam_interactions
    ADD COLUMN method_id VARCHAR(128),
    ADD COLUMN method_version VARCHAR(64);

UPDATE sma_exam_interactions AS interaction
SET method_id = package.method_id,
    method_version = package.method_version
FROM sma_exam_packages AS package
WHERE package.id = interaction.package_id
  AND interaction.method_id IS NULL;

CREATE INDEX idx_sma_exam_interactions_method
    ON sma_exam_interactions (package_id, method_id);
