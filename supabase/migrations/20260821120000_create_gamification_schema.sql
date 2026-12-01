-- 20260821120000_create_gamification_schema.sql
-- Creación del Esquema Físico para Gamificación Separada (Fase 2 / SRS Readiness)

-- 1. Eventos de Gamificación (Gamification Events)
CREATE TABLE IF NOT EXISTS gamification_events (
    id VARCHAR(256) PRIMARY KEY,
    profile_id VARCHAR(128) NOT NULL DEFAULT 'default-profile',
    idempotency_key VARCHAR(256) NOT NULL,
    outcome_key VARCHAR(256) NOT NULL,
    course_id VARCHAR(128) NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    unit_id VARCHAR(128),
    lesson_id VARCHAR(128),
    activity_kind VARCHAR(64) NOT NULL,
    xp_earned INTEGER NOT NULL DEFAULT 0,
    cards_mastered_delta INTEGER NOT NULL DEFAULT 0,
    quizzes_delta INTEGER NOT NULL DEFAULT 0,
    games_delta INTEGER NOT NULL DEFAULT 0,
    occurred_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    status VARCHAR(64) NOT NULL DEFAULT 'completed',
    CONSTRAINT uq_gamification_profile_idempotency UNIQUE (profile_id, idempotency_key)
);

-- Índices de consulta rápida
CREATE INDEX IF NOT EXISTS idx_gamification_events_profile ON gamification_events(profile_id);
CREATE INDEX IF NOT EXISTS idx_gamification_events_course_unit ON gamification_events(course_id, unit_id);
CREATE INDEX IF NOT EXISTS idx_gamification_events_course_lesson ON gamification_events(course_id, lesson_id);

-- 2. Estado Agregado de Gamificación (Gamification States)
CREATE TABLE IF NOT EXISTS gamification_states (
    profile_id VARCHAR(128) PRIMARY KEY,
    xp INTEGER NOT NULL DEFAULT 0,
    level INTEGER NOT NULL DEFAULT 1,
    streak_days INTEGER NOT NULL DEFAULT 0,
    cards_mastered INTEGER NOT NULL DEFAULT 0,
    quizzes_completed INTEGER NOT NULL DEFAULT 0,
    games_played INTEGER NOT NULL DEFAULT 0,
    cognitive_scores JSONB NOT NULL DEFAULT '{"memory":0,"speed":0,"focus":0,"comprehension":0}'::jsonb,
    last_activity_date VARCHAR(32),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
