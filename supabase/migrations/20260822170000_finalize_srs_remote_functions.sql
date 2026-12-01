-- Ajuste final de las funciones SRS remotas.
-- Corrige sobrecargas antiguas y el bloqueo atómico de estudio.

-- Las versiones antiguas aceptaban menos argumentos y podían volver a usar
-- una resolución sin el alcance de la lección. Se eliminan sus firmas para que
-- quede una sola ruta vigente.
DROP FUNCTION IF EXISTS private.resolve_srs_concepts(VARCHAR, JSONB, BOOLEAN);
DROP FUNCTION IF EXISTS private.recompute_srs_for_concepts(VARCHAR, VARCHAR, JSONB, BOOLEAN);
DROP FUNCTION IF EXISTS private.rebuild_srs_concepts(VARCHAR, VARCHAR, JSONB, BOOLEAN);
DROP FUNCTION IF EXISTS private.apply_srs_outcome_incremental(VARCHAR, VARCHAR, JSONB, BOOLEAN, DOUBLE PRECISION, VARCHAR, VARCHAR, TIMESTAMP WITH TIME ZONE);

-- La versión anterior usaba dos argumentos bigint en pg_advisory_xact_lock,
-- pero PostgreSQL solo ofrece esa forma con una clave bigint o dos integer.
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
    p_profile_id := COALESCE(NULLIF(p_profile_id, ''), 'default-profile');

    IF v_course_id IS NULL OR v_lesson_id IS NULL OR v_idempotency_key IS NULL THEN
        RAISE EXCEPTION 'Payload de estudio inválido: faltan campos obligatorios.';
    END IF;

    PERFORM pg_advisory_xact_lock(
        hashtextextended(v_course_id || ':' || p_profile_id, 0)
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

-- La RPC de repaso debe usar la función única vigente y pasar explícitamente
-- el último argumento para evitar cualquier ambigüedad.
CREATE OR REPLACE FUNCTION public.submit_review_activity_outcome_atomic_rpc(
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
    v_idempotency_key VARCHAR := p_outcome->>'idempotencyKey';
    v_course_id VARCHAR := p_outcome->>'courseId';
    v_scope VARCHAR := COALESCE(p_outcome->>'scope', 'unit');
    v_unit_id VARCHAR := p_outcome->>'unitId';
    v_package_id VARCHAR := p_outcome->>'packageId';
    v_session_id VARCHAR := p_outcome->>'sessionId';
    v_activity_id VARCHAR := p_outcome->>'activityId';
    v_kind VARCHAR := p_outcome->>'kind';
    v_eval_level VARCHAR := p_outcome->>'evalLevel';
    v_course_ki_ids JSONB := COALESCE(p_outcome->'courseKnowledgeItemIds', '[]'::jsonb);
    v_lesson_ids JSONB := COALESCE(p_outcome->'lessonIds', '[]'::jsonb);
    v_relation_ids JSONB := COALESCE(p_outcome->'relationIds', '[]'::jsonb);
    v_score DOUBLE PRECISION := (p_outcome->>'score')::DOUBLE PRECISION;
    v_occurred_at TIMESTAMP WITH TIME ZONE := (p_outcome->>'occurredAt')::TIMESTAMP WITH TIME ZONE;
    v_status VARCHAR := COALESCE(p_outcome->>'status', 'completed');
    v_existing public.review_activity_outcomes%ROWTYPE;
    v_is_duplicate BOOLEAN := false;
    v_repaired BOOLEAN := false;
    v_srs_complete BOOLEAN := true;
    v_has_concepts BOOLEAN := false;
    v_concept_id VARCHAR;
    v_gam_result JSONB;
    v_saved_outcome JSONB;
BEGIN
    p_profile_id := COALESCE(NULLIF(p_profile_id, ''), 'default-profile');

    IF NULLIF(v_idempotency_key, '') IS NULL
       OR NULLIF(v_course_id, '') IS NULL
       OR NULLIF(v_unit_id, '') IS NULL
       OR NULLIF(v_package_id, '') IS NULL
       OR NULLIF(v_session_id, '') IS NULL
       OR NULLIF(v_activity_id, '') IS NULL
       OR v_score IS NULL
       OR v_occurred_at IS NULL THEN
        RAISE EXCEPTION 'Campos obligatorios de outcome de repaso ausentes';
    END IF;
    IF v_status NOT IN ('completed', 'abandoned') THEN
        RAISE EXCEPTION 'Estado de outcome de repaso inválido';
    END IF;
    IF p_gamification IS NULL OR jsonb_typeof(p_gamification) <> 'object' THEN
        RAISE EXCEPTION 'La gamificación debe formar parte de la operación atómica';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.courses WHERE id = v_course_id) THEN
        RAISE EXCEPTION 'Curso % no encontrado', v_course_id;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.units WHERE id = v_unit_id AND course_id = v_course_id) THEN
        RAISE EXCEPTION 'Unidad % no pertenece al curso %', v_unit_id, v_course_id;
    END IF;

    PERFORM pg_advisory_xact_lock(hashtext('lumo-outcome:' || p_profile_id || ':' || v_course_id));

    SELECT * INTO v_existing
    FROM public.review_activity_outcomes
    WHERE course_id = v_course_id
      AND idempotency_key = v_idempotency_key;

    IF FOUND THEN
        v_is_duplicate := true;
        IF v_existing.scope IS DISTINCT FROM v_scope
           OR v_existing.unit_id IS DISTINCT FROM v_unit_id
           OR v_existing.package_id IS DISTINCT FROM v_package_id
           OR v_existing.session_id IS DISTINCT FROM v_session_id
           OR v_existing.activity_id IS DISTINCT FROM v_activity_id
           OR v_existing.kind IS DISTINCT FROM v_kind
           OR v_existing.eval_level IS DISTINCT FROM v_eval_level
           OR v_existing.course_knowledge_item_ids IS DISTINCT FROM v_course_ki_ids
           OR v_existing.lesson_ids IS DISTINCT FROM v_lesson_ids
           OR v_existing.relation_ids IS DISTINCT FROM v_relation_ids
           OR ABS(v_existing.score - v_score) > 0.0001
           OR v_existing.status IS DISTINCT FROM v_status
           OR v_existing.occurred_at IS DISTINCT FROM v_occurred_at THEN
            RAISE EXCEPTION 'Conflicto de idempotencia: Ya existe un outcome registrado con esta clave y diferente payload.';
        END IF;
    ELSE
        INSERT INTO public.review_activity_outcomes (
            idempotency_key, course_id, scope, unit_id, package_id, session_id,
            activity_id, kind, eval_level, course_knowledge_item_ids,
            lesson_ids, relation_ids, score, occurred_at, status
        ) VALUES (
            v_idempotency_key, v_course_id, v_scope, v_unit_id, v_package_id, v_session_id,
            v_activity_id, v_kind, v_eval_level, v_course_ki_ids,
            v_lesson_ids, v_relation_ids, v_score, v_occurred_at, v_status
        );
    END IF;

    FOR v_concept_id IN
        SELECT resolved.course_knowledge_item_id
        FROM private.resolve_srs_concepts(v_course_id, v_course_ki_ids, true, NULL) resolved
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
        PERFORM private.rebuild_srs_concepts(p_profile_id, v_course_id, v_course_ki_ids, true, NULL);
        v_repaired := true;
    ELSIF NOT v_is_duplicate THEN
        PERFORM private.apply_srs_outcome_incremental(
            p_profile_id, v_course_id, v_course_ki_ids, true,
            v_score, v_status, v_idempotency_key, v_occurred_at, NULL
        );
    END IF;

    v_gam_result := private.apply_gamification_event_incremental(p_gamification, p_profile_id);
    IF v_gam_result->>'created' = 'true' AND v_is_duplicate THEN
        v_repaired := true;
    END IF;

    v_saved_outcome := jsonb_build_object(
        'courseId', v_course_id,
        'idempotencyKey', v_idempotency_key,
        'scope', v_scope,
        'unitId', v_unit_id,
        'packageId', v_package_id,
        'sessionId', v_session_id,
        'activityId', v_activity_id,
        'kind', v_kind,
        'evalLevel', v_eval_level,
        'courseKnowledgeItemIds', v_course_ki_ids,
        'lessonIds', v_lesson_ids,
        'relationIds', v_relation_ids,
        'score', v_score,
        'occurredAt', v_occurred_at,
        'status', v_status
    );

    RETURN jsonb_build_object(
        'success', true,
        'savedOutcome', v_saved_outcome,
        'gamificationState', v_gam_result->'state',
        'status', CASE
            WHEN v_repaired THEN 'repaired'
            WHEN v_is_duplicate THEN 'duplicate-complete'
            ELSE 'created'
        END
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.submit_study_activity_outcome_atomic_rpc(JSONB, JSONB, JSONB, VARCHAR) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.submit_review_activity_outcome_atomic_rpc(JSONB, JSONB, JSONB, VARCHAR) TO anon, authenticated, service_role;
