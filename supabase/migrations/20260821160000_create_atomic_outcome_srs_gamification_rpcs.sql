-- Atomicidad completa de resultados de estudio/repaso.
--
-- Esta migración no modifica contenido académico. Solo crea índices, funciones
-- de guardado y funciones de reparación de los estados derivados.
--
-- Las funciones de actividad hacen en una sola transacción:
--   1) guardar el resultado,
--   2) actualizar únicamente los conceptos afectados del SRS,
--   3) guardar el evento y el estado de gamificación.
-- Si una parte falla, PostgreSQL revierte todas las partes.

CREATE INDEX IF NOT EXISTS idx_study_activity_outcomes_lesson_ki_ids_gin
    ON public.study_activity_outcomes USING GIN (lesson_knowledge_item_ids);

CREATE INDEX IF NOT EXISTS idx_review_activity_outcomes_course_ki_ids_gin
    ON public.review_activity_outcomes USING GIN (course_knowledge_item_ids);

-- Devuelve los conceptos canónicos afectados por una actividad.
-- En estudio, los IDs de la lección se traducen mediante las evidencias del
-- curso. En repaso ya llegan IDs canónicos.
CREATE OR REPLACE FUNCTION private.resolve_srs_concepts(
    p_course_id VARCHAR,
    p_item_ids JSONB,
    p_is_review BOOLEAN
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
        SELECT cki.id
        FROM public.course_knowledge_items cki
        JOIN raw_ids raw ON raw.id = cki.id
        WHERE cki.course_id = p_course_id
          AND p_is_review

        UNION

        SELECT cki.id
        FROM public.course_knowledge_items cki
        JOIN raw_ids raw ON raw.id = cki.id
        WHERE cki.course_id = p_course_id
          AND NOT p_is_review

        UNION

        SELECT evidence.course_knowledge_item_id
        FROM public.course_knowledge_evidence evidence
        JOIN raw_ids raw ON raw.id = evidence.lesson_knowledge_item_id
        WHERE evidence.course_id = p_course_id
          AND NOT p_is_review
    )
    SELECT DISTINCT mapped.id
    FROM mapped_ids mapped

    UNION

    -- Compatibilidad con datos antiguos que no tienen todavía su fila
    -- normalizada en course_knowledge_items.
    SELECT DISTINCT raw.id
    FROM raw_ids raw
    WHERE NOT p_is_review
      AND NOT EXISTS (SELECT 1 FROM mapped_ids);
$$;

REVOKE ALL ON FUNCTION private.resolve_srs_concepts(VARCHAR, JSONB, BOOLEAN) FROM PUBLIC;

-- Calcula un estado SRS con las mismas reglas que usa la aplicación.
CREATE OR REPLACE FUNCTION private.calculate_srs_state(
    p_previous JSONB,
    p_profile_id VARCHAR,
    p_course_id VARCHAR,
    p_concept_id VARCHAR,
    p_score DOUBLE PRECISION,
    p_status VARCHAR,
    p_outcome_key VARCHAR,
    p_occurred_at TIMESTAMP WITH TIME ZONE
)
RETURNS JSONB
LANGUAGE PLPGSQL
STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
    v_score DOUBLE PRECISION := GREATEST(0.0, LEAST(1.0, COALESCE(p_score, 0.0)));
    v_prev_level INTEGER := GREATEST(0, LEAST(5, COALESCE((p_previous->>'level')::INTEGER, 0)));
    v_next_level INTEGER;
    v_interval_days INTEGER := 1;
    v_good_count INTEGER := COALESCE((p_previous->>'goodCount')::INTEGER, 0);
    v_bad_count INTEGER := COALESCE((p_previous->>'badCount')::INTEGER, 0);
    v_base_time TIMESTAMP WITH TIME ZONE := COALESCE(p_occurred_at, NOW());
    v_next_review_at TIMESTAMP WITH TIME ZONE;
    v_created_at TIMESTAMP WITH TIME ZONE := COALESCE(
        NULLIF(p_previous->>'createdAt', '')::TIMESTAMP WITH TIME ZONE,
        p_occurred_at,
        NOW()
    );
BEGIN
    IF p_previous IS NOT NULL AND p_previous->>'lastOutcomeKey' = p_outcome_key THEN
        RETURN p_previous;
    END IF;

    IF p_status = 'abandoned' THEN
        v_next_level := v_prev_level;
        v_bad_count := v_bad_count + 1;
    ELSIF v_score >= 0.80 THEN
        IF v_prev_level >= 5 THEN
            v_next_level := 5;
            v_interval_days := 60;
        ELSE
            v_next_level := v_prev_level + 1;
            v_interval_days := CASE v_next_level
                WHEN 1 THEN 1
                WHEN 2 THEN 3
                WHEN 3 THEN 7
                WHEN 4 THEN 14
                WHEN 5 THEN 30
                ELSE 30
            END;
        END IF;
        v_good_count := v_good_count + 1;
    ELSIF v_score >= 0.50 THEN
        v_next_level := GREATEST(1, v_prev_level);
    ELSE
        v_next_level := 1;
        v_bad_count := v_bad_count + 1;
    END IF;

    v_next_review_at := v_base_time + make_interval(days => v_interval_days);

    RETURN jsonb_build_object(
        'profileId', p_profile_id,
        'courseId', p_course_id,
        'courseKnowledgeItemId', p_concept_id,
        'level', v_next_level,
        'intervalDays', v_interval_days,
        'goodCount', v_good_count,
        'badCount', v_bad_count,
        'lastScore', v_score,
        'lastOutcomeKey', p_outcome_key,
        'lastReviewedAt', p_occurred_at,
        'nextReviewAt', v_next_review_at,
        'algorithmVersion', '1.0.0-srs',
        'createdAt', v_created_at,
        'updatedAt', COALESCE(p_occurred_at, NOW())
    );
END;
$$;

REVOKE ALL ON FUNCTION private.calculate_srs_state(JSONB, VARCHAR, VARCHAR, VARCHAR, DOUBLE PRECISION, VARCHAR, VARCHAR, TIMESTAMP WITH TIME ZONE) FROM PUBLIC;

-- Actualiza solo los conceptos afectados por un resultado nuevo.
CREATE OR REPLACE FUNCTION private.apply_srs_outcome_incremental(
    p_profile_id VARCHAR,
    p_course_id VARCHAR,
    p_item_ids JSONB,
    p_is_review BOOLEAN,
    p_score DOUBLE PRECISION,
    p_status VARCHAR,
    p_outcome_key VARCHAR,
    p_occurred_at TIMESTAMP WITH TIME ZONE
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
        FROM private.resolve_srs_concepts(p_course_id, p_item_ids, p_is_review) resolved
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
            v_next->>'algorithmVersion',
            (v_next->>'createdAt')::TIMESTAMP WITH TIME ZONE,
            (v_next->>'updatedAt')::TIMESTAMP WITH TIME ZONE
        )
        ON CONFLICT (profile_id, course_id, course_knowledge_item_id) DO UPDATE SET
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

REVOKE ALL ON FUNCTION private.apply_srs_outcome_incremental(VARCHAR, VARCHAR, JSONB, BOOLEAN, DOUBLE PRECISION, VARCHAR, VARCHAR, TIMESTAMP WITH TIME ZONE) FROM PUBLIC;

-- Repara solo los conceptos afectados, leyendo su historial. No reconstruye
-- el curso entero y no deja un borrado permanente si alguna inserción falla.
CREATE OR REPLACE FUNCTION private.rebuild_srs_concepts(
    p_profile_id VARCHAR,
    p_course_id VARCHAR,
    p_item_ids JSONB,
    p_is_review BOOLEAN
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
        FROM private.resolve_srs_concepts(p_course_id, p_item_ids, p_is_review) resolved
    LOOP
        v_previous := NULL;

        FOR v_outcome IN
            SELECT outcome.score, outcome.status, outcome.idempotency_key, outcome.occurred_at
            FROM public.study_activity_outcomes outcome
            WHERE NOT p_is_review
              AND outcome.course_id = p_course_id
              AND (
                  outcome.lesson_knowledge_item_ids ? v_concept_id
                  OR EXISTS (
                      SELECT 1
                      FROM public.course_knowledge_evidence evidence
                      WHERE evidence.course_id = p_course_id
                        AND evidence.course_knowledge_item_id = v_concept_id
                        AND outcome.lesson_knowledge_item_ids ? evidence.lesson_knowledge_item_id
                  )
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
                v_previous->>'algorithmVersion',
                (v_previous->>'createdAt')::TIMESTAMP WITH TIME ZONE,
                (v_previous->>'updatedAt')::TIMESTAMP WITH TIME ZONE
            )
            ON CONFLICT (profile_id, course_id, course_knowledge_item_id) DO UPDATE SET
                level = EXCLUDED.level,
                interval_days = EXCLUDED.interval_days,
                good_count = EXCLUDED.good_count,
                bad_count = EXCLUDED.bad_count,
                last_score = EXCLUDED.last_score,
                last_outcome_key = EXCLUDED.last_outcome_key,
                last_reviewed_at = EXCLUDED.last_reviewed_at,
                next_review_at = EXCLUDED.next_review_at,
                algorithm_version = EXCLUDED.algorithm_version,
                created_at = EXCLUDED.created_at,
                updated_at = EXCLUDED.updated_at;
        END IF;
        v_count := v_count + 1;
    END LOOP;

    RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION private.rebuild_srs_concepts(VARCHAR, VARCHAR, JSONB, BOOLEAN) FROM PUBLIC;

-- Estado de gamificación incremental. Solo reconstruye todo si el estado
-- agregado no existe y necesita repararse.
CREATE OR REPLACE FUNCTION private.apply_gamification_event_incremental(p_event JSONB, p_profile_id VARCHAR)
RETURNS JSONB
LANGUAGE PLPGSQL
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_event public.gamification_events%ROWTYPE;
    v_state_row public.gamification_states%ROWTYPE;
    v_state JSONB;
    v_event_id VARCHAR := NULLIF(p_event->>'id', '');
    v_idempotency_key VARCHAR := NULLIF(p_event->>'idempotencyKey', '');
    v_outcome_key VARCHAR := NULLIF(p_event->>'outcomeKey', '');
    v_course_id VARCHAR := NULLIF(p_event->>'courseId', '');
    v_unit_id VARCHAR := NULLIF(p_event->>'unitId', '');
    v_lesson_id VARCHAR := NULLIF(p_event->>'lessonId', '');
    v_activity_kind VARCHAR := NULLIF(p_event->>'activityKind', '');
    v_xp INTEGER := COALESCE((p_event->>'xpEarned')::INTEGER, 0);
    v_cards INTEGER := COALESCE((p_event->>'cardsMasteredDelta')::INTEGER, 0);
    v_quizzes INTEGER := COALESCE((p_event->>'quizzesDelta')::INTEGER, 0);
    v_games INTEGER := COALESCE((p_event->>'gamesDelta')::INTEGER, 0);
    v_occurred_at TIMESTAMP WITH TIME ZONE := COALESCE((p_event->>'occurredAt')::TIMESTAMP WITH TIME ZONE, NOW());
    v_status VARCHAR := COALESCE(p_event->>'status', 'completed');
    v_created BOOLEAN := false;
    v_date_text VARCHAR(32);
    v_date_already_seen BOOLEAN := false;
    v_last_date VARCHAR(32);
    v_cognitive JSONB;
BEGIN
    p_profile_id := COALESCE(NULLIF(p_profile_id, ''), 'default-profile');

    IF v_idempotency_key IS NULL OR v_outcome_key IS NULL OR v_course_id IS NULL OR v_event_id IS NULL THEN
        RAISE EXCEPTION 'Perfil, evento, resultado, curso y claves de idempotencia son obligatorios';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.courses WHERE id = v_course_id) THEN
        RAISE EXCEPTION 'Curso % no encontrado', v_course_id;
    END IF;
    IF v_unit_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.units WHERE id = v_unit_id AND course_id = v_course_id
    ) THEN
        RAISE EXCEPTION 'Unidad % no pertenece al curso %', v_unit_id, v_course_id;
    END IF;
    IF v_lesson_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.lessons WHERE id = v_lesson_id AND course_id = v_course_id
    ) THEN
        RAISE EXCEPTION 'Lección % no pertenece al curso %', v_lesson_id, v_course_id;
    END IF;
    IF v_status NOT IN ('completed', 'abandoned') THEN
        RAISE EXCEPTION 'Estado de gamificación inválido';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtext('lumo-gamification:' || p_profile_id));

    SELECT * INTO v_event
    FROM public.gamification_events
    WHERE profile_id = p_profile_id
      AND idempotency_key = v_idempotency_key;

    IF FOUND THEN
        IF v_event.outcome_key IS DISTINCT FROM v_outcome_key
           OR v_event.course_id IS DISTINCT FROM v_course_id
           OR v_event.unit_id IS DISTINCT FROM v_unit_id
           OR v_event.lesson_id IS DISTINCT FROM v_lesson_id
           OR v_event.activity_kind IS DISTINCT FROM v_activity_kind
           OR v_event.xp_earned IS DISTINCT FROM v_xp
           OR v_event.cards_mastered_delta IS DISTINCT FROM v_cards
           OR v_event.quizzes_delta IS DISTINCT FROM v_quizzes
           OR v_event.games_delta IS DISTINCT FROM v_games
           OR v_event.occurred_at IS DISTINCT FROM v_occurred_at
           OR v_event.status IS DISTINCT FROM v_status THEN
            RAISE EXCEPTION 'Conflicto de idempotencia: el evento existente tiene otro contenido';
        END IF;
    ELSE
        INSERT INTO public.gamification_events (
            id, profile_id, idempotency_key, outcome_key, course_id, unit_id,
            lesson_id, activity_kind, xp_earned, cards_mastered_delta,
            quizzes_delta, games_delta, occurred_at, status
        ) VALUES (
            v_event_id, p_profile_id, v_idempotency_key, v_outcome_key,
            v_course_id, v_unit_id, v_lesson_id, v_activity_kind, v_xp,
            v_cards, v_quizzes, v_games, v_occurred_at, v_status
        )
        RETURNING * INTO v_event;
        v_created := true;
    END IF;

    SELECT * INTO v_state_row
    FROM public.gamification_states
    WHERE profile_id = p_profile_id
    FOR UPDATE;

    IF NOT FOUND THEN
        v_state := private.rebuild_gamification_state(p_profile_id);
    ELSIF v_created THEN
        v_date_text := v_occurred_at::DATE::VARCHAR;
        SELECT EXISTS (
            SELECT 1
            FROM public.gamification_events other_event
            WHERE other_event.profile_id = p_profile_id
              AND other_event.occurred_at::DATE = v_occurred_at::DATE
              AND other_event.id <> v_event.id
        ) INTO v_date_already_seen;

        v_last_date := CASE
            WHEN v_state_row.last_activity_date IS NULL THEN v_date_text
            WHEN v_state_row.last_activity_date < v_date_text THEN v_date_text
            ELSE v_state_row.last_activity_date
        END;
        v_cognitive := jsonb_build_object(
            'memory', LEAST(100, COALESCE((v_state_row.cognitive_scores->>'memory')::INTEGER, 0) + CASE WHEN v_cards > 0 THEN 2 ELSE 0 END),
            'speed', LEAST(100, COALESCE((v_state_row.cognitive_scores->>'speed')::INTEGER, 0) + CASE WHEN v_games > 0 THEN 3 ELSE 0 END),
            'focus', LEAST(100, COALESCE((v_state_row.cognitive_scores->>'focus')::INTEGER, 0) + 1),
            'comprehension', LEAST(100, COALESCE((v_state_row.cognitive_scores->>'comprehension')::INTEGER, 0) + CASE WHEN v_quizzes > 0 THEN 2 ELSE 0 END)
        );

        UPDATE public.gamification_states
        SET xp = v_state_row.xp + v_xp,
            level = FLOOR((v_state_row.xp + v_xp) / 200.0)::INTEGER + 1,
            streak_days = v_state_row.streak_days + CASE WHEN v_date_already_seen THEN 0 ELSE 1 END,
            cards_mastered = v_state_row.cards_mastered + v_cards,
            quizzes_completed = v_state_row.quizzes_completed + v_quizzes,
            games_played = v_state_row.games_played + v_games,
            cognitive_scores = v_cognitive,
            last_activity_date = v_last_date,
            updated_at = NOW()
        WHERE profile_id = p_profile_id;

        SELECT jsonb_build_object(
            'profileId', profile_id,
            'xp', xp,
            'level', level,
            'streakDays', streak_days,
            'cardsMastered', cards_mastered,
            'quizzesCompleted', quizzes_completed,
            'gamesPlayed', games_played,
            'cognitiveScores', cognitive_scores,
            'lastActivityDate', last_activity_date,
            'updatedAt', updated_at
        ) INTO v_state
        FROM public.gamification_states
        WHERE profile_id = p_profile_id;
    ELSE
        SELECT jsonb_build_object(
            'profileId', profile_id,
            'xp', xp,
            'level', level,
            'streakDays', streak_days,
            'cardsMastered', cards_mastered,
            'quizzesCompleted', quizzes_completed,
            'gamesPlayed', games_played,
            'cognitiveScores', cognitive_scores,
            'lastActivityDate', last_activity_date,
            'updatedAt', updated_at
        ) INTO v_state
        FROM public.gamification_states
        WHERE profile_id = p_profile_id;
    END IF;

    RETURN jsonb_build_object(
        'created', v_created,
        'event', jsonb_build_object(
            'id', v_event.id,
            'idempotencyKey', v_event.idempotency_key,
            'outcomeKey', v_event.outcome_key,
            'courseId', v_event.course_id,
            'unitId', v_event.unit_id,
            'lessonId', v_event.lesson_id,
            'activityKind', v_event.activity_kind,
            'xpEarned', v_event.xp_earned,
            'cardsMasteredDelta', v_event.cards_mastered_delta,
            'quizzesDelta', v_event.quizzes_delta,
            'gamesDelta', v_event.games_delta,
            'occurredAt', v_event.occurred_at,
            'status', v_event.status
        ),
        'state', v_state
    );
END;
$$;

REVOKE ALL ON FUNCTION private.apply_gamification_event_incremental(JSONB, VARCHAR) FROM PUBLIC;

-- Guardado atómico de una actividad de lección.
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
    v_idempotency_key VARCHAR := p_outcome->>'idempotencyKey';
    v_course_id VARCHAR := p_outcome->>'courseId';
    v_lesson_id VARCHAR := p_outcome->>'lessonId';
    v_package_id VARCHAR := p_outcome->>'packageId';
    v_session_id VARCHAR := p_outcome->>'sessionId';
    v_activity_id VARCHAR := p_outcome->>'activityId';
    v_kind VARCHAR := p_outcome->>'kind';
    v_lesson_ki_ids JSONB := COALESCE(p_outcome->'lessonKnowledgeItemIds', '[]'::jsonb);
    v_score DOUBLE PRECISION := (p_outcome->>'score')::DOUBLE PRECISION;
    v_occurred_at TIMESTAMP WITH TIME ZONE := (p_outcome->>'occurredAt')::TIMESTAMP WITH TIME ZONE;
    v_status VARCHAR := COALESCE(p_outcome->>'status', 'completed');
    v_existing public.study_activity_outcomes%ROWTYPE;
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
       OR NULLIF(v_lesson_id, '') IS NULL
       OR NULLIF(v_package_id, '') IS NULL
       OR NULLIF(v_session_id, '') IS NULL
       OR NULLIF(v_activity_id, '') IS NULL
       OR v_score IS NULL
       OR v_occurred_at IS NULL THEN
        RAISE EXCEPTION 'Campos obligatorios de outcome ausentes';
    END IF;
    IF v_status NOT IN ('completed', 'abandoned') THEN
        RAISE EXCEPTION 'Estado de outcome inválido';
    END IF;
    IF p_gamification IS NULL OR jsonb_typeof(p_gamification) <> 'object' THEN
        RAISE EXCEPTION 'La gamificación debe formar parte de la operación atómica';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.courses WHERE id = v_course_id) THEN
        RAISE EXCEPTION 'Curso % no encontrado', v_course_id;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.lessons WHERE id = v_lesson_id AND course_id = v_course_id) THEN
        RAISE EXCEPTION 'Lección % no pertenece al curso %', v_lesson_id, v_course_id;
    END IF;

    PERFORM pg_advisory_xact_lock(hashtext('lumo-outcome:' || p_profile_id || ':' || v_course_id));

    SELECT * INTO v_existing
    FROM public.study_activity_outcomes
    WHERE course_id = v_course_id
      AND idempotency_key = v_idempotency_key;

    IF FOUND THEN
        v_is_duplicate := true;
        IF v_existing.lesson_id IS DISTINCT FROM v_lesson_id
           OR v_existing.package_id IS DISTINCT FROM v_package_id
           OR v_existing.session_id IS DISTINCT FROM v_session_id
           OR v_existing.activity_id IS DISTINCT FROM v_activity_id
           OR v_existing.kind IS DISTINCT FROM v_kind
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

    -- En un reintento, solo se repara si falta el resultado SRS de alguno de
    -- los conceptos afectados. La reparación vuelve a calcular esos conceptos
    -- desde su historial, nunca todo el curso.
    FOR v_concept_id IN
        SELECT resolved.course_knowledge_item_id
        FROM private.resolve_srs_concepts(v_course_id, v_lesson_ki_ids, false) resolved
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
        PERFORM private.rebuild_srs_concepts(p_profile_id, v_course_id, v_lesson_ki_ids, false);
        v_repaired := true;
    ELSIF NOT v_is_duplicate THEN
        PERFORM private.apply_srs_outcome_incremental(
            p_profile_id, v_course_id, v_lesson_ki_ids, false,
            v_score, v_status, v_idempotency_key, v_occurred_at
        );
    END IF;

    v_gam_result := private.apply_gamification_event_incremental(p_gamification, p_profile_id);
    IF v_gam_result->>'created' = 'true' AND v_is_duplicate THEN
        v_repaired := true;
    END IF;

    v_saved_outcome := jsonb_build_object(
        'courseId', v_course_id,
        'idempotencyKey', v_idempotency_key,
        'lessonId', v_lesson_id,
        'packageId', v_package_id,
        'sessionId', v_session_id,
        'activityId', v_activity_id,
        'kind', v_kind,
        'lessonKnowledgeItemIds', v_lesson_ki_ids,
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

-- Guardado atómico de una actividad de repaso de unidad.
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
        FROM private.resolve_srs_concepts(v_course_id, v_course_ki_ids, true) resolved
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
        PERFORM private.rebuild_srs_concepts(p_profile_id, v_course_id, v_course_ki_ids, true);
        v_repaired := true;
    ELSIF NOT v_is_duplicate THEN
        PERFORM private.apply_srs_outcome_incremental(
            p_profile_id, v_course_id, v_course_ki_ids, true,
            v_score, v_status, v_idempotency_key, v_occurred_at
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

-- Reconstrucción segura de reparación. El DELETE y las inserciones están en la
-- misma transacción; cualquier error revierte también el DELETE.
CREATE OR REPLACE FUNCTION public.replace_course_srs_projection_atomic_rpc(
    p_course_id VARCHAR,
    p_profile_id VARCHAR,
    p_states JSONB
)
RETURNS JSONB
LANGUAGE PLPGSQL
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_item JSONB;
    v_count INTEGER := 0;
    v_concept_id VARCHAR;
BEGIN
    IF NULLIF(p_course_id, '') IS NULL OR NULLIF(p_profile_id, '') IS NULL THEN
        RAISE EXCEPTION 'course_id y profile_id son obligatorios';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.courses WHERE id = p_course_id) THEN
        RAISE EXCEPTION 'Curso % no encontrado', p_course_id;
    END IF;

    -- Validar antes de borrar cualquier estado.
    IF p_states IS NOT NULL AND jsonb_typeof(p_states) <> 'array' THEN
        RAISE EXCEPTION 'p_states debe ser un arreglo';
    END IF;
    FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_states, '[]'::jsonb))
    LOOP
        v_concept_id := NULLIF(v_item->>'courseKnowledgeItemId', '');
        IF v_concept_id IS NULL THEN
            RAISE EXCEPTION 'Cada estado SRS debe indicar courseKnowledgeItemId';
        END IF;
        IF NOT EXISTS (
            SELECT 1 FROM public.course_knowledge_items
            WHERE course_id = p_course_id AND id = v_concept_id
        ) THEN
            RAISE EXCEPTION 'El concepto % no pertenece al curso %', v_concept_id, p_course_id;
        END IF;
    END LOOP;

    PERFORM pg_advisory_xact_lock(hashtext('lumo-outcome:' || p_profile_id || ':' || p_course_id));

    DELETE FROM public.srs_card_states
    WHERE course_id = p_course_id AND profile_id = p_profile_id;

    FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_states, '[]'::jsonb))
    LOOP
        INSERT INTO public.srs_card_states (
            profile_id, course_id, course_knowledge_item_id, level,
            interval_days, good_count, bad_count, last_score,
            last_outcome_key, last_reviewed_at, next_review_at,
            algorithm_version, created_at, updated_at
        ) VALUES (
            p_profile_id,
            p_course_id,
            v_item->>'courseKnowledgeItemId',
            (v_item->>'level')::INTEGER,
            (v_item->>'intervalDays')::INTEGER,
            (v_item->>'goodCount')::INTEGER,
            (v_item->>'badCount')::INTEGER,
            (v_item->>'lastScore')::DOUBLE PRECISION,
            v_item->>'lastOutcomeKey',
            (v_item->>'lastReviewedAt')::TIMESTAMP WITH TIME ZONE,
            (v_item->>'nextReviewAt')::TIMESTAMP WITH TIME ZONE,
            COALESCE(v_item->>'algorithmVersion', '1.0.0-srs'),
            COALESCE((v_item->>'createdAt')::TIMESTAMP WITH TIME ZONE, NOW()),
            COALESCE((v_item->>'updatedAt')::TIMESTAMP WITH TIME ZONE, NOW())
        );
        v_count := v_count + 1;
    END LOOP;

    RETURN jsonb_build_object(
        'success', true,
        'courseId', p_course_id,
        'profileId', p_profile_id,
        'statesCount', v_count
    );
END;
$$;

-- Compatibilidad con el endpoint antiguo de gamificación. Ya no recalcula
-- todo el historial en cada evento.
CREATE OR REPLACE FUNCTION public.record_gamification_event_rpc(
    p_profile_id VARCHAR,
    p_event_id VARCHAR,
    p_idempotency_key VARCHAR,
    p_outcome_key VARCHAR,
    p_course_id VARCHAR,
    p_unit_id VARCHAR,
    p_lesson_id VARCHAR,
    p_activity_kind VARCHAR,
    p_xp_earned INTEGER,
    p_cards_mastered_delta INTEGER,
    p_quizzes_delta INTEGER,
    p_games_delta INTEGER,
    p_occurred_at TIMESTAMP WITH TIME ZONE,
    p_status VARCHAR
)
RETURNS JSONB
LANGUAGE PLPGSQL
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    RETURN private.apply_gamification_event_incremental(
        jsonb_build_object(
            'id', p_event_id,
            'idempotencyKey', p_idempotency_key,
            'outcomeKey', p_outcome_key,
            'courseId', p_course_id,
            'unitId', p_unit_id,
            'lessonId', p_lesson_id,
            'activityKind', p_activity_kind,
            'xpEarned', COALESCE(p_xp_earned, 0),
            'cardsMasteredDelta', COALESCE(p_cards_mastered_delta, 0),
            'quizzesDelta', COALESCE(p_quizzes_delta, 0),
            'gamesDelta', COALESCE(p_games_delta, 0),
            'occurredAt', COALESCE(p_occurred_at, NOW()),
            'status', COALESCE(p_status, 'completed')
        ),
        p_profile_id
    );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_study_activity_outcome_atomic_rpc(JSONB, JSONB, JSONB, VARCHAR) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.submit_review_activity_outcome_atomic_rpc(JSONB, JSONB, JSONB, VARCHAR) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.replace_course_srs_projection_atomic_rpc(VARCHAR, VARCHAR, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_study_activity_outcome_atomic_rpc(JSONB, JSONB, JSONB, VARCHAR) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.submit_review_activity_outcome_atomic_rpc(JSONB, JSONB, JSONB, VARCHAR) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.replace_course_srs_projection_atomic_rpc(VARCHAR, VARCHAR, JSONB) TO anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.record_gamification_event_rpc(
    VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR,
    INTEGER, INTEGER, INTEGER, INTEGER, TIMESTAMP WITH TIME ZONE, VARCHAR
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_gamification_event_rpc(
    VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR,
    INTEGER, INTEGER, INTEGER, INTEGER, TIMESTAMP WITH TIME ZONE, VARCHAR
) TO service_role;
