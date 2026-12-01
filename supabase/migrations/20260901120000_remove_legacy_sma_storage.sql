-- El SMA oficial guarda su estado en el proyecto ASR.
-- Estas tablas pertenecían al SMA anterior de LumoStudy y ya no tienen
-- consumidores activos.

drop function if exists public.save_sma_answer_evaluation_atomic(
  character varying, character varying, character varying, character varying,
  text, character varying, character varying, double precision, text, text,
  text, jsonb, character varying, text, jsonb, timestamp with time zone
) cascade;

drop table if exists public.sma_exam_evaluations cascade;
drop table if exists public.sma_exam_answers cascade;
drop table if exists public.sma_exam_attempts cascade;
drop table if exists public.sma_exam_interactions cascade;
drop table if exists public.sma_exam_packages cascade;
drop table if exists public.sma_unit_knowledge_masters cascade;
