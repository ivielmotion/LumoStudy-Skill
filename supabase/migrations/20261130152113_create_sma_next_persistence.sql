-- Persistent schema for the new SMA. Existing exams and preview files are not migrated.
begin;

create table public.sma_next_unit_masters (
  id uuid primary key default gen_random_uuid(),
  course_id varchar(128) not null,
  unit_id varchar(128) not null,
  source_fingerprint text not null check (length(source_fingerprint) > 0),
  generator_version text not null check (length(generator_version) > 0),
  master_content jsonb not null check (jsonb_typeof(master_content) = 'object'),
  created_at timestamptz not null default now(),
  foreign key (course_id, unit_id) references public.units (course_id, id) on delete cascade,
  unique (course_id, unit_id, source_fingerprint, generator_version),
  unique (course_id, unit_id, id)
);

create table public.sma_next_attempts (
  id uuid primary key default gen_random_uuid(),
  course_id varchar(128) not null,
  unit_id varchar(128) not null,
  student_id uuid not null references auth.users (id) on delete restrict,
  master_id uuid not null,
  parent_attempt_id uuid,
  engine_version text not null check (length(engine_version) > 0),
  unit_title text not null,
  kind text not null check (kind in ('initial', 'reinforcement')),
  status text not null default 'in_progress' check (status in ('in_progress', 'completed', 'superseded')),
  objectives jsonb not null check (jsonb_typeof(objectives) = 'array'),
  prior_coverage jsonb not null default '[]'::jsonb check (jsonb_typeof(prior_coverage) = 'array'),
  final_score numeric(5,2) check (final_score between 0 and 100),
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  foreign key (course_id, unit_id, master_id) references public.sma_next_unit_masters (course_id, unit_id, id) on delete cascade,
  unique (course_id, unit_id, student_id, master_id, id),
  foreign key (course_id, unit_id, student_id, master_id, parent_attempt_id)
    references public.sma_next_attempts (course_id, unit_id, student_id, master_id, id),
  check (parent_attempt_id is distinct from id),
  check ((kind = 'reinforcement') = (parent_attempt_id is not null)),
  check ((status = 'in_progress') = (closed_at is null)),
  check (closed_at is null or closed_at >= created_at),
  check ((status = 'completed') = (final_score is not null))
);

create unique index sma_next_one_open_attempt_idx
  on public.sma_next_attempts (student_id, course_id, unit_id) where status = 'in_progress';
create index sma_next_attempt_history_idx
  on public.sma_next_attempts (student_id, course_id, unit_id, created_at desc, id desc);
create index sma_next_attempt_master_idx
  on public.sma_next_attempts (course_id, unit_id, master_id);
create index sma_next_attempt_parent_idx
  on public.sma_next_attempts (parent_attempt_id) where parent_attempt_id is not null;

create table public.sma_next_questions (
  attempt_id uuid not null references public.sma_next_attempts (id) on delete cascade,
  id text not null check (length(id) > 0),
  position integer not null check (position >= 1),
  prompt text not null check (length(btrim(prompt)) > 0),
  scenario_key text not null,
  targets jsonb not null check (jsonb_typeof(targets) = 'array'),
  primary key (attempt_id, id),
  unique (attempt_id, position)
);

create table public.sma_next_answers (
  attempt_id uuid not null,
  question_id text not null,
  submission_id text not null check (length(submission_id) > 0),
  answer_text text not null check (length(btrim(answer_text)) > 0),
  score numeric(5,2) not null check (score between 0 and 100),
  verdict text not null check (verdict in ('complete', 'partial', 'incorrect')),
  evaluation jsonb not null check (jsonb_typeof(evaluation) = 'object'),
  submitted_at timestamptz not null default now(),
  primary key (attempt_id, question_id),
  unique (attempt_id, submission_id),
  foreign key (attempt_id, question_id) references public.sma_next_questions (attempt_id, id) on delete cascade
);

-- Until the application checks course membership and the signed-in student
-- on each request, only the trusted server role can access these records.
alter table public.sma_next_unit_masters enable row level security;
alter table public.sma_next_attempts enable row level security;
alter table public.sma_next_questions enable row level security;
alter table public.sma_next_answers enable row level security;

revoke all privileges on table
  public.sma_next_unit_masters, public.sma_next_attempts, public.sma_next_questions, public.sma_next_answers
from public, anon, authenticated;
grant select, insert, update, delete on table
  public.sma_next_unit_masters, public.sma_next_attempts, public.sma_next_questions, public.sma_next_answers
to service_role;

commit;
