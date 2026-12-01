-- SMA reemplaza por completo el dominio antiguo de Examen de Dominio.
-- El sistema de aprendizaje (study_packages, review_packages, SRS y Tutor)
-- no se modifica en esta migración.

DROP TABLE IF EXISTS mastery_exam_evaluations CASCADE;
DROP TABLE IF EXISTS mastery_exam_answers CASCADE;
DROP TABLE IF EXISTS mastery_exam_attempts CASCADE;
DROP TABLE IF EXISTS mastery_exam_question_knowledge CASCADE;
DROP TABLE IF EXISTS mastery_exam_question_lessons CASCADE;
DROP TABLE IF EXISTS mastery_exam_questions CASCADE;
DROP TABLE IF EXISTS mastery_exam_packages CASCADE;

CREATE TABLE sma_exam_packages (
    id VARCHAR(128) PRIMARY KEY,
    course_id VARCHAR(128) NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    unit_id VARCHAR(128) NOT NULL,
    method_id VARCHAR(128) NOT NULL,
    method_version VARCHAR(64) NOT NULL,
    generator_version VARCHAR(64) NOT NULL,
    evaluator_version VARCHAR(64) NOT NULL,
    provider VARCHAR(64) NOT NULL DEFAULT 'openrouter',
    model TEXT NOT NULL,
    source_fingerprint TEXT NOT NULL,
    status VARCHAR(32) NOT NULL CHECK (status IN ('ready', 'stale', 'error')),
    generated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    error_message TEXT,
    included_lesson_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    case_title TEXT NOT NULL,
    case_narrative TEXT NOT NULL,
    selection_reason TEXT NOT NULL DEFAULT '',
    coverage JSONB NOT NULL DEFAULT '{}'::jsonb,
    is_current BOOLEAN NOT NULL DEFAULT FALSE,
    version INTEGER NOT NULL CHECK (version > 0),
    FOREIGN KEY (course_id, unit_id) REFERENCES units(course_id, id) ON DELETE CASCADE,
    CONSTRAINT uq_sma_exam_package_version UNIQUE (course_id, unit_id, version)
);

CREATE UNIQUE INDEX uq_current_sma_exam_package
    ON sma_exam_packages (course_id, unit_id)
    WHERE is_current = TRUE;

CREATE INDEX idx_sma_exam_packages_unit
    ON sma_exam_packages (course_id, unit_id, updated_at DESC);

CREATE TABLE sma_exam_interactions (
    id VARCHAR(128) PRIMARY KEY,
    package_id VARCHAR(128) NOT NULL REFERENCES sma_exam_packages(id) ON DELETE CASCADE,
    course_id VARCHAR(128) NOT NULL,
    unit_id VARCHAR(128) NOT NULL,
    position INTEGER NOT NULL CHECK (position > 0),
    interaction_type VARCHAR(32) NOT NULL CHECK (interaction_type IN ('chat')),
    prompt TEXT NOT NULL,
    coverage_item_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    required_lesson_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    source_fragment_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    rubric JSONB NOT NULL DEFAULT '[]'::jsonb,
    reference_answer_outline JSONB NOT NULL DEFAULT '[]'::jsonb,
    FOREIGN KEY (course_id, unit_id) REFERENCES units(course_id, id) ON DELETE CASCADE,
    CONSTRAINT uq_sma_exam_interaction_position UNIQUE (package_id, position)
);

CREATE INDEX idx_sma_exam_interactions_package
    ON sma_exam_interactions (package_id, position);

CREATE TABLE sma_exam_attempts (
    id VARCHAR(128) PRIMARY KEY,
    course_id VARCHAR(128) NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    unit_id VARCHAR(128) NOT NULL,
    package_id VARCHAR(128) NOT NULL REFERENCES sma_exam_packages(id) ON DELETE CASCADE,
    method_id VARCHAR(128) NOT NULL,
    method_version VARCHAR(64) NOT NULL,
    profile_id VARCHAR(128) NOT NULL DEFAULT 'default-profile',
    status VARCHAR(32) NOT NULL CHECK (status IN ('in_progress', 'completed', 'abandoned')),
    interaction_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    current_interaction_index INTEGER NOT NULL DEFAULT 0 CHECK (current_interaction_index >= 0),
    evaluated_coverage_item_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    started_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMP WITH TIME ZONE,
    final_score DOUBLE PRECISION CHECK (final_score IS NULL OR (final_score >= 0.0 AND final_score <= 1.0)),
    final_verdict VARCHAR(32) CHECK (final_verdict IS NULL OR final_verdict IN ('passed', 'needs_reinforcement')),
    FOREIGN KEY (course_id, unit_id) REFERENCES units(course_id, id) ON DELETE CASCADE
);

CREATE INDEX idx_sma_exam_attempts_unit
    ON sma_exam_attempts (course_id, unit_id, started_at DESC);

CREATE TABLE sma_exam_answers (
    id VARCHAR(128) PRIMARY KEY,
    attempt_id VARCHAR(128) NOT NULL REFERENCES sma_exam_attempts(id) ON DELETE CASCADE,
    interaction_id VARCHAR(128) NOT NULL REFERENCES sma_exam_interactions(id) ON DELETE CASCADE,
    submission_key VARCHAR(256) NOT NULL,
    response_text TEXT NOT NULL,
    status VARCHAR(32) NOT NULL CHECK (status IN ('submitted', 'evaluating', 'evaluated', 'error')),
    submitted_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_sma_exam_answer_submission UNIQUE (attempt_id, submission_key),
    CONSTRAINT uq_sma_exam_answer_interaction UNIQUE (attempt_id, interaction_id)
);

CREATE INDEX idx_sma_exam_answers_attempt
    ON sma_exam_answers (attempt_id, submitted_at);

CREATE TABLE sma_exam_evaluations (
    id VARCHAR(128) PRIMARY KEY,
    answer_id VARCHAR(128) NOT NULL UNIQUE REFERENCES sma_exam_answers(id) ON DELETE CASCADE,
    verdict VARCHAR(32) NOT NULL CHECK (verdict IN ('complete', 'partial', 'insufficient', 'incorrect')),
    score DOUBLE PRECISION NOT NULL CHECK (score >= 0.0 AND score <= 1.0),
    strengths TEXT NOT NULL,
    gaps TEXT NOT NULL,
    feedback TEXT NOT NULL,
    evaluated_coverage_item_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    evaluator_version VARCHAR(64) NOT NULL,
    model TEXT NOT NULL,
    source_fragment_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    evaluated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

ALTER TABLE sma_exam_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE sma_exam_interactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE sma_exam_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE sma_exam_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE sma_exam_evaluations ENABLE ROW LEVEL SECURITY;
