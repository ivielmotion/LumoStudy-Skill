-- Guarda respuesta, evaluación y avance del intento SMA en una sola transacción.
-- Si cualquier paso falla, PostgreSQL revierte todo y no deja intentos a medias.

CREATE OR REPLACE FUNCTION save_sma_answer_evaluation_atomic(
    p_attempt_id VARCHAR,
    p_interaction_id VARCHAR,
    p_answer_id VARCHAR,
    p_submission_key VARCHAR,
    p_response_text TEXT,
    p_evaluation_id VARCHAR,
    p_verdict VARCHAR,
    p_score DOUBLE PRECISION,
    p_strengths TEXT,
    p_gaps TEXT,
    p_feedback TEXT,
    p_evaluated_coverage_item_ids JSONB,
    p_evaluator_version VARCHAR,
    p_model TEXT,
    p_source_fragment_ids JSONB,
    p_evaluated_at TIMESTAMP WITH TIME ZONE
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_attempt sma_exam_attempts%ROWTYPE;
    v_answer sma_exam_answers%ROWTYPE;
    v_expected_interaction_id TEXT;
    v_next_index INTEGER;
    v_completed BOOLEAN;
    v_final_score DOUBLE PRECISION;
    v_coverage JSONB;
BEGIN
    SELECT * INTO v_attempt
    FROM sma_exam_attempts
    WHERE id = p_attempt_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Intento SMA no encontrado.';
    END IF;

    SELECT * INTO v_answer
    FROM sma_exam_answers
    WHERE attempt_id = p_attempt_id
      AND interaction_id = p_interaction_id;

    -- Una repetición exacta después de guardar se considera exitosa y no
    -- vuelve a avanzar ni duplica la evaluación.
    IF FOUND AND EXISTS (
        SELECT 1 FROM sma_exam_evaluations WHERE answer_id = v_answer.id
    ) THEN
        RETURN;
    END IF;

    IF v_attempt.status <> 'in_progress' THEN
        RAISE EXCEPTION 'El intento SMA ya no está en progreso.';
    END IF;

    v_expected_interaction_id := v_attempt.interaction_ids ->> v_attempt.current_interaction_index;
    IF v_expected_interaction_id IS DISTINCT FROM p_interaction_id THEN
        RAISE EXCEPTION 'La interacción no es la pregunta actual del intento SMA.';
    END IF;

    IF v_answer.id IS NULL THEN
        INSERT INTO sma_exam_answers (
            id, attempt_id, interaction_id, submission_key, response_text, status
        ) VALUES (
            p_answer_id, p_attempt_id, p_interaction_id, p_submission_key, p_response_text, 'evaluating'
        )
        RETURNING * INTO v_answer;
    ELSIF v_answer.submission_key <> p_submission_key OR v_answer.response_text <> p_response_text THEN
        RAISE EXCEPTION 'La respuesta existente no coincide con la repetición recibida.';
    END IF;

    INSERT INTO sma_exam_evaluations (
        id,
        answer_id,
        verdict,
        score,
        strengths,
        gaps,
        feedback,
        evaluated_coverage_item_ids,
        evaluator_version,
        model,
        source_fragment_ids,
        evaluated_at
    ) VALUES (
        p_evaluation_id,
        v_answer.id,
        p_verdict,
        p_score,
        p_strengths,
        p_gaps,
        p_feedback,
        COALESCE(p_evaluated_coverage_item_ids, '[]'::jsonb),
        p_evaluator_version,
        p_model,
        COALESCE(p_source_fragment_ids, '[]'::jsonb),
        p_evaluated_at
    );

    UPDATE sma_exam_answers
    SET status = 'evaluated'
    WHERE id = v_answer.id;

    SELECT COALESCE(jsonb_agg(value ORDER BY value), '[]'::jsonb)
    INTO v_coverage
    FROM (
        SELECT DISTINCT value
        FROM jsonb_array_elements_text(
            COALESCE(v_attempt.evaluated_coverage_item_ids, '[]'::jsonb)
            || COALESCE(p_evaluated_coverage_item_ids, '[]'::jsonb)
        )
    ) AS coverage_values;

    v_next_index := LEAST(
        jsonb_array_length(v_attempt.interaction_ids),
        v_attempt.current_interaction_index + 1
    );
    v_completed := v_next_index >= jsonb_array_length(v_attempt.interaction_ids);

    IF v_completed THEN
        SELECT AVG(evaluation.score)
        INTO v_final_score
        FROM sma_exam_answers AS answer
        JOIN sma_exam_evaluations AS evaluation ON evaluation.answer_id = answer.id
        WHERE answer.attempt_id = p_attempt_id;
    END IF;

    UPDATE sma_exam_attempts
    SET current_interaction_index = v_next_index,
        evaluated_coverage_item_ids = v_coverage,
        status = CASE WHEN v_completed THEN 'completed' ELSE 'in_progress' END,
        completed_at = CASE WHEN v_completed THEN NOW() ELSE NULL END,
        final_score = CASE WHEN v_completed THEN v_final_score ELSE NULL END,
        final_verdict = CASE
            WHEN NOT v_completed THEN NULL
            WHEN v_final_score >= 0.7 THEN 'passed'
            ELSE 'needs_reinforcement'
        END
    WHERE id = p_attempt_id;
END;
$$;

REVOKE ALL ON FUNCTION save_sma_answer_evaluation_atomic(
    VARCHAR, VARCHAR, VARCHAR, VARCHAR, TEXT, VARCHAR, VARCHAR,
    DOUBLE PRECISION, TEXT, TEXT, TEXT, JSONB, VARCHAR, TEXT, JSONB,
    TIMESTAMP WITH TIME ZONE
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION save_sma_answer_evaluation_atomic(
    VARCHAR, VARCHAR, VARCHAR, VARCHAR, TEXT, VARCHAR, VARCHAR,
    DOUBLE PRECISION, TEXT, TEXT, TEXT, JSONB, VARCHAR, TEXT, JSONB,
    TIMESTAMP WITH TIME ZONE
) TO service_role;
