-- Documento Maestro reutilizable de SMA y contenido estructurado por método.
-- No modifica las tablas del sistema de aprendizaje, Tutor, SRS ni repasos.

CREATE TABLE sma_unit_knowledge_masters (
    id VARCHAR(128) PRIMARY KEY,
    course_id VARCHAR(128) NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    unit_id VARCHAR(128) NOT NULL,
    version INTEGER NOT NULL CHECK (version > 0),
    generator_version VARCHAR(64) NOT NULL,
    provider VARCHAR(64) NOT NULL DEFAULT 'openrouter',
    model TEXT NOT NULL,
    source_fingerprint TEXT NOT NULL,
    status VARCHAR(32) NOT NULL CHECK (status IN ('ready', 'stale', 'error')),
    generated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    error_message TEXT,
    included_lesson_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    concepts JSONB NOT NULL DEFAULT '[]'::jsonb,
    bridges JSONB NOT NULL DEFAULT '[]'::jsonb,
    antipatterns JSONB NOT NULL DEFAULT '[]'::jsonb,
    rubric JSONB NOT NULL DEFAULT '{}'::jsonb,
    transfer_contexts JSONB NOT NULL DEFAULT '[]'::jsonb,
    coverage JSONB NOT NULL DEFAULT '{}'::jsonb,
    is_current BOOLEAN NOT NULL DEFAULT FALSE,
    FOREIGN KEY (course_id, unit_id) REFERENCES units(course_id, id) ON DELETE CASCADE,
    CONSTRAINT uq_sma_master_version UNIQUE (course_id, unit_id, version)
);

CREATE UNIQUE INDEX uq_current_sma_unit_knowledge_master
    ON sma_unit_knowledge_masters (course_id, unit_id)
    WHERE is_current = TRUE;

CREATE INDEX idx_sma_unit_knowledge_masters_unit
    ON sma_unit_knowledge_masters (course_id, unit_id, updated_at DESC);

ALTER TABLE sma_exam_packages
    ADD COLUMN master_id VARCHAR(128) REFERENCES sma_unit_knowledge_masters(id),
    ADD COLUMN master_version INTEGER,
    ADD COLUMN scenario_keys JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE INDEX idx_sma_exam_packages_master
    ON sma_exam_packages (master_id);

ALTER TABLE sma_exam_interactions
    ADD COLUMN title TEXT,
    ADD COLUMN stimulus TEXT,
    ADD COLUMN choices JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN response_instruction TEXT,
    ADD COLUMN scenario_key VARCHAR(128);

ALTER TABLE sma_unit_knowledge_masters ENABLE ROW LEVEL SECURITY;
