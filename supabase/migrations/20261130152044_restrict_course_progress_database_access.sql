-- The course server is currently the only authorized consumer of these tables
-- and write RPCs. Database clients must go through that server.
begin;

alter table public.review_packages enable row level security;
alter table public.review_package_delivery_states enable row level security;
alter table public.review_sessions enable row level security;
alter table public.review_activity_outcomes enable row level security;
alter table public.gamification_events enable row level security;
alter table public.gamification_states enable row level security;

revoke all privileges on table
  public.review_packages,
  public.review_package_delivery_states,
  public.review_sessions,
  public.review_activity_outcomes,
  public.gamification_events,
  public.gamification_states
from public, anon, authenticated;

grant select, insert, update, delete on table
  public.review_packages,
  public.review_package_delivery_states,
  public.review_sessions,
  public.review_activity_outcomes,
  public.gamification_events,
  public.gamification_states
to service_role;

revoke execute on function
  public.commit_lesson_and_course_knowledge_rpc(varchar, varchar, text, jsonb, jsonb, jsonb, varchar, varchar),
  public.delete_course_rpc(varchar),
  public.delete_lesson_rpc(varchar, varchar),
  public.delete_unit_rpc(varchar, varchar),
  public.import_course_snapshot_rpc(jsonb),
  public.replace_course_knowledge_rpc(varchar, jsonb, jsonb),
  public.replace_course_srs_projection_atomic_rpc(varchar, varchar, jsonb),
  public.save_study_package_rpc(varchar, varchar, varchar, varchar, varchar, varchar, varchar, varchar, jsonb, jsonb, jsonb, text, varchar),
  public.submit_review_activity_outcome_atomic_rpc(jsonb, jsonb, jsonb, varchar),
  public.submit_study_activity_outcome_atomic_rpc(jsonb, jsonb, jsonb, varchar),
  public.update_lesson_rpc(varchar, varchar, text, jsonb)
from public, anon, authenticated;

grant execute on function
  public.commit_lesson_and_course_knowledge_rpc(varchar, varchar, text, jsonb, jsonb, jsonb, varchar, varchar),
  public.delete_course_rpc(varchar),
  public.delete_lesson_rpc(varchar, varchar),
  public.delete_unit_rpc(varchar, varchar),
  public.import_course_snapshot_rpc(jsonb),
  public.replace_course_knowledge_rpc(varchar, jsonb, jsonb),
  public.replace_course_srs_projection_atomic_rpc(varchar, varchar, jsonb),
  public.save_study_package_rpc(varchar, varchar, varchar, varchar, varchar, varchar, varchar, varchar, jsonb, jsonb, jsonb, text, varchar),
  public.submit_review_activity_outcome_atomic_rpc(jsonb, jsonb, jsonb, varchar),
  public.submit_study_activity_outcome_atomic_rpc(jsonb, jsonb, jsonb, varchar),
  public.update_lesson_rpc(varchar, varchar, text, jsonb)
to service_role;

commit;
