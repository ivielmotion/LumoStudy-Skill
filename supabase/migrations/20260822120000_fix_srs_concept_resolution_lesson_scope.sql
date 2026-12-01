-- Corrección de alcance en resolución de conceptos SRS para lecciones
-- Fecha: 2026-08-22
--
-- Esta migración asegura que la traducción de IDs de conocimiento de una lección
-- a conceptos canónicos del curso utilice estrictamente la pareja:
-- (course_id, lesson_id, lesson_knowledge_item_id).
-- Esto evita que lecciones con IDs repetidos (como 'ki-001') actualicen
-- conceptos pertenecientes a otras lecciones.

-- 1. Función de resolución estricta por pareja (lesson_id + lesson_knowledge_item_id)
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
        -- Repaso de unidad: Los IDs ya son conceptos canónicos del curso
        SELECT cki.id
        FROM public.course_knowledge_items cki
        JOIN raw_ids raw ON raw.id = cki.id
        WHERE cki.course_id = p_course_id
          AND p_is_review

        UNION

        -- Estudio de lección: Coincidencia estricta de evidencia por curso, lección y concepto
        SELECT evidence.course_knowledge_item_id
        FROM public.course_knowledge_evidence evidence
        JOIN raw_ids raw ON raw.id = evidence.lesson_knowledge_item_id
        WHERE evidence.course_id = p_course_id
          AND NOT p_is_review
          AND (p_lesson_id IS NULL OR evidence.lesson_id = p_lesson_id)
    )
    SELECT DISTINCT mapped.id
    FROM mapped_ids mapped;
$$;

REVOKE ALL ON FUNCTION private.resolve_srs_concepts(VARCHAR, JSONB, BOOLEAN, VARCHAR) FROM PUBLIC;

-- 2. Actualización de recálculo histórico de SRS por concepto con filtro estricto de lección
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
                  FROM public.course_knowledge_evidence evidence
                  WHERE evidence.course_id = p_course_id
                    AND evidence.course_knowledge_item_id = v_concept_id
                    AND evidence.lesson_id = outcome.lesson_id
                    AND outcome.lesson_knowledge_item_ids ? evidence.lesson_knowledge_item_id
              )
            UNION ALL
            SELECT outcome.score, outcome.status, outcome.idempotency_key, outcome.occurred_at
            FROM public.review_activity_outcomes outcome
            WHERE p_is_review
              AND outcome.course_id = p_course_id
              AND outcome.course_knowledge_item_ids ? v_concept_id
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

-- 3. Actualización de reconstrucción de conceptos afectados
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

-- 4. Actualización de aplicación incremental de SRS con pareja de lección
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

-- 5. Actualización de la RPC atómica de estudio para pasar v_lesson_id
CREATE OR REPLACE FUNCTION public.submit_study_activity_outcome_atomic_rpc(
    p_outcome JSONB,
    p_gamification JSONB,
    p_srs_states JSONB,
    p_profile_id VARCHAR DEFAULT 'default-profile'
)
RETURNS JSONB
LANGUAGE PLPGSQL
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_course_id VARCHAR := NULLIF(TRIM(p_outcome->>'courseId'), '');
    v_lesson_id VARCHAR := NULLIF(TRIM(p_outcome->>'lessonId'), '');
    v_package_id VARCHAR := NULLIF(TRIM(p_outcome->>'packageId'), '');
    v_session_id VARCHAR := NULLIF(TRIM(p_outcome->>'sessionId'), '');
    v_activity_id VARCHAR := NULLIF(TRIM(p_outcome->>'activityId'), '');
    v_kind VARCHAR := NULLIF(TRIM(p_outcome->>'kind'), '');
    v_idempotency_key VARCHAR := NULLIF(TRIM(p_outcome->>'idempotencyKey'), '');
    v_score DOUBLE PRECISION := (p_outcome->>'score')::DOUBLE PRECISION;
    v_status VARCHAR := COALESCE(NULLIF(TRIM(p_outcome->>'status'), ''), 'completed');
    v_occurred_at TIMESTAMP WITH TIME ZONE := COALESCE(
        NULLIF(p_outcome->>'occurredAt', '')::TIMESTAMP WITH TIME ZONE,
        NOW()
    );
    v_lesson_ki_ids JSONB := COALESCE(p_outcome->'lessonKnowledgeItemIds', '[]'::jsonb);
    v_existing RECORD;
    v_is_duplicate BOOLEAN := false;
    v_srs_complete BOOLEAN := true;
    v_has_concepts BOOLEAN := false;
    v_repaired BOOLEAN := false;
    v_concept_id VARCHAR;
    v_gam_result JSONB;
    v_final_gam_state JSONB;
BEGIN
    IF v_course_id IS NULL OR v_lesson_id IS NULL OR v_idempotency_key IS NULL THEN
        RAISE EXCEPTION 'Payload de estudio inválido: faltan campos obligatorios.';
    END IF;

    PERFORM pg_advisory_xact_lock(
        hashtextextended(v_course_id, 0),
        hashtextextended(p_profile_id, 0)
    );

    IF NOT EXISTS (SELECT 1 FROM public.courses WHERE id = v_course_id) THEN
        RAISE EXCEPTION 'El curso % no existe.', v_course_id;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.lessons WHERE id = v_lesson_id AND course_id = v_course_id) THEN
        RAISE EXCEPTION 'La lección % no pertenece al curso %.', v_lesson_id, v_course_id;
    END IF;

    SELECT
        idempotency_key, course_id, lesson_id, package_id, session_id,
        activity_id, kind, lesson_knowledge_item_ids, score, occurred_at, status
    INTO v_existing
    FROM public.study_activity_outcomes
    WHERE idempotency_key = v_idempotency_key
    FOR UPDATE;

    IF v_existing.idempotency_key IS NOT NULL THEN
        v_is_duplicate := true;
        IF v_existing.course_id <> v_course_id
           OR v_existing.lesson_id <> v_lesson_id
           OR v_existing.package_id <> v_package_id
           OR v_existing.session_id <> v_session_id
           OR v_existing.activity_id <> v_activity_id
           OR v_existing.kind <> v_kind
           OR v_existing.lesson_knowledge_item_ids IS DISTINCT FROM v_lesson_ki_ids
           OR ABS(v_existing.score - v_score) > 0.0001
           OR v_existing.status IS DISTINCT FROM v_status
           OR v_existing.occurred_at IS DISTINCT FROM v_occurred_at THEN
            RAISE EXCEPTION 'Conflicto de idempotencia: Ya existe un outcome registrado con esta clave y diferente payload.';
        END IF;
    ELSE
        INSERT INTO public.study_activity_outcomes (
            idempotency_key, course_id, lesson_id, package_id, session_id,
            activity_id, kind, lesson_knowledge_item_ids, score,
            occurred_at, status
        ) VALUES (
            v_idempotency_key, v_course_id, v_lesson_id, v_package_id, v_session_id,
            v_activity_id, v_kind, v_lesson_ki_ids, v_score,
            v_occurred_at, v_status
        );
    END IF;

    -- En un reintento, comprobar si los conceptos de esta lección están completos en SRS
    FOR v_concept_id IN
        SELECT resolved.course_knowledge_item_id
        FROM private.resolve_srs_concepts(v_course_id, v_lesson_ki_ids, false, v_lesson_id) resolved
    LOOP
        v_has_concepts := true;
        IF NOT EXISTS (
            SELECT 1
            FROM public.srs_card_states state
            WHERE state.profile_id = p_profile_id
              AND state.course_id = v_course_id
              AND state.course_knowledge_item_id = v_concept_id
              AND state.last_outcome_key = v_idempotency_key
        ) THEN
            v_srs_complete := false;
        END IF;
    END LOOP;

    IF v_is_duplicate AND v_has_concepts AND NOT v_srs_complete THEN
        PERFORM private.rebuild_srs_concepts(p_profile_id, v_course_id, v_lesson_ki_ids, false, v_lesson_id);
        v_repaired := true;
    ELSIF NOT v_is_duplicate THEN
        PERFORM private.apply_srs_outcome_incremental(
            p_profile_id, v_course_id, v_lesson_ki_ids, false,
            v_score, v_status, v_idempotency_key, v_occurred_at, v_lesson_id
        );
    END IF;

    v_gam_result := private.apply_gamification_event_incremental(p_gamification, p_profile_id);
    IF v_gam_result->>'created' = 'true' AND v_is_duplicate THEN
        v_repaired := true;
    END IF;

    SELECT jsonb_build_object(
        'profileId', gs.profile_id,
        'xp', gs.xp,
        'level', gs.level,
        'streakDays', gs.streak_days,
        'cardsMastered', gs.cards_mastered,
        'quizzesCompleted', gs.quizzes_completed,
        'gamesPlayed', gs.games_played,
        'cognitiveScores', gs.cognitive_scores,
        'lastActivityDate', gs.last_activity_date,
        'updatedAt', gs.updated_at
    )
    INTO v_final_gam_state
    FROM public.gamification_states gs
    WHERE gs.profile_id = p_profile_id;

    RETURN jsonb_build_object(
        'success', true,
        'savedOutcome', p_outcome,
        'gamificationState', v_final_gam_state,
        'status', CASE
            WHEN v_repaired THEN 'repaired'
            WHEN v_is_duplicate THEN 'duplicate-complete'
            ELSE 'created'
        END
    );
END;
$$;

-- Mantener los permisos de la RPC publicada anteriormente; la corrección de
-- alcance no debe cambiar quién puede usar el flujo existente.
GRANT EXECUTE ON FUNCTION public.submit_study_activity_outcome_atomic_rpc(JSONB, JSONB, JSONB, VARCHAR) TO anon, authenticated, service_role;
