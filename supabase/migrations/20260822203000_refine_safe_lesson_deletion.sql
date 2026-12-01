-- Ajuste del borrado seguro: solo elimina conceptos del curso que realmente
-- tienen evidencia en la lección que se está borrando.

CREATE OR REPLACE FUNCTION private.delete_lesson_rpc(
    p_course_id VARCHAR,
    p_lesson_id VARCHAR
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_unit_id VARCHAR;
    v_course_knowledge_ids VARCHAR[];
    v_review_package_ids VARCHAR[];
BEGIN
    IF p_course_id IS NULL OR TRIM(p_course_id) = '' THEN
        RAISE EXCEPTION 'p_course_id es obligatorio';
    END IF;
    IF p_lesson_id IS NULL OR TRIM(p_lesson_id) = '' THEN
        RAISE EXCEPTION 'p_lesson_id es obligatorio';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended(p_course_id, 0));

    PERFORM 1
    FROM public.courses
    WHERE id = p_course_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Curso % no encontrado', p_course_id;
    END IF;

    SELECT lesson.unit_id
    INTO v_unit_id
    FROM public.lessons lesson
    WHERE lesson.course_id = p_course_id
      AND lesson.id = p_lesson_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Lección % no pertenece al curso %', p_lesson_id, p_course_id;
    END IF;

    SELECT COALESCE(array_agg(item.id), ARRAY[]::VARCHAR[])
    INTO v_course_knowledge_ids
    FROM public.course_knowledge_items item
    WHERE item.course_id = p_course_id
      AND EXISTS (
          SELECT 1
          FROM public.course_knowledge_evidence deleted_evidence
          WHERE deleted_evidence.course_id = item.course_id
            AND deleted_evidence.course_knowledge_item_id = item.id
            AND deleted_evidence.lesson_id = p_lesson_id
      )
      AND NOT EXISTS (
          SELECT 1
          FROM public.course_knowledge_evidence evidence
          WHERE evidence.course_id = item.course_id
            AND evidence.course_knowledge_item_id = item.id
            AND evidence.lesson_id <> p_lesson_id
      );

    DELETE FROM public.study_activity_outcomes
    WHERE course_id = p_course_id AND lesson_id = p_lesson_id;
    DELETE FROM public.study_sessions
    WHERE course_id = p_course_id AND lesson_id = p_lesson_id;
    DELETE FROM public.study_package_delivery_states
    WHERE course_id = p_course_id AND lesson_id = p_lesson_id;
    DELETE FROM public.study_packages
    WHERE course_id = p_course_id AND lesson_id = p_lesson_id;

    SELECT COALESCE(array_agg(package.id), ARRAY[]::VARCHAR[])
    INTO v_review_package_ids
    FROM public.review_packages package
    WHERE package.course_id = p_course_id
      AND (
          (package.scope = 'unit' AND package.unit_id = v_unit_id)
          OR (
              package.scope = 'course'
              AND package.included_lesson_ids ? p_lesson_id
          )
      );

    DELETE FROM public.review_activity_outcomes
    WHERE course_id = p_course_id
      AND package_id = ANY(v_review_package_ids);
    DELETE FROM public.review_sessions
    WHERE course_id = p_course_id
      AND package_id = ANY(v_review_package_ids);
    DELETE FROM public.review_package_delivery_states
    WHERE course_id = p_course_id
      AND package_id = ANY(v_review_package_ids);
    DELETE FROM public.review_packages
    WHERE course_id = p_course_id
      AND id = ANY(v_review_package_ids);

    DELETE FROM public.gamification_events
    WHERE course_id = p_course_id
      AND (
          lesson_id = p_lesson_id
          OR (unit_id = v_unit_id AND lesson_id IS NULL)
      );

    DELETE FROM public.knowledge_relations
    WHERE course_id = p_course_id
      AND origin_lesson_id = p_lesson_id;

    DELETE FROM public.srs_card_states
    WHERE course_id = p_course_id
      AND course_knowledge_item_id = ANY(v_course_knowledge_ids);

    DELETE FROM public.course_knowledge_items
    WHERE course_id = p_course_id
      AND id = ANY(v_course_knowledge_ids);

    DELETE FROM public.lessons
    WHERE course_id = p_course_id AND id = p_lesson_id;
END;
$$;

REVOKE ALL ON FUNCTION private.delete_lesson_rpc(VARCHAR, VARCHAR) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.delete_lesson_rpc(VARCHAR, VARCHAR) TO service_role;

CREATE OR REPLACE FUNCTION public.delete_lesson_rpc(
    p_course_id VARCHAR,
    p_lesson_id VARCHAR
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    PERFORM private.delete_lesson_rpc(p_course_id, p_lesson_id);
END;
$$;

REVOKE ALL ON FUNCTION public.delete_lesson_rpc(VARCHAR, VARCHAR) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_lesson_rpc(VARCHAR, VARCHAR) TO service_role;
