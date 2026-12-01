-- 20260820120000_create_review_domain_schema.sql
-- Creación del Esquema Físico para el Dominio de Repaso (Fase 9: Review Domain por Unidad y Curso)

-- 1. Paquetes de Repaso (Review Packages)
CREATE TABLE review_packages (
    id VARCHAR(128) PRIMARY KEY,
    course_id VARCHAR(128) NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    scope VARCHAR(32) NOT NULL CHECK (scope IN ('unit', 'course')),
    unit_id VARCHAR(128),
    generator_version VARCHAR(64) NOT NULL,
    provider VARCHAR(64) NOT NULL DEFAULT 'openrouter',
    model TEXT NOT NULL,
    source_knowledge_fingerprint TEXT NOT NULL,
    status VARCHAR(32) NOT NULL CHECK (status IN ('ready', 'stale', 'error')),
    generated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    error_message TEXT,
    included_lesson_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    activities JSONB NOT NULL DEFAULT '[]'::jsonb,
    coverage JSONB NOT NULL DEFAULT '{}'::jsonb,
    is_current BOOLEAN NOT NULL DEFAULT TRUE,
    version INTEGER NOT NULL CHECK (version > 0),
    FOREIGN KEY (course_id, unit_id) REFERENCES units(course_id, id) ON DELETE CASCADE,
    CONSTRAINT chk_review_packages_scope CHECK (
        (scope = 'unit' AND unit_id IS NOT NULL) OR
        (scope = 'course' AND unit_id IS NULL)
    ),
    CONSTRAINT uq_review_packages_version UNIQUE (course_id, scope, unit_id, version)
);

-- Índices únicos parciales para asegurar un único paquete is_current = true por unidad o curso
CREATE UNIQUE INDEX uq_current_review_package_unit ON review_packages (course_id, unit_id) WHERE (scope = 'unit' AND is_current = TRUE);
CREATE UNIQUE INDEX uq_current_review_package_course ON review_packages (course_id) WHERE (scope = 'course' AND is_current = TRUE);

-- 2. Estados de Entrega del Repaso (Review Delivery States)
CREATE TABLE review_package_delivery_states (
    id SERIAL PRIMARY KEY,
    course_id VARCHAR(128) NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    scope VARCHAR(32) NOT NULL CHECK (scope IN ('unit', 'course')),
    unit_id VARCHAR(128),
    package_id VARCHAR(128) NOT NULL REFERENCES review_packages(id) ON DELETE RESTRICT,
    sequence INTEGER NOT NULL,
    delivered_activity_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    activity_exposure_count JSONB NOT NULL DEFAULT '{}'::jsonb,
    knowledge_exposure_count JSONB NOT NULL DEFAULT '{}'::jsonb,
    last_session_at TIMESTAMP WITH TIME ZONE,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    FOREIGN KEY (course_id, unit_id) REFERENCES units(course_id, id) ON DELETE CASCADE,
    CONSTRAINT chk_review_delivery_scope CHECK (
        (scope = 'unit' AND unit_id IS NOT NULL) OR
        (scope = 'course' AND unit_id IS NULL)
    ),
    CONSTRAINT uq_review_delivery_package UNIQUE (course_id, package_id)
);

CREATE UNIQUE INDEX uq_review_delivery_unit ON review_package_delivery_states (course_id, unit_id) WHERE (scope = 'unit');
CREATE UNIQUE INDEX uq_review_delivery_course ON review_package_delivery_states (course_id) WHERE (scope = 'course');

-- 3. Sesiones de Repaso (Review Sessions)
CREATE TABLE review_sessions (
    id VARCHAR(128) PRIMARY KEY,
    course_id VARCHAR(128) NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    scope VARCHAR(32) NOT NULL CHECK (scope IN ('unit', 'course')),
    unit_id VARCHAR(128),
    package_id VARCHAR(128) NOT NULL REFERENCES review_packages(id) ON DELETE RESTRICT,
    sequence INTEGER NOT NULL,
    activity_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    selected_course_knowledge_item_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    uncovered_course_knowledge_item_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    FOREIGN KEY (course_id, unit_id) REFERENCES units(course_id, id) ON DELETE CASCADE,
    CONSTRAINT chk_review_sessions_scope CHECK (
        (scope = 'unit' AND unit_id IS NOT NULL) OR
        (scope = 'course' AND unit_id IS NULL)
    ),
    CONSTRAINT uq_review_sessions_pkg_seq UNIQUE (course_id, package_id, sequence)
);

-- 4. Outcomes de Repaso (Review Activity Outcomes)
CREATE TABLE review_activity_outcomes (
    course_id VARCHAR(128) NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    idempotency_key VARCHAR(256) NOT NULL,
    scope VARCHAR(32) NOT NULL CHECK (scope IN ('unit', 'course')),
    unit_id VARCHAR(128),
    package_id VARCHAR(128) NOT NULL REFERENCES review_packages(id) ON DELETE RESTRICT,
    session_id VARCHAR(128) NOT NULL REFERENCES review_sessions(id) ON DELETE RESTRICT,
    activity_id VARCHAR(128) NOT NULL,
    kind VARCHAR(64) NOT NULL CHECK (kind IN ('flashcard', 'quiz', 'match', 'speed', 'cloze')),
    eval_level VARCHAR(32) NOT NULL CHECK (eval_level IN ('recall', 'connection', 'application')),
    course_knowledge_item_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    lesson_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    relation_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    score DOUBLE PRECISION NOT NULL CHECK (score >= 0.0 AND score <= 1.0),
    occurred_at TIMESTAMP WITH TIME ZONE NOT NULL,
    status VARCHAR(64) NOT NULL CHECK (status IN ('completed', 'abandoned')),
    PRIMARY KEY (course_id, idempotency_key),
    FOREIGN KEY (course_id, unit_id) REFERENCES units(course_id, id) ON DELETE CASCADE
);

-- Índices de Rendimiento para Dominio de Repaso
CREATE INDEX idx_review_packages_unit ON review_packages(course_id, unit_id);
CREATE INDEX idx_review_packages_scope ON review_packages(course_id, scope);
CREATE INDEX idx_review_delivery_unit ON review_package_delivery_states(course_id, unit_id);
CREATE INDEX idx_review_sessions_pkg ON review_sessions(package_id);
CREATE INDEX idx_review_sessions_unit ON review_sessions(course_id, unit_id);
CREATE INDEX idx_review_outcomes_course ON review_activity_outcomes(course_id);
CREATE INDEX idx_review_outcomes_unit ON review_activity_outcomes(course_id, unit_id);
CREATE INDEX idx_review_outcomes_session ON review_activity_outcomes(session_id);
