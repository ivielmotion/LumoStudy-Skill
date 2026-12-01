-- Examen de Dominio de Unidad
--
-- Este dominio es independiente de review_packages. El repaso existente
-- conserva sus tablas, sesiones y outcomes; el examen escrito necesita
-- preguntas trazables, intentos y evaluaciones cualitativas propias.

CREATE TABLE mastery_exam_packages (
    id VARCHAR(128) PRIMARY KEY,
    course_id VARCHAR(128) NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    unit_id VARCHAR(128) NOT NULL,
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
    unit_objective TEXT NOT NULL DEFAULT '',
    coverage JSONB NOT NULL DEFAULT '{}'::jsonb,
    is_current BOOLEAN NOT NULL DEFAULT FALSE,
    version INTEGER NOT NULL CHECK (version > 0),
    FOREIGN KEY (course_id, unit_id) REFERENCES units(course_id, id) ON DELETE CASCADE,
    CONSTRAINT uq_mastery_exam_package_version UNIQUE (course_id, unit_id, version)
);

CREATE UNIQUE INDEX uq_current_mastery_exam_package
    ON mastery_exam_packages (course_id, unit_id)
    WHERE is_current = TRUE;

CREATE INDEX idx_mastery_exam_packages_unit
    ON mastery_exam_packages (course_id, unit_id, updated_at DESC);

CREATE TABLE mastery_exam_questions (
    id VARCHAR(128) PRIMARY KEY,
    package_id VARCHAR(128) NOT NULL REFERENCES mastery_exam_packages(id) ON DELETE CASCADE,
    course_id VARCHAR(128) NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    unit_id VARCHAR(128) NOT NULL,
    position INTEGER NOT NULL CHECK (position > 0),
    context TEXT NOT NULL,
    prompt TEXT NOT NULL,
    response_guidance JSONB NOT NULL DEFAULT '[]'::jsonb,
    difficulty VARCHAR(32) NOT NULL CHECK (difficulty IN ('medium', 'hard')),
    required_course_knowledge_item_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    source_fragment_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    rubric JSONB NOT NULL DEFAULT '[]'::jsonb,
    reference_answer_outline JSONB NOT NULL DEFAULT '[]'::jsonb,
    FOREIGN KEY (course_id, unit_id) REFERENCES units(course_id, id) ON DELETE CASCADE,
    CONSTRAINT uq_mastery_exam_question_position UNIQUE (package_id, position)
);

CREATE INDEX idx_mastery_exam_questions_package
    ON mastery_exam_questions (package_id, position);

CREATE TABLE mastery_exam_question_lessons (
    question_id VARCHAR(128) NOT NULL REFERENCES mastery_exam_questions(id) ON DELETE CASCADE,
    lesson_id VARCHAR(128) NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
    PRIMARY KEY (question_id, lesson_id)
);

CREATE INDEX idx_mastery_exam_question_lessons_lesson
    ON mastery_exam_question_lessons (lesson_id);

CREATE TABLE mastery_exam_question_knowledge (
    question_id VARCHAR(128) NOT NULL REFERENCES mastery_exam_questions(id) ON DELETE CASCADE,
    course_id VARCHAR(128) NOT NULL,
    course_knowledge_item_id VARCHAR(128) NOT NULL,
    PRIMARY KEY (question_id, course_knowledge_item_id),
    FOREIGN KEY (course_id, course_knowledge_item_id)
        REFERENCES course_knowledge_items(course_id, id) ON DELETE CASCADE
);

CREATE INDEX idx_mastery_exam_question_knowledge_item
    ON mastery_exam_question_knowledge (course_id, course_knowledge_item_id);

CREATE TABLE mastery_exam_attempts (
    id VARCHAR(128) PRIMARY KEY,
    course_id VARCHAR(128) NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    unit_id VARCHAR(128) NOT NULL,
    package_id VARCHAR(128) NOT NULL REFERENCES mastery_exam_packages(id) ON DELETE CASCADE,
    profile_id VARCHAR(128) NOT NULL DEFAULT 'default-profile',
    status VARCHAR(32) NOT NULL CHECK (status IN ('in_progress', 'completed', 'abandoned')),
    question_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    current_question_index INTEGER NOT NULL DEFAULT 0 CHECK (current_question_index >= 0),
    started_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMP WITH TIME ZONE,
    final_score DOUBLE PRECISION CHECK (final_score IS NULL OR (final_score >= 0.0 AND final_score <= 1.0)),
    final_verdict VARCHAR(32) CHECK (final_verdict IS NULL OR final_verdict IN ('passed', 'needs_reinforcement')),
    FOREIGN KEY (course_id, unit_id) REFERENCES units(course_id, id) ON DELETE CASCADE
);

CREATE INDEX idx_mastery_exam_attempts_unit
    ON mastery_exam_attempts (course_id, unit_id, started_at DESC);

CREATE TABLE mastery_exam_answers (
    id VARCHAR(128) PRIMARY KEY,
    attempt_id VARCHAR(128) NOT NULL REFERENCES mastery_exam_attempts(id) ON DELETE CASCADE,
    question_id VARCHAR(128) NOT NULL REFERENCES mastery_exam_questions(id) ON DELETE CASCADE,
    submission_key VARCHAR(256) NOT NULL,
    response_text TEXT NOT NULL,
    status VARCHAR(32) NOT NULL CHECK (status IN ('submitted', 'evaluating', 'evaluated', 'error')),
    submitted_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_mastery_exam_answer_submission UNIQUE (attempt_id, submission_key),
    CONSTRAINT uq_mastery_exam_answer_question UNIQUE (attempt_id, question_id)
);

CREATE INDEX idx_mastery_exam_answers_attempt
    ON mastery_exam_answers (attempt_id, submitted_at);

CREATE TABLE mastery_exam_evaluations (
    id VARCHAR(128) PRIMARY KEY,
    answer_id VARCHAR(128) NOT NULL UNIQUE REFERENCES mastery_exam_answers(id) ON DELETE CASCADE,
    verdict VARCHAR(32) NOT NULL CHECK (verdict IN ('complete', 'partial', 'insufficient', 'incorrect')),
    score DOUBLE PRECISION NOT NULL CHECK (score >= 0.0 AND score <= 1.0),
    strengths TEXT NOT NULL,
    gaps TEXT NOT NULL,
    feedback TEXT NOT NULL,
    evaluated_knowledge_item_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    evaluator_version VARCHAR(64) NOT NULL,
    model TEXT NOT NULL,
    source_fragment_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    evaluated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

ALTER TABLE mastery_exam_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE mastery_exam_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE mastery_exam_question_lessons ENABLE ROW LEVEL SECURITY;
ALTER TABLE mastery_exam_question_knowledge ENABLE ROW LEVEL SECURITY;
ALTER TABLE mastery_exam_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE mastery_exam_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE mastery_exam_evaluations ENABLE ROW LEVEL SECURITY;

