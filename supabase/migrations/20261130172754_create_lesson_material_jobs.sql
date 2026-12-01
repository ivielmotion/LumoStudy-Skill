create table if not exists public.lesson_material_jobs (
  material_id varchar(128) primary key,
  lesson_id varchar(128) not null,
  retry boolean not null default false,
  state text not null default 'queued' check (state in ('queued','running','complete','error')),
  stage text,
  checkpoints jsonb not null default '{}',
  lease_token uuid,
  lease_until timestamptz,
  failures integer not null default 0,
  updated_at timestamptz not null default now(),
  foreign key (lesson_id, material_id) references public.source_materials(lesson_id, id) on delete cascade
);

alter table public.lesson_material_jobs enable row level security;
revoke all on public.lesson_material_jobs from public, anon, authenticated;
grant select, update on public.lesson_material_jobs to service_role;
grant insert on public.lesson_material_jobs to service_role;

create index if not exists lesson_material_jobs_pending_idx on public.lesson_material_jobs (updated_at)
  where state in ('queued', 'running');

create or replace function public.enqueue_lesson_material_job(p_lesson_id text, p_material_id text, p_retry boolean)
returns text language plpgsql set search_path = '' as $$
declare
  material_status text;
  job_state text;
begin
  select status into material_status
    from public.source_materials
    where id = p_material_id and lesson_id = p_lesson_id for update;
  if not found then return null; end if;

  insert into public.lesson_material_jobs (material_id, lesson_id, retry)
    values (p_material_id, p_lesson_id, p_retry)
    on conflict (material_id) do update
    set state = 'queued', failures = 0, stage = null, retry = true, updated_at = now()
    where lesson_material_jobs.state = 'error' and p_retry;
  select state into job_state from public.lesson_material_jobs where material_id = p_material_id;

  if job_state = 'queued' and material_status = 'error' then
    update public.source_materials set status = 'processing' where id = p_material_id;
  end if;
  return job_state;
end;
$$;

create or replace function public.claim_lesson_material_job(p_lease_token uuid)
returns setof public.lesson_material_jobs language plpgsql set search_path = '' as $$
begin
  -- One material job at a time, including when two app instances share the database.
  perform pg_advisory_xact_lock(148313, 28411);
  if exists (select 1 from public.lesson_material_jobs where state = 'running' and lease_until > now()) then
    return;
  end if;
  return query
    update public.lesson_material_jobs j
    set state = 'running', lease_token = p_lease_token, lease_until = now() + interval '150 seconds'
    where j.material_id = (
      select material_id from public.lesson_material_jobs
      where state = 'queued' or (state = 'running' and lease_until <= now())
      order by updated_at, material_id limit 1
    )
    returning j.*;
end;
$$;

revoke execute on function public.enqueue_lesson_material_job(text,text,boolean), public.claim_lesson_material_job(uuid)
  from public, anon, authenticated;
grant execute on function public.enqueue_lesson_material_job(text,text,boolean), public.claim_lesson_material_job(uuid)
  to service_role;

create or replace function public.submit_lesson_material_job(
  p_course_id text, p_lesson_id text, p_material_id text, p_file_name text, p_file_type text, p_text text
)
returns table(material_id text, duplicate boolean) language plpgsql set search_path = '' as $$
declare
  existing_id text;
begin
  perform 1 from public.lessons where id = p_lesson_id and course_id = p_course_id for update;
  if not found then return; end if;

  select id into existing_id from public.source_materials
    where lesson_id = p_lesson_id and title = p_file_name
    order by uploaded_at limit 1;
  if existing_id is not null then
    return query select existing_id, true;
    return;
  end if;

  insert into public.source_materials (id, course_id, lesson_id, title, file_name, file_type, text_content)
    values (p_material_id, p_course_id, p_lesson_id, p_file_name, p_file_name, p_file_type, p_text);
  insert into public.lesson_material_jobs (lesson_id, material_id) values (p_lesson_id, p_material_id);
  return query select p_material_id, false;
end;
$$;

revoke execute on function public.submit_lesson_material_job(text,text,text,text,text,text)
  from public, anon, authenticated;
grant execute on function public.submit_lesson_material_job(text,text,text,text,text,text)
  to service_role;
