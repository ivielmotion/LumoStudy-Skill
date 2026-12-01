-- 20260821150000_fix_srs_remote_persistence_rls.sql
-- Corrige la política abierta de la proyección SRS.
-- El servidor usa service_role, que no queda limitado por RLS. Los clientes
-- autenticados solo pueden ver o modificar cursos de los que son miembros.

DROP POLICY IF EXISTS srs_card_states_all_access ON public.srs_card_states;

CREATE POLICY srs_card_states_select_authenticated
  ON public.srs_card_states
  FOR SELECT
  TO authenticated
  USING (private.is_course_member(course_id));

CREATE POLICY srs_card_states_mutate_authenticated
  ON public.srs_card_states
  FOR ALL
  TO authenticated
  USING (private.is_course_member(course_id))
  WITH CHECK (private.is_course_member(course_id));
