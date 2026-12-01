-- Writes for the new SMA are transactional and callable only by the server.
create function public.sma_next_create_attempt(
  p_course_id varchar, p_unit_id varchar, p_student_id uuid, p_master_id uuid,
  p_attempt jsonb, p_questions jsonb
) returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  previous public.sma_next_attempts%rowtype;
  open_attempt public.sma_next_attempts%rowtype;
  new_id uuid := (p_attempt->>'id')::uuid;
  prior_id uuid := (p_attempt->>'parent_attempt_id')::uuid;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    pg_catalog.jsonb_build_array(p_course_id, p_unit_id, p_student_id)::text, 0));
  perform 1 from public.course_members
    where course_id = p_course_id and user_id = p_student_id for key share;
  if not found then raise exception using errcode = 'SM001', message = 'Estudiante fuera del curso.'; end if;

  select * into open_attempt from public.sma_next_attempts
    where course_id = p_course_id and unit_id = p_unit_id and student_id = p_student_id
      and status = 'in_progress' for update;
  if found and open_attempt.master_id = p_master_id then
    if prior_id is null or open_attempt.parent_attempt_id = prior_id then return open_attempt.id; end if;
    raise exception using errcode = 'SM001', message = 'Ya existe un examen abierto.';
  end if;

  if prior_id is not null then
    select * into previous from public.sma_next_attempts
      where course_id = p_course_id and unit_id = p_unit_id and student_id = p_student_id
      order by created_at desc, id desc limit 1;
    if not found or previous.id <> prior_id or previous.master_id <> p_master_id or previous.status <> 'completed' then
      raise exception using errcode = 'SM001', message = 'El refuerzo requiere el último examen cerrado con el material vigente.';
    end if;
  end if;

  if pg_catalog.jsonb_array_length(p_questions) < 1 then
    raise exception using errcode = 'SM001', message = 'El examen necesita preguntas válidas.';
  end if;
  if open_attempt.id is not null then
    update public.sma_next_attempts set status = 'superseded', closed_at = pg_catalog.clock_timestamp()
      where id = open_attempt.id;
  end if;

  insert into public.sma_next_attempts
    (id, course_id, unit_id, student_id, master_id, parent_attempt_id, engine_version,
     unit_title, kind, objectives, prior_coverage, created_at)
  values
    (new_id, p_course_id, p_unit_id, p_student_id, p_master_id, prior_id,
     p_attempt->>'engine_version', p_attempt->>'unit_title', p_attempt->>'kind',
     p_attempt->'objectives', p_attempt->'prior_coverage', pg_catalog.clock_timestamp());

  insert into public.sma_next_questions (attempt_id, id, position, prompt, scenario_key, targets)
    select new_id, q.id, q.position, q.prompt, q.scenario_key, q.targets
      from pg_catalog.jsonb_to_recordset(p_questions)
      as q(id text, position integer, prompt text, scenario_key text, targets jsonb);
  return new_id;
end;
$$;

create function public.sma_next_save_answer(
  p_course_id varchar, p_unit_id varchar, p_student_id uuid, p_attempt_id uuid,
  p_question_id text, p_submission_id text, p_answer_text text, p_evaluation jsonb
) returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  current_status text;
  expected_question text;
  replay public.sma_next_answers%rowtype;
begin
  perform 1 from public.course_members
    where course_id = p_course_id and user_id = p_student_id for key share;
  if not found then raise exception using errcode = 'SM001', message = 'Estudiante fuera del curso.'; end if;

  select status into current_status from public.sma_next_attempts
    where id = p_attempt_id and course_id = p_course_id and unit_id = p_unit_id
      and student_id = p_student_id for update;
  if not found then raise exception using errcode = 'SM001', message = 'El intento no pertenece a este estudiante.'; end if;

  select * into replay from public.sma_next_answers
    where attempt_id = p_attempt_id and submission_id = p_submission_id;
  if found then
    if replay.question_id = p_question_id and replay.answer_text = p_answer_text then return false; end if;
    raise exception using errcode = 'SM001', message = 'El identificador ya se usó para otra respuesta.';
  end if;

  select q.id into expected_question
    from public.sma_next_questions q
    where q.attempt_id = p_attempt_id and not exists (
      select 1 from public.sma_next_answers a where a.attempt_id = q.attempt_id and a.question_id = q.id)
    order by q.position limit 1;
  if current_status <> 'in_progress' or expected_question is distinct from p_question_id then
    raise exception using errcode = 'SM001', message = 'La pregunta ya no está pendiente.';
  end if;

  insert into public.sma_next_answers
    (attempt_id, question_id, submission_id, answer_text, score, verdict, evaluation)
  values
    (p_attempt_id, p_question_id, p_submission_id, p_answer_text,
     (p_evaluation->>'score')::numeric, p_evaluation->>'verdict', p_evaluation);

  if not exists (
    select 1 from public.sma_next_questions q
      where q.attempt_id = p_attempt_id and not exists (
        select 1 from public.sma_next_answers a where a.attempt_id = q.attempt_id and a.question_id = q.id)
  ) then
    update public.sma_next_attempts set status = 'completed', closed_at = pg_catalog.clock_timestamp(),
      final_score = (select pg_catalog.round(pg_catalog.avg(score)) from public.sma_next_answers where attempt_id = p_attempt_id)
      where id = p_attempt_id;
  end if;
  return true;
end;
$$;

revoke execute on function
  public.sma_next_create_attempt(varchar, varchar, uuid, uuid, jsonb, jsonb),
  public.sma_next_save_answer(varchar, varchar, uuid, uuid, text, text, text, jsonb)
from public, anon, authenticated;

grant execute on function
  public.sma_next_create_attempt(varchar, varchar, uuid, uuid, jsonb, jsonb),
  public.sma_next_save_answer(varchar, varchar, uuid, uuid, text, text, text, jsonb)
to service_role;
