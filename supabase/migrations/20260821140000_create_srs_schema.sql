-- 20260821140000_create_srs_schema.sql
-- Creación del Esquema Físico para SRS Persistente por Concepto (Proyección de Repetición Espaciada)

CREATE TABLE IF NOT EXISTS public.srs_card_states (
    profile_id VARCHAR(128) NOT NULL DEFAULT 'default-profile',
    course_id VARCHAR(128) NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
    course_knowledge_item_id VARCHAR(128) NOT NULL,
    level INTEGER NOT NULL DEFAULT 0 CHECK (level >= 0 AND level <= 5),
    interval_days INTEGER NOT NULL DEFAULT 0 CHECK (interval_days >= 0),
    good_count INTEGER NOT NULL DEFAULT 0,
    bad_count INTEGER NOT NULL DEFAULT 0,
    last_score DOUBLE PRECISION,
    last_outcome_key VARCHAR(256),
    last_reviewed_at TIMESTAMP WITH TIME ZONE,
    next_review_at TIMESTAMP WITH TIME ZONE NOT NULL,
    algorithm_version VARCHAR(64) NOT NULL DEFAULT '1.0.0-srs',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    PRIMARY KEY (profile_id, course_id, course_knowledge_item_id)
);

CREATE INDEX IF NOT EXISTS idx_srs_card_states_due 
    ON public.srs_card_states (profile_id, course_id, next_review_at);

CREATE INDEX IF NOT EXISTS idx_srs_card_states_concept 
    ON public.srs_card_states (course_id, course_knowledge_item_id);

-- RLS
ALTER TABLE public.srs_card_states ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies 
        WHERE tablename = 'srs_card_states' AND policyname = 'srs_card_states_all_access'
    ) THEN
        CREATE POLICY srs_card_states_all_access ON public.srs_card_states
            FOR ALL
            USING (true)
            WITH CHECK (true);
    END IF;
END;
$$;
