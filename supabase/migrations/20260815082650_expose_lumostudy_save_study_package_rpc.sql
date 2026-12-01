-- Exponer save_study_package_rpc en public de forma segura para PostgREST/service_role
CREATE OR REPLACE FUNCTION public.save_study_package_rpc(
    p_course_id VARCHAR,
    p_lesson_id VARCHAR,
    p_package_id VARCHAR,
    p_generator_version VARCHAR,
    p_provider VARCHAR,
    p_model VARCHAR,
    p_source_knowledge_fingerprint VARCHAR,
    p_status VARCHAR,
    p_guide_entries JSONB,
    p_activities JSONB,
    p_coverage JSONB,
    p_error_message TEXT,
    p_generated_at VARCHAR
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM private.save_study_package_rpc(
    p_course_id,
    p_lesson_id,
    p_package_id,
    p_generator_version,
    p_provider,
    p_model,
    p_source_knowledge_fingerprint,
    p_status,
    p_guide_entries,
    p_activities,
    p_coverage,
    p_error_message,
    p_generated_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.save_study_package_rpc(
    VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR,
    JSONB, JSONB, JSONB, TEXT, VARCHAR
) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.save_study_package_rpc(
    VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR,
    JSONB, JSONB, JSONB, TEXT, VARCHAR
) TO service_role;
