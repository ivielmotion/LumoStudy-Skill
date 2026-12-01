-- Corrección: los ejemplos y casos de estudio son material de apoyo.
-- No se eliminan contenidos ni historiales existentes. La relación illustrates
-- permite que un ejemplo explique un concepto principal sin convertirse en
-- una tarjeta SRS independiente.

ALTER TABLE public.knowledge_relations
    DROP CONSTRAINT IF EXISTS knowledge_relations_relation_type_check;

ALTER TABLE public.knowledge_relations
    ADD CONSTRAINT knowledge_relations_relation_type_check CHECK (
        relation_type IN (
            'prerequisite', 'extension', 'related', 'similar',
            'continues', 'extends', 'complements', 'compares',
            'contradicts', 'illustrates'
        )
    );

-- Resuelve tanto IDs canónicos de repaso como IDs locales de una lección.
-- Si el ID pertenece a un ejemplo/caso, devuelve el concepto principal que
-- ilustra. Si no existe esa relación, no devuelve nada y no crea tarjeta SRS.
CREATE OR REPLACE FUNCTION private.resolve_srs_concepts(
    p_course_id VARCHAR,
    p_item_ids JSONB,
    p_is_review BOOLEAN,
    p_lesson_id VARCHAR DEFAULT NULL
)
RETURNS TABLE(course_knowledge_item_id VARCHAR)
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    WITH raw_ids AS (
        SELECT value AS id
        FROM jsonb_array_elements_text(COALESCE(p_item_ids, '[]'::jsonb))
        WHERE NULLIF(value, '') IS NOT NULL
    ),
    mapped_ids AS (
        -- Repaso de unidad: los IDs ya son canónicos del curso.
        SELECT cki.id
        FROM public.course_knowledge_items cki
        JOIN raw_ids raw ON raw.id = cki.id
        WHERE cki.course_id = p_course_id
          AND p_is_review

        UNION

        -- Actividad de lección: resolver por curso + lección + ID local.
        SELECT evidence.course_knowledge_item_id
        FROM public.course_knowledge_evidence evidence
        JOIN raw_ids raw ON raw.id = evidence.lesson_knowledge_item_id
        WHERE evidence.course_id = p_course_id
          AND NOT p_is_review
          AND (p_lesson_id IS NULL OR evidence.lesson_id = p_lesson_id)
    ),
    resolved AS (
        -- Los conceptos principales pasan directamente.
        SELECT mapped.id AS id
        FROM mapped_ids mapped
        JOIN public.course_knowledge_items source_item
          ON source_item.course_id = p_course_id
         AND source_item.id = mapped.id
        WHERE source_item.type NOT IN ('example', 'case_study')

        UNION

        -- Un ejemplo/caso solo aporta a sus conceptos principales.
        SELECT relation.target_item_id AS id
        FROM mapped_ids mapped
        JOIN public.course_knowledge_items source_item
          ON source_item.course_id = p_course_id
         AND source_item.id = mapped.id
        JOIN public.knowledge_relations relation
          ON relation.course_id = p_course_id
         AND relation.source_item_id = source_item.id
         AND relation.relation_type = 'illustrates'
        JOIN public.course_knowledge_items target_item
          ON target_item.course_id = p_course_id
         AND target_item.id = relation.target_item_id
        WHERE source_item.type IN ('example', 'case_study')
          AND target_item.type NOT IN ('example', 'case_study')
    )
    SELECT DISTINCT resolved.id
    FROM resolved;
$$;

REVOKE ALL ON FUNCTION private.resolve_srs_concepts(VARCHAR, JSONB, BOOLEAN, VARCHAR) FROM PUBLIC;

-- Reconstrucción histórica con la misma regla. Los resultados antiguos de un
-- ejemplo se transfieren al concepto principal solo si existe illustrates.
CREATE OR REPLACE FUNCTION private.recompute_srs_for_concepts(
    p_profile_id VARCHAR,
    p_course_id VARCHAR,
    p_item_ids JSONB,
    p_is_review BOOLEAN,
    p_lesson_id VARCHAR DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE PLPGSQL
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_concept_id VARCHAR;
    v_outcome RECORD;
    v_previous JSONB;
    v_count INTEGER := 0;
BEGIN
    FOR v_concept_id IN
        SELECT resolved.course_knowledge_item_id
        FROM private.resolve_srs_concepts(p_course_id, p_item_ids, p_is_review, p_lesson_id) resolved
    LOOP
        v_previous := NULL;

        FOR v_outcome IN
            SELECT outcome.score, outcome.status, outcome.idempotency_key, outcome.occurred_at
            FROM public.study_activity_outcomes outcome
            WHERE NOT p_is_review
              AND outcome.course_id = p_course_id
              AND EXISTS (
                  SELECT 1
                  FROM private.resolve_srs_concepts(
                      p_course_id,
                      outcome.lesson_knowledge_item_ids,
                      false,
                      outcome.lesson_id
                  ) resolved_outcome
                  WHERE resolved_outcome.course_knowledge_item_id = v_concept_id
              )
            UNION ALL
            SELECT outcome.score, outcome.status, outcome.idempotency_key, outcome.occurred_at
            FROM public.review_activity_outcomes outcome
            WHERE p_is_review
              AND outcome.course_id = p_course_id
              AND EXISTS (
                  SELECT 1
                  FROM private.resolve_srs_concepts(
                      p_course_id,
                      outcome.course_knowledge_item_ids,
                      true,
                      NULL
                  ) resolved_outcome
                  WHERE resolved_outcome.course_knowledge_item_id = v_concept_id
              )
            ORDER BY occurred_at, idempotency_key
        LOOP
            v_previous := private.calculate_srs_state(
                v_previous, p_profile_id, p_course_id, v_concept_id,
                v_outcome.score, v_outcome.status,
                v_outcome.idempotency_key, v_outcome.occurred_at
            );
        END LOOP;

        IF v_previous IS NULL THEN
            DELETE FROM public.srs_card_states
            WHERE profile_id = p_profile_id
              AND course_id = p_course_id
              AND course_knowledge_item_id = v_concept_id;
        ELSE
            INSERT INTO public.srs_card_states (
                profile_id, course_id, course_knowledge_item_id, level,
                interval_days, good_count, bad_count, last_score,
                last_outcome_key, last_reviewed_at, next_review_at,
                algorithm_version, created_at, updated_at
            ) VALUES (
                p_profile_id, p_course_id, v_concept_id,
                (v_previous->>'level')::INTEGER,
                (v_previous->>'intervalDays')::INTEGER,
                (v_previous->>'goodCount')::INTEGER,
                (v_previous->>'badCount')::INTEGER,
                (v_previous->>'lastScore')::DOUBLE PRECISION,
                v_previous->>'lastOutcomeKey',
                (v_previous->>'lastReviewedAt')::TIMESTAMP WITH TIME ZONE,
                (v_previous->>'nextReviewAt')::TIMESTAMP WITH TIME ZONE,
                COALESCE(v_previous->>'algorithmVersion', '1.0.0-srs'),
                COALESCE((v_previous->>'createdAt')::TIMESTAMP WITH TIME ZONE, NOW()),
                COALESCE((v_previous->>'updatedAt')::TIMESTAMP WITH TIME ZONE, NOW())
            )
            ON CONFLICT (profile_id, course_id, course_knowledge_item_id)
            DO UPDATE SET
                level = EXCLUDED.level,
                interval_days = EXCLUDED.interval_days,
                good_count = EXCLUDED.good_count,
                bad_count = EXCLUDED.bad_count,
                last_score = EXCLUDED.last_score,
                last_outcome_key = EXCLUDED.last_outcome_key,
                last_reviewed_at = EXCLUDED.last_reviewed_at,
                next_review_at = EXCLUDED.next_review_at,
                algorithm_version = EXCLUDED.algorithm_version,
                updated_at = EXCLUDED.updated_at;
        END IF;

        v_count := v_count + 1;
    END LOOP;

    RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION private.recompute_srs_for_concepts(VARCHAR, VARCHAR, JSONB, BOOLEAN, VARCHAR) FROM PUBLIC;

CREATE OR REPLACE FUNCTION private.rebuild_srs_concepts(
    p_profile_id VARCHAR,
    p_course_id VARCHAR,
    p_item_ids JSONB,
    p_is_review BOOLEAN,
    p_lesson_id VARCHAR DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE PLPGSQL
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    RETURN private.recompute_srs_for_concepts(p_profile_id, p_course_id, p_item_ids, p_is_review, p_lesson_id);
END;
$$;

REVOKE ALL ON FUNCTION private.rebuild_srs_concepts(VARCHAR, VARCHAR, JSONB, BOOLEAN, VARCHAR) FROM PUBLIC;

CREATE OR REPLACE FUNCTION private.apply_srs_outcome_incremental(
    p_profile_id VARCHAR,
    p_course_id VARCHAR,
    p_item_ids JSONB,
    p_is_review BOOLEAN,
    p_score DOUBLE PRECISION,
    p_status VARCHAR,
    p_outcome_key VARCHAR,
    p_occurred_at TIMESTAMP WITH TIME ZONE,
    p_lesson_id VARCHAR DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE PLPGSQL
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_concept_id VARCHAR;
    v_previous JSONB;
    v_next JSONB;
    v_count INTEGER := 0;
BEGIN
    FOR v_concept_id IN
        SELECT resolved.course_knowledge_item_id
        FROM private.resolve_srs_concepts(p_course_id, p_item_ids, p_is_review, p_lesson_id) resolved
    LOOP
        SELECT jsonb_build_object(
            'profileId', state.profile_id,
            'courseId', state.course_id,
            'courseKnowledgeItemId', state.course_knowledge_item_id,
            'level', state.level,
            'intervalDays', state.interval_days,
            'goodCount', state.good_count,
            'badCount', state.bad_count,
            'lastScore', state.last_score,
            'lastOutcomeKey', state.last_outcome_key,
            'lastReviewedAt', state.last_reviewed_at,
            'nextReviewAt', state.next_review_at,
            'algorithmVersion', state.algorithm_version,
            'createdAt', state.created_at,
            'updatedAt', state.updated_at
        )
        INTO v_previous
        FROM public.srs_card_states state
        WHERE state.profile_id = p_profile_id
          AND state.course_id = p_course_id
          AND state.course_knowledge_item_id = v_concept_id
        FOR UPDATE;

        v_next := private.calculate_srs_state(
            v_previous, p_profile_id, p_course_id, v_concept_id,
            p_score, p_status, p_outcome_key, p_occurred_at
        );

        INSERT INTO public.srs_card_states (
            profile_id, course_id, course_knowledge_item_id, level,
            interval_days, good_count, bad_count, last_score,
            last_outcome_key, last_reviewed_at, next_review_at,
            algorithm_version, created_at, updated_at
        ) VALUES (
            p_profile_id, p_course_id, v_concept_id,
            (v_next->>'level')::INTEGER,
            (v_next->>'intervalDays')::INTEGER,
            (v_next->>'goodCount')::INTEGER,
            (v_next->>'badCount')::INTEGER,
            (v_next->>'lastScore')::DOUBLE PRECISION,
            v_next->>'lastOutcomeKey',
            (v_next->>'lastReviewedAt')::TIMESTAMP WITH TIME ZONE,
            (v_next->>'nextReviewAt')::TIMESTAMP WITH TIME ZONE,
            COALESCE(v_next->>'algorithmVersion', '1.0.0-srs'),
            COALESCE((v_next->>'createdAt')::TIMESTAMP WITH TIME ZONE, NOW()),
            COALESCE((v_next->>'updatedAt')::TIMESTAMP WITH TIME ZONE, NOW())
        )
        ON CONFLICT (profile_id, course_id, course_knowledge_item_id)
        DO UPDATE SET
            level = EXCLUDED.level,
            interval_days = EXCLUDED.interval_days,
            good_count = EXCLUDED.good_count,
            bad_count = EXCLUDED.bad_count,
            last_score = EXCLUDED.last_score,
            last_outcome_key = EXCLUDED.last_outcome_key,
            last_reviewed_at = EXCLUDED.last_reviewed_at,
            next_review_at = EXCLUDED.next_review_at,
            algorithm_version = EXCLUDED.algorithm_version,
            updated_at = EXCLUDED.updated_at;

        v_count := v_count + 1;
    END LOOP;

    RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION private.apply_srs_outcome_incremental(VARCHAR, VARCHAR, JSONB, BOOLEAN, DOUBLE PRECISION, VARCHAR, VARCHAR, TIMESTAMP WITH TIME ZONE, VARCHAR) FROM PUBLIC;

