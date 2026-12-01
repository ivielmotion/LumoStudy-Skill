-- Exposición controlada de las RPC de conocimiento para PostgREST/service_role.
-- La lógica y las validaciones permanecen en el esquema privado.

CREATE OR REPLACE FUNCTION public.commit_lesson_and_course_knowledge_rpc(
    p_course_id VARCHAR,
    p_lesson_id VARCHAR,
    p_summary TEXT,
    p_lesson_knowledge JSONB,
    p_course_knowledge JSONB,
    p_relations JSONB,
    p_material_id VARCHAR,
    p_material_status VARCHAR
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    PERFORM private.commit_lesson_and_course_knowledge_rpc(
        p_course_id,
        p_lesson_id,
        p_summary,
        p_lesson_knowledge,
        p_course_knowledge,
        p_relations,
        p_material_id,
        p_material_status
    );
END;
$$;

REVOKE ALL ON FUNCTION public.commit_lesson_and_course_knowledge_rpc(
    VARCHAR, VARCHAR, TEXT, JSONB, JSONB, JSONB, VARCHAR, VARCHAR
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.commit_lesson_and_course_knowledge_rpc(
    VARCHAR, VARCHAR, TEXT, JSONB, JSONB, JSONB, VARCHAR, VARCHAR
) TO service_role;

CREATE OR REPLACE FUNCTION public.replace_course_knowledge_rpc(
    p_course_id VARCHAR,
    p_course_knowledge JSONB,
    p_relations JSONB
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    PERFORM private.replace_course_knowledge_rpc(
        p_course_id,
        p_course_knowledge,
        p_relations
    );
END;
$$;

REVOKE ALL ON FUNCTION public.replace_course_knowledge_rpc(
    VARCHAR, JSONB, JSONB
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.replace_course_knowledge_rpc(
    VARCHAR, JSONB, JSONB
) TO service_role;

CREATE OR REPLACE FUNCTION public.update_lesson_rpc(
    p_course_id VARCHAR,
    p_lesson_id VARCHAR,
    p_summary TEXT,
    p_knowledge_items JSONB
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    PERFORM private.update_lesson_rpc(
        p_course_id,
        p_lesson_id,
        p_summary,
        p_knowledge_items
    );
END;
$$;

REVOKE ALL ON FUNCTION public.update_lesson_rpc(
    VARCHAR, VARCHAR, TEXT, JSONB
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_lesson_rpc(
    VARCHAR, VARCHAR, TEXT, JSONB
) TO service_role;
