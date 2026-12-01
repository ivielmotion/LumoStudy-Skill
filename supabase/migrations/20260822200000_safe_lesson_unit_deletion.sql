-- Borrado seguro y completo de lecciones, unidades y cursos.
-- Elimina primero los historiales que bloquean las claves de la base de datos
-- y después elimina el contenido estructural. Todo ocurre en una transacción.

CREATE SCHEMA IF NOT EXISTS private;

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

    -- Solo se eliminan los conceptos del curso que ya no tienen evidencia
    -- en ninguna otra lección. Los conceptos compartidos permanecen.
    SELECT COALESCE(array_agg(item.id), ARRAY[]::VARCHAR[])
    INTO v_course_knowledge_ids
    FROM public.course_knowledge_items item
    WHERE item.course_id = p_course_id
      AND NOT EXISTS (
          SELECT 1
          FROM public.course_knowledge_evidence evidence
          WHERE evidence.course_id = item.course_id
            AND evidence.course_knowledge_item_id = item.id
            AND evidence.lesson_id <> p_lesson_id
      );

    -- La lección ya no existe, por lo que su paquete y sus sesiones dejan
    -- de ser válidos. Se eliminan en el orden exigido por sus referencias.
    DELETE FROM public.study_activity_outcomes
    WHERE course_id = p_course_id AND lesson_id = p_lesson_id;

    DELETE FROM public.study_sessions
    WHERE course_id = p_course_id AND lesson_id = p_lesson_id;

    DELETE FROM public.study_package_delivery_states
    WHERE course_id = p_course_id AND lesson_id = p_lesson_id;

    DELETE FROM public.study_packages
    WHERE course_id = p_course_id AND lesson_id = p_lesson_id;

    -- Un repaso de unidad o de curso que incluya esta lección también queda
    -- desactualizado. Solo se eliminan los paquetes afectados.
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

    -- Se quitan los eventos ligados a la lección y al repaso de su unidad.
    -- La gamificación general del curso no se toca.
    DELETE FROM public.gamification_events
    WHERE course_id = p_course_id
      AND (
          lesson_id = p_lesson_id
          OR (unit_id = v_unit_id AND lesson_id IS NULL)
      );

    -- La relación puede impedir el borrado del concepto local de la lección.
    DELETE FROM public.knowledge_relations
    WHERE course_id = p_course_id
      AND origin_lesson_id = p_lesson_id;

    -- El estado SRS solo se elimina para conceptos exclusivos de esta
    -- lección; el estado de un concepto compartido se conserva.
    DELETE FROM public.srs_card_states
    WHERE course_id = p_course_id
      AND course_knowledge_item_id = ANY(v_course_knowledge_ids);

    DELETE FROM public.course_knowledge_items
    WHERE course_id = p_course_id
      AND id = ANY(v_course_knowledge_ids);

    -- La cascada elimina material, fragmentos, conceptos locales y evidencias.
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

CREATE OR REPLACE FUNCTION private.delete_unit_rpc(
    p_course_id VARCHAR,
    p_unit_id VARCHAR
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_lesson_id VARCHAR;
BEGIN
    IF p_course_id IS NULL OR TRIM(p_course_id) = '' THEN
        RAISE EXCEPTION 'p_course_id es obligatorio';
    END IF;
    IF p_unit_id IS NULL OR TRIM(p_unit_id) = '' THEN
        RAISE EXCEPTION 'p_unit_id es obligatorio';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended(p_course_id, 0));

    PERFORM 1
    FROM public.courses
    WHERE id = p_course_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Curso % no encontrado', p_course_id;
    END IF;

    PERFORM 1
    FROM public.units
    WHERE course_id = p_course_id AND id = p_unit_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Unidad % no pertenece al curso %', p_unit_id, p_course_id;
    END IF;

    -- Si la unidad no tiene lecciones, igualmente se limpian sus repasos.
    DELETE FROM public.review_activity_outcomes
    WHERE course_id = p_course_id AND unit_id = p_unit_id;
    DELETE FROM public.review_sessions
    WHERE course_id = p_course_id AND unit_id = p_unit_id;
    DELETE FROM public.review_package_delivery_states
    WHERE course_id = p_course_id AND unit_id = p_unit_id;
    DELETE FROM public.review_packages
    WHERE course_id = p_course_id AND scope = 'unit' AND unit_id = p_unit_id;

    DELETE FROM public.gamification_events
    WHERE course_id = p_course_id AND unit_id = p_unit_id;

    -- Cada lección limpia su propio historial, paquetes, estados SRS y datos.
    FOR v_lesson_id IN
        SELECT lesson.id
        FROM public.lessons lesson
        WHERE lesson.course_id = p_course_id
          AND lesson.unit_id = p_unit_id
    LOOP
        PERFORM private.delete_lesson_rpc(p_course_id, v_lesson_id);
    END LOOP;

    -- Seguridad adicional para cualquier registro antiguo que no estuviera
    -- ligado a una lección concreta.
    DELETE FROM public.review_activity_outcomes
    WHERE course_id = p_course_id AND unit_id = p_unit_id;
    DELETE FROM public.review_sessions
    WHERE course_id = p_course_id AND unit_id = p_unit_id;
    DELETE FROM public.review_package_delivery_states
    WHERE course_id = p_course_id AND unit_id = p_unit_id;
    DELETE FROM public.review_packages
    WHERE course_id = p_course_id AND scope = 'unit' AND unit_id = p_unit_id;

    DELETE FROM public.units
    WHERE course_id = p_course_id AND id = p_unit_id;
END;
$$;

REVOKE ALL ON FUNCTION private.delete_unit_rpc(VARCHAR, VARCHAR) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.delete_unit_rpc(VARCHAR, VARCHAR) TO service_role;

CREATE OR REPLACE FUNCTION public.delete_unit_rpc(
    p_course_id VARCHAR,
    p_unit_id VARCHAR
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    PERFORM private.delete_unit_rpc(p_course_id, p_unit_id);
END;
$$;

REVOKE ALL ON FUNCTION public.delete_unit_rpc(VARCHAR, VARCHAR) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_unit_rpc(VARCHAR, VARCHAR) TO service_role;

-- Se conserva el borrado de curso, pero ahora también limpia los dominios de
-- repaso y gamificación que antes podían bloquearlo.
CREATE OR REPLACE FUNCTION private.delete_course_rpc(
    p_course_id VARCHAR
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_unit_id VARCHAR;
BEGIN
    IF p_course_id IS NULL OR TRIM(p_course_id) = '' THEN
        RAISE EXCEPTION 'p_course_id es obligatorio';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended(p_course_id, 0));

    PERFORM 1
    FROM public.courses
    WHERE id = p_course_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Curso % no encontrado', p_course_id;
    END IF;

    FOR v_unit_id IN
        SELECT unit.id
        FROM public.units unit
        WHERE unit.course_id = p_course_id
    LOOP
        PERFORM private.delete_unit_rpc(p_course_id, v_unit_id);
    END LOOP;

    DELETE FROM public.study_activity_outcomes WHERE course_id = p_course_id;
    DELETE FROM public.study_sessions WHERE course_id = p_course_id;
    DELETE FROM public.study_package_delivery_states WHERE course_id = p_course_id;
    DELETE FROM public.study_packages WHERE course_id = p_course_id;

    DELETE FROM public.review_activity_outcomes WHERE course_id = p_course_id;
    DELETE FROM public.review_sessions WHERE course_id = p_course_id;
    DELETE FROM public.review_package_delivery_states WHERE course_id = p_course_id;
    DELETE FROM public.review_packages WHERE course_id = p_course_id;

    DELETE FROM public.gamification_events WHERE course_id = p_course_id;
    DELETE FROM public.knowledge_relations WHERE course_id = p_course_id;

    DELETE FROM public.courses WHERE id = p_course_id;
END;
$$;

REVOKE ALL ON FUNCTION private.delete_course_rpc(VARCHAR) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.delete_course_rpc(VARCHAR) TO service_role;

CREATE OR REPLACE FUNCTION public.delete_course_rpc(
    p_course_id VARCHAR
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    PERFORM private.delete_course_rpc(p_course_id);
END;
$$;

REVOKE ALL ON FUNCTION public.delete_course_rpc(VARCHAR) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_course_rpc(VARCHAR) TO service_role;
