-- 20260815180000_create_lumostudy_delete_course_rpc.sql
-- RPC transaccional de borrado atómico de cursos con historial de estudio para LumoStudy.

CREATE SCHEMA IF NOT EXISTS private;

CREATE OR REPLACE FUNCTION private.delete_course_rpc(
    p_course_id VARCHAR
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    -- Validaciones defensivas de entrada
    IF p_course_id IS NULL OR TRIM(p_course_id) = '' THEN
        RAISE EXCEPTION 'p_course_id es obligatorio';
    END IF;

    -- Lock transaccional exclusivo por course_id para serializar ejecuciones concurrentes
    PERFORM pg_advisory_xact_lock(hashtextextended(p_course_id, 0));

    -- Verificar existencia explícita y bloquear la fila del curso durante la transacción
    IF NOT EXISTS (
        SELECT 1 
        FROM public.courses 
        WHERE id = p_course_id 
        FOR UPDATE
    ) THEN
        RAISE EXCEPTION 'Curso % no encontrado', p_course_id;
    END IF;

    -- Orden estricto de eliminación de entidades dependientes con ON DELETE RESTRICT
    -- 1. Outcomes de actividad de práctica asociados al curso
    DELETE FROM public.study_activity_outcomes WHERE course_id = p_course_id;

    -- 2. Sesiones de estudio asociadas al curso
    DELETE FROM public.study_sessions WHERE course_id = p_course_id;

    -- 3. Estados de entrega de paquetes asociados al curso
    DELETE FROM public.study_package_delivery_states WHERE course_id = p_course_id;

    -- 4. Relaciones pedagógicas de conocimiento asociadas al curso (evita bloquear borrado de conceptos)
    DELETE FROM public.knowledge_relations WHERE course_id = p_course_id;

    -- 5. Eliminación de la fila principal del curso
    -- La eliminación en public.courses desencadena la cascada nativa (ON DELETE CASCADE) para:
    -- course_members, units, lessons, source_materials, source_fragments, lesson_knowledge_items,
    -- course_knowledge_items, course_knowledge_evidence y study_packages.
    DELETE FROM public.courses WHERE id = p_course_id;

END;
$$;

REVOKE ALL ON FUNCTION private.delete_course_rpc(VARCHAR) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.delete_course_rpc(VARCHAR) TO service_role;

-- Wrapper público cualificado para la cliente service_role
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
