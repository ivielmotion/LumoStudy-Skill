-- 20260814160500_create_lumostudy_schema.sql
-- Creación del Esquema Físico de Base de Datos para LumoStudy en PostgreSQL/Supabase

-- 1. Cursos
CREATE TABLE courses (
    id VARCHAR(128) PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- 2. Miembros de Cursos (Para autenticación y control RLS de Supabase)
CREATE TABLE course_members (
    id SERIAL PRIMARY KEY,
    course_id VARCHAR(128) NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    user_id UUID NOT NULL, -- Relación lógica con auth.users de Supabase
    role VARCHAR(64) NOT NULL DEFAULT 'student' CHECK (role IN ('student', 'tutor', 'admin')),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_course_members_user UNIQUE (course_id, user_id)
);

-- 3. Unidades
CREATE TABLE units (
    id VARCHAR(128) PRIMARY KEY,
    course_id VARCHAR(128) NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    CONSTRAINT uq_units_course_order UNIQUE (course_id, "order"),
    CONSTRAINT uq_units_course_id UNIQUE (course_id, id)
);

-- 4. Lecciones
CREATE TABLE lessons (
    id VARCHAR(128) PRIMARY KEY,
    course_id VARCHAR(128) NOT NULL,
    unit_id VARCHAR(128) NOT NULL,
    title TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    FOREIGN KEY (course_id, unit_id) REFERENCES units(course_id, id) ON DELETE CASCADE,
    CONSTRAINT uq_lessons_unit_order UNIQUE (unit_id, "order"),
    CONSTRAINT uq_lessons_course_id UNIQUE (course_id, id)
);

-- 5. Materiales Fuente
CREATE TABLE source_materials (
    id VARCHAR(128) PRIMARY KEY,
    course_id VARCHAR(128) NOT NULL,
    lesson_id VARCHAR(128) NOT NULL,
    title TEXT NOT NULL,
    file_name TEXT NOT NULL,
    file_type TEXT NOT NULL,
    text_content TEXT NOT NULL,
    uploaded_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    status VARCHAR(64) DEFAULT 'processing' CHECK (status IN ('processing', 'ready', 'error')),
    content_hash VARCHAR(128),
    storage_path TEXT, -- Ruta física en Supabase Storage
    FOREIGN KEY (course_id, lesson_id) REFERENCES lessons(course_id, id) ON DELETE CASCADE,
    CONSTRAINT uq_source_materials_lesson_id UNIQUE (lesson_id, id)
);

-- 6. Fragmentos Fuente
CREATE TABLE source_fragments (
    id VARCHAR(128) PRIMARY KEY,
    lesson_id VARCHAR(128) NOT NULL,
    material_id VARCHAR(128) NOT NULL,
    text TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    FOREIGN KEY (lesson_id, material_id) REFERENCES source_materials(lesson_id, id) ON DELETE CASCADE,
    CONSTRAINT uq_source_fragments_id UNIQUE (lesson_id, id)
);

-- 7. Conceptos Locales de Lección (Normalizados de Lesson.knowledgeItems)
CREATE TABLE lesson_knowledge_items (
    id VARCHAR(128) NOT NULL,
    course_id VARCHAR(128) NOT NULL,
    lesson_id VARCHAR(128) NOT NULL,
    type VARCHAR(64) NOT NULL CHECK (type IN ('concept', 'subconcept', 'definition', 'principle', 'rule', 'method', 'process', 'technical_term', 'example', 'case_study')),
    title TEXT NOT NULL,
    explanation TEXT NOT NULL,
    importance VARCHAR(32) NOT NULL CHECK (importance IN ('critical', 'high', 'medium', 'low')),
    source_quote TEXT,
    source_refs JSONB DEFAULT '[]'::jsonb, -- Array de strings con IDs de fragmentos
    scope VARCHAR(64) DEFAULT 'general' CHECK (scope IN ('general', 'domain_specific', 'case_specific')),
    PRIMARY KEY (lesson_id, id),
    FOREIGN KEY (course_id, lesson_id) REFERENCES lessons(course_id, id) ON DELETE CASCADE,
    CONSTRAINT uq_lesson_knowledge_items_composite UNIQUE (course_id, lesson_id, id)
);

-- 8. Conceptos Acumulativos del Curso (Normalizados de CourseKnowledge.items)
CREATE TABLE course_knowledge_items (
    id VARCHAR(128) NOT NULL,
    course_id VARCHAR(128) NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    type VARCHAR(64) NOT NULL,
    title TEXT NOT NULL,
    explanation TEXT NOT NULL,
    importance VARCHAR(32) NOT NULL CHECK (importance IN ('critical', 'high', 'medium', 'low')),
    scope VARCHAR(64) NOT NULL CHECK (scope IN ('general', 'domain_specific', 'case_specific')),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    PRIMARY KEY (course_id, id)
);

-- Mantener estable el timestamp agregado del conocimiento del curso.
CREATE SCHEMA IF NOT EXISTS private;

CREATE OR REPLACE FUNCTION private.touch_course_knowledge_item_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.touch_course_knowledge_item_updated_at() FROM PUBLIC;

CREATE TRIGGER trg_course_knowledge_item_updated_at
BEFORE INSERT OR UPDATE ON course_knowledge_items
FOR EACH ROW EXECUTE FUNCTION private.touch_course_knowledge_item_updated_at();

-- 9. Evidencias de Concepto de Curso (Normalizadas de CourseKnowledgeItem.evidence)
CREATE TABLE course_knowledge_evidence (
    id SERIAL PRIMARY KEY,
    course_id VARCHAR(128) NOT NULL,
    course_knowledge_item_id VARCHAR(128) NOT NULL,
    lesson_id VARCHAR(128) NOT NULL,
    lesson_knowledge_item_id VARCHAR(128) NOT NULL,
    source_refs JSONB NOT NULL DEFAULT '[]'::jsonb,
    FOREIGN KEY (course_id, course_knowledge_item_id) REFERENCES course_knowledge_items(course_id, id) ON DELETE CASCADE,
    FOREIGN KEY (course_id, lesson_id, lesson_knowledge_item_id) REFERENCES lesson_knowledge_items(course_id, lesson_id, id) ON DELETE CASCADE,
    CONSTRAINT uq_course_knowledge_evidence_composite UNIQUE (course_id, course_knowledge_item_id, lesson_id, lesson_knowledge_item_id)
);

CREATE OR REPLACE FUNCTION private.touch_course_knowledge_evidence_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND OLD.course_id IS DISTINCT FROM NEW.course_id THEN
        UPDATE public.course_knowledge_items
        SET updated_at = NOW()
        WHERE course_id = OLD.course_id;
    END IF;

    UPDATE public.course_knowledge_items
    SET updated_at = NOW()
    WHERE course_id = CASE WHEN TG_OP = 'DELETE' THEN OLD.course_id ELSE NEW.course_id END;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.touch_course_knowledge_evidence_updated_at() FROM PUBLIC;

CREATE TRIGGER trg_course_knowledge_evidence_updated_at
AFTER INSERT OR UPDATE OR DELETE ON course_knowledge_evidence
FOR EACH ROW EXECUTE FUNCTION private.touch_course_knowledge_evidence_updated_at();

-- 10. Relaciones de Conocimiento del Curso
CREATE TABLE knowledge_relations (
    id VARCHAR(128) PRIMARY KEY,
    course_id VARCHAR(128) NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    source_item_id VARCHAR(128) NOT NULL,
    target_item_id VARCHAR(128) NOT NULL,
    relation_type VARCHAR(64) NOT NULL CHECK (relation_type IN ('prerequisite', 'extension', 'related', 'similar', 'continues', 'extends', 'complements', 'compares', 'contradicts')),
    description TEXT NOT NULL,
    origin_lesson_id VARCHAR(128),
    origin_knowledge_item_id VARCHAR(128),
    FOREIGN KEY (course_id, source_item_id) REFERENCES course_knowledge_items(course_id, id) ON DELETE CASCADE,
    FOREIGN KEY (course_id, target_item_id) REFERENCES course_knowledge_items(course_id, id) ON DELETE CASCADE,
    FOREIGN KEY (course_id, origin_lesson_id, origin_knowledge_item_id) REFERENCES lesson_knowledge_items(course_id, lesson_id, id) ON DELETE RESTRICT,
    CONSTRAINT chk_knowledge_relations_origin CHECK (
        (origin_lesson_id IS NULL AND origin_knowledge_item_id IS NULL) OR 
        (origin_lesson_id IS NOT NULL AND origin_knowledge_item_id IS NOT NULL)
    )
);

-- 11. Paquetes de Estudio
CREATE TABLE study_packages (
    id VARCHAR(128) PRIMARY KEY,
    course_id VARCHAR(128) NOT NULL,
    lesson_id VARCHAR(128) NOT NULL,
    generator_version VARCHAR(64) NOT NULL,
    provider VARCHAR(64) NOT NULL DEFAULT 'openrouter',
    model TEXT NOT NULL,
    source_knowledge_fingerprint TEXT NOT NULL,
    status VARCHAR(32) NOT NULL CHECK (status IN ('ready', 'stale', 'error')),
    generated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    error_message TEXT,
    guide_entries JSONB NOT NULL DEFAULT '[]'::jsonb,  -- Estructura de StudyGuideEntry[]
    activities JSONB NOT NULL DEFAULT '[]'::jsonb,     -- Estructura de StudyActivity[]
    coverage JSONB NOT NULL DEFAULT '{}'::jsonb,       -- Estructura de StudyPackageCoverage
    is_current BOOLEAN NOT NULL DEFAULT TRUE,          -- Indica si es el paquete vigente
    version INTEGER NOT NULL CHECK (version > 0),      -- Versionado de paquetes por lección
    FOREIGN KEY (course_id, lesson_id) REFERENCES lessons(course_id, id) ON DELETE CASCADE,
    CONSTRAINT uq_study_packages_lesson_pkg UNIQUE (lesson_id, id),
    CONSTRAINT uq_study_packages_composite UNIQUE (course_id, lesson_id, id),
    CONSTRAINT uq_study_packages_version UNIQUE (course_id, lesson_id, version)
);

-- Índice único parcial que asegura solo un paquete "is_current = true" por lección y curso
CREATE UNIQUE INDEX uq_current_package_per_lesson ON study_packages (course_id, lesson_id) WHERE (is_current = TRUE);

-- 12. Estados de Entrega (Relación Estricta 1:1)
CREATE TABLE study_package_delivery_states (
    course_id VARCHAR(128) NOT NULL,
    lesson_id VARCHAR(128) NOT NULL,
    package_id VARCHAR(128) NOT NULL,
    sequence INTEGER NOT NULL,
    delivered_activity_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    activity_exposure_count JSONB NOT NULL DEFAULT '{}'::jsonb,
    knowledge_exposure_count JSONB NOT NULL DEFAULT '{}'::jsonb,
    last_session_at TIMESTAMP WITH TIME ZONE,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    PRIMARY KEY (course_id, lesson_id),
    FOREIGN KEY (course_id, lesson_id, package_id) REFERENCES study_packages(course_id, lesson_id, id) ON DELETE RESTRICT,
    CONSTRAINT uq_study_package_delivery_states_pkg UNIQUE (course_id, package_id)
);

-- 13. Sesiones de Estudio (Persistencia Histórica)
CREATE TABLE study_sessions (
    id VARCHAR(128) PRIMARY KEY,
    course_id VARCHAR(128) NOT NULL,
    lesson_id VARCHAR(128) NOT NULL,
    package_id VARCHAR(128) NOT NULL,
    sequence INTEGER NOT NULL,
    activity_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    selected_knowledge_item_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    uncovered_knowledge_item_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    FOREIGN KEY (course_id, lesson_id, package_id) REFERENCES study_packages(course_id, lesson_id, id) ON DELETE RESTRICT,
    CONSTRAINT uq_study_sessions_pkg_id UNIQUE (course_id, package_id, id),
    CONSTRAINT uq_study_sessions_pkg_seq UNIQUE (course_id, package_id, sequence)
);

-- 14. Outcomes de Práctica (Resultados)
CREATE TABLE study_activity_outcomes (
    course_id VARCHAR(128) NOT NULL,
    idempotency_key VARCHAR(256) NOT NULL,
    lesson_id VARCHAR(128) NOT NULL,
    package_id VARCHAR(128) NOT NULL,
    session_id VARCHAR(128) NOT NULL,
    activity_id VARCHAR(128) NOT NULL,
    kind VARCHAR(64) NOT NULL CHECK (kind IN ('flashcard', 'quiz', 'match', 'speed', 'cloze')),
    lesson_knowledge_item_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    score DOUBLE PRECISION NOT NULL CHECK (score >= 0.0 AND score <= 1.0),
    occurred_at TIMESTAMP WITH TIME ZONE NOT NULL,
    status VARCHAR(64) NOT NULL CHECK (status IN ('completed', 'abandoned')),
    PRIMARY KEY (course_id, idempotency_key),
    FOREIGN KEY (course_id, lesson_id, package_id) REFERENCES study_packages(course_id, lesson_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (course_id, package_id, session_id) REFERENCES study_sessions(course_id, package_id, id) ON DELETE RESTRICT
);

-- Índices de Rendimiento Curricular
CREATE INDEX idx_units_course ON units(course_id);
CREATE INDEX idx_lessons_unit ON lessons(unit_id);
CREATE INDEX idx_materials_lesson ON source_materials(lesson_id);
CREATE INDEX idx_fragments_material ON source_fragments(material_id);
CREATE INDEX idx_lesson_knowledge_lesson ON lesson_knowledge_items(lesson_id);
CREATE INDEX idx_course_knowledge_course ON course_knowledge_items(course_id);
CREATE INDEX idx_relations_course ON knowledge_relations(course_id);
CREATE INDEX idx_packages_course_lesson ON study_packages(course_id, lesson_id);
CREATE INDEX idx_sessions_package ON study_sessions(package_id);
CREATE INDEX idx_delivery_package ON study_package_delivery_states(package_id);
CREATE INDEX idx_outcomes_course ON study_activity_outcomes(course_id);
CREATE INDEX idx_outcomes_lesson_package ON study_activity_outcomes(lesson_id, package_id);
CREATE INDEX idx_outcomes_session ON study_activity_outcomes(session_id);
