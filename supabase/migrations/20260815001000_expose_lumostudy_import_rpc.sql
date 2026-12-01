-- Exposición controlada de la RPC para el cliente PostgREST.
-- El cuerpo y las validaciones permanecen en private.import_course_snapshot_rpc.

CREATE OR REPLACE FUNCTION public.import_course_snapshot_rpc(snapshot JSONB)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM private.import_course_snapshot_rpc(snapshot);
END;
$$;

REVOKE ALL ON FUNCTION public.import_course_snapshot_rpc(JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.import_course_snapshot_rpc(JSONB) TO service_role;
