-- Corrección de persistencia real de gamificación y reinicio atómico por unidad.
-- Esta migración es aditiva: no modifica ni elimina contenido académico.

CREATE OR REPLACE FUNCTION private.rebuild_gamification_state(p_profile_id VARCHAR)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_xp INTEGER;
    v_cards INTEGER;
    v_quizzes INTEGER;
    v_games INTEGER;
    v_event_count INTEGER;
    v_streak INTEGER;
    v_last_date VARCHAR(32);
    v_state JSONB;
BEGIN
    SELECT
        COALESCE(SUM(xp_earned), 0)::INTEGER,
        COALESCE(SUM(cards_mastered_delta), 0)::INTEGER,
        COALESCE(SUM(quizzes_delta), 0)::INTEGER,
        COALESCE(SUM(games_delta), 0)::INTEGER,
        COUNT(*)::INTEGER,
        COUNT(DISTINCT occurred_at::DATE)::INTEGER,
        MAX(occurred_at::DATE)::VARCHAR
    INTO v_xp, v_cards, v_quizzes, v_games, v_event_count, v_streak, v_last_date
    FROM public.gamification_events
    WHERE profile_id = p_profile_id;

    v_state := jsonb_build_object(
        'profileId', p_profile_id,
        'xp', v_xp,
        'level', FLOOR(v_xp / 200.0)::INTEGER + 1,
        'streakDays', v_streak,
        'cardsMastered', v_cards,
        'quizzesCompleted', v_quizzes,
        'gamesPlayed', v_games,
        'cognitiveScores', jsonb_build_object(
            'memory', LEAST(100, ROUND(v_cards * 2.0)::INTEGER),
            'speed', LEAST(100, ROUND(v_games * 3.0)::INTEGER),
            'focus', LEAST(100, v_event_count),
            'comprehension', LEAST(100, ROUND(v_quizzes * 2.0)::INTEGER)
        ),
        'lastActivityDate', v_last_date,
        'updatedAt', NOW()
    );

    INSERT INTO public.gamification_states (
        profile_id,
        xp,
        level,
        streak_days,
        cards_mastered,
        quizzes_completed,
        games_played,
        cognitive_scores,
        last_activity_date,
        updated_at
    )
    VALUES (
        p_profile_id,
        (v_state->>'xp')::INTEGER,
        (v_state->>'level')::INTEGER,
        (v_state->>'streakDays')::INTEGER,
        (v_state->>'cardsMastered')::INTEGER,
        (v_state->>'quizzesCompleted')::INTEGER,
        (v_state->>'gamesPlayed')::INTEGER,
        v_state->'cognitiveScores',
        v_state->>'lastActivityDate',
        (v_state->>'updatedAt')::TIMESTAMP WITH TIME ZONE
    )
    ON CONFLICT (profile_id) DO UPDATE SET
        xp = EXCLUDED.xp,
        level = EXCLUDED.level,
        streak_days = EXCLUDED.streak_days,
        cards_mastered = EXCLUDED.cards_mastered,
        quizzes_completed = EXCLUDED.quizzes_completed,
        games_played = EXCLUDED.games_played,
        cognitive_scores = EXCLUDED.cognitive_scores,
        last_activity_date = EXCLUDED.last_activity_date,
        updated_at = EXCLUDED.updated_at;

    RETURN v_state;
END;
$$;

REVOKE ALL ON FUNCTION private.rebuild_gamification_state(VARCHAR) FROM PUBLIC;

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
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_event public.gamification_events%ROWTYPE;
    v_state JSONB;
BEGIN
    IF NULLIF(p_profile_id, '') IS NULL OR NULLIF(p_event_id, '') IS NULL OR NULLIF(p_idempotency_key, '') IS NULL THEN
        RAISE EXCEPTION 'Perfil, ID de evento y clave de idempotencia son obligatorios';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.courses WHERE id = p_course_id) THEN
        RAISE EXCEPTION 'Curso % no encontrado', p_course_id;
    END IF;
    IF p_unit_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.units WHERE id = p_unit_id AND course_id = p_course_id
    ) THEN
        RAISE EXCEPTION 'Unidad % no pertenece al curso %', p_unit_id, p_course_id;
    END IF;
    IF p_lesson_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.lessons WHERE id = p_lesson_id AND course_id = p_course_id
    ) THEN
        RAISE EXCEPTION 'Lección % no pertenece al curso %', p_lesson_id, p_course_id;
    END IF;
    IF p_status NOT IN ('completed', 'abandoned') THEN
        RAISE EXCEPTION 'Estado de gamificación inválido';
    END IF;

    INSERT INTO public.gamification_events (
        id,
        profile_id,
        idempotency_key,
        outcome_key,
        course_id,
        unit_id,
        lesson_id,
        activity_kind,
        xp_earned,
        cards_mastered_delta,
        quizzes_delta,
        games_delta,
        occurred_at,
        status
    )
    VALUES (
        p_event_id,
        p_profile_id,
        p_idempotency_key,
        p_outcome_key,
        p_course_id,
        p_unit_id,
        p_lesson_id,
        p_activity_kind,
        COALESCE(p_xp_earned, 0),
        COALESCE(p_cards_mastered_delta, 0),
        COALESCE(p_quizzes_delta, 0),
        COALESCE(p_games_delta, 0),
        COALESCE(p_occurred_at, NOW()),
        p_status
    )
    ON CONFLICT (profile_id, idempotency_key) DO NOTHING
    RETURNING * INTO v_event;

    IF NOT FOUND THEN
        SELECT * INTO v_event
        FROM public.gamification_events
        WHERE profile_id = p_profile_id
          AND idempotency_key = p_idempotency_key;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'No se pudo resolver el evento idempotente';
        END IF;

        IF v_event.outcome_key IS DISTINCT FROM p_outcome_key
           OR v_event.course_id IS DISTINCT FROM p_course_id
           OR v_event.unit_id IS DISTINCT FROM p_unit_id
           OR v_event.lesson_id IS DISTINCT FROM p_lesson_id
           OR v_event.activity_kind IS DISTINCT FROM p_activity_kind
           OR v_event.xp_earned IS DISTINCT FROM COALESCE(p_xp_earned, 0)
           OR v_event.cards_mastered_delta IS DISTINCT FROM COALESCE(p_cards_mastered_delta, 0)
           OR v_event.quizzes_delta IS DISTINCT FROM COALESCE(p_quizzes_delta, 0)
           OR v_event.games_delta IS DISTINCT FROM COALESCE(p_games_delta, 0)
           OR v_event.status IS DISTINCT FROM p_status THEN
            RAISE EXCEPTION 'Conflicto de idempotencia: el evento existente tiene otro contenido';
        END IF;
    END IF;

    v_state := private.rebuild_gamification_state(p_profile_id);

    RETURN jsonb_build_object(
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

REVOKE ALL ON FUNCTION public.record_gamification_event_rpc(
    VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR,
    INTEGER, INTEGER, INTEGER, INTEGER, TIMESTAMP WITH TIME ZONE, VARCHAR
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_gamification_event_rpc(
    VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR,
    INTEGER, INTEGER, INTEGER, INTEGER, TIMESTAMP WITH TIME ZONE, VARCHAR
) TO service_role;

CREATE OR REPLACE FUNCTION public.reset_unit_progress_rpc(
    p_course_id VARCHAR,
    p_unit_id VARCHAR,
    p_profile_id VARCHAR DEFAULT 'default-profile'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_lesson_outcomes INTEGER := 0;
    v_unit_outcomes INTEGER := 0;
    v_study_sessions INTEGER := 0;
    v_review_sessions INTEGER := 0;
    v_gamification_events INTEGER := 0;
    v_state JSONB;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.units WHERE id = p_unit_id AND course_id = p_course_id) THEN
        RAISE EXCEPTION 'Unidad % no pertenece al curso %', p_unit_id, p_course_id;
    END IF;

    DELETE FROM public.study_activity_outcomes o
    USING public.lessons l
    WHERE o.course_id = p_course_id
      AND o.lesson_id = l.id
      AND l.course_id = p_course_id
      AND l.unit_id = p_unit_id;
    GET DIAGNOSTICS v_lesson_outcomes = ROW_COUNT;

    DELETE FROM public.study_sessions s
    USING public.lessons l
    WHERE s.course_id = p_course_id
      AND s.lesson_id = l.id
      AND l.course_id = p_course_id
      AND l.unit_id = p_unit_id;
    GET DIAGNOSTICS v_study_sessions = ROW_COUNT;

    DELETE FROM public.study_package_delivery_states d
    USING public.lessons l
    WHERE d.course_id = p_course_id
      AND d.lesson_id = l.id
      AND l.course_id = p_course_id
      AND l.unit_id = p_unit_id;

    DELETE FROM public.review_activity_outcomes
    WHERE course_id = p_course_id AND unit_id = p_unit_id;
    GET DIAGNOSTICS v_unit_outcomes = ROW_COUNT;

    DELETE FROM public.review_sessions
    WHERE course_id = p_course_id AND unit_id = p_unit_id;
    GET DIAGNOSTICS v_review_sessions = ROW_COUNT;

    DELETE FROM public.review_package_delivery_states
    WHERE course_id = p_course_id AND unit_id = p_unit_id;

    DELETE FROM public.gamification_events ge
    WHERE ge.profile_id = p_profile_id
      AND ge.course_id = p_course_id
      AND (
          ge.unit_id = p_unit_id
          OR EXISTS (
              SELECT 1 FROM public.lessons l
              WHERE l.course_id = p_course_id
                AND l.unit_id = p_unit_id
                AND l.id = ge.lesson_id
          )
      );
    GET DIAGNOSTICS v_gamification_events = ROW_COUNT;

    v_state := private.rebuild_gamification_state(p_profile_id);

    RETURN jsonb_build_object(
        'clearedLessonOutcomesCount', v_lesson_outcomes,
        'clearedUnitOutcomesCount', v_unit_outcomes,
        'clearedSessionsCount', v_study_sessions + v_review_sessions,
        'clearedGamificationEventsCount', v_gamification_events,
        'updatedGamificationState', v_state
    );
END;
$$;

REVOKE ALL ON FUNCTION public.reset_unit_progress_rpc(VARCHAR, VARCHAR, VARCHAR) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reset_unit_progress_rpc(VARCHAR, VARCHAR, VARCHAR) TO service_role;
