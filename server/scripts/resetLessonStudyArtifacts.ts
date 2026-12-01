import dotenv from "dotenv";
import { createClient, SupabaseClient } from "@supabase/supabase-js";

dotenv.config({ path: ".env.local" });

const positionalArgs = process.argv.slice(2).filter(argument => argument !== "--apply");
const COURSE_ID = positionalArgs[0] || "course-59d2a5bc-59e1-49f2-849b-4513beb7dcaa";
const LESSON_ID = positionalArgs[1] || "lesson-313d3818-da19-4f75-beca-ea3222365a40";
const APPLY = process.argv.includes("--apply");

type Row = Record<string, any>;

function getClient(): SupabaseClient {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY.");
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}

async function readRows(client: SupabaseClient, table: string, columns: string, filters: Array<[string, string, any]>): Promise<Row[]> {
  let query: any = client.from(table).select(columns);
  for (const [operator, column, value] of filters) {
    if (operator === "eq") query = query.eq(column, value);
    else if (operator === "in") query = query.in(column, value);
  }
  const { data, error } = await query;
  if (error) throw new Error(`${table}: ${error.message}`);
  return Array.isArray(data) ? data : [];
}

async function deleteRows(client: SupabaseClient, table: string, filters: Array<[string, string, any]>): Promise<number> {
  let query: any = client.from(table).delete({ count: "exact" });
  for (const [operator, column, value] of filters) {
    if (operator === "eq") query = query.eq(column, value);
    else if (operator === "in") query = query.in(column, value);
  }
  const { count, error } = await query;
  if (error) throw new Error(`${table}: ${error.message}`);
  return count || 0;
}

function printInventory(label: string, rows: Row[]): void {
  console.log(`${label}: ${rows.length}`);
  if (rows.length === 0) return;
  console.log(rows.map(row => ({ id: row.id, package_id: row.package_id, lesson_id: row.lesson_id, status: row.status, is_current: row.is_current, scope: row.scope })).slice(0, 20));
}

async function main(): Promise<void> {
  const client = getClient();

  const [course, lesson] = await Promise.all([
    readRows(client, "courses", "id,title", [["eq", "id", COURSE_ID]]),
    readRows(client, "lessons", "id,course_id,unit_id,title", [["eq", "course_id", COURSE_ID], ["eq", "id", LESSON_ID]])
  ]);
  if (course.length !== 1 || lesson.length !== 1) {
    throw new Error(`No se encontró exactamente el curso/lección objetivo: cursos=${course.length}, lecciones=${lesson.length}`);
  }

  const [packages, sessions, outcomes, delivery, events, evidence, reviewPackages] = await Promise.all([
    readRows(client, "study_packages", "id,course_id,lesson_id,generator_version,status,is_current,version,generated_at", [["eq", "course_id", COURSE_ID], ["eq", "lesson_id", LESSON_ID]]),
    readRows(client, "study_sessions", "id,course_id,lesson_id,package_id,sequence", [["eq", "course_id", COURSE_ID], ["eq", "lesson_id", LESSON_ID]]),
    readRows(client, "study_activity_outcomes", "idempotency_key,course_id,lesson_id,package_id,session_id,activity_id,kind,status", [["eq", "course_id", COURSE_ID], ["eq", "lesson_id", LESSON_ID]]),
    readRows(client, "study_package_delivery_states", "course_id,lesson_id,package_id,sequence", [["eq", "course_id", COURSE_ID], ["eq", "lesson_id", LESSON_ID]]),
    readRows(client, "gamification_events", "id,idempotency_key,course_id,unit_id,lesson_id,activity_kind,xp_earned", [["eq", "course_id", COURSE_ID], ["eq", "lesson_id", LESSON_ID]]),
    readRows(client, "course_knowledge_evidence", "course_knowledge_item_id,lesson_id", [["eq", "course_id", COURSE_ID]]),
    readRows(client, "review_packages", "id,scope,unit_id,is_current,included_lesson_ids", [["eq", "course_id", COURSE_ID]])
  ]);

  const itemLessons = new Map<string, Set<string>>();
  for (const row of evidence) {
    if (!itemLessons.has(row.course_knowledge_item_id)) itemLessons.set(row.course_knowledge_item_id, new Set());
    itemLessons.get(row.course_knowledge_item_id)!.add(row.lesson_id);
  }
  const exclusiveKnowledgeIds = [...itemLessons.entries()]
    .filter(([, lessons]) => lessons.has(LESSON_ID) && lessons.size === 1)
    .map(([id]) => id);
  const sharedKnowledgeIds = [...itemLessons.entries()]
    .filter(([, lessons]) => lessons.has(LESSON_ID) && lessons.size > 1)
    .map(([id, lessons]) => ({ id, lessons: [...lessons] }));
  const srsStates = exclusiveKnowledgeIds.length === 0
    ? []
    : await readRows(client, "srs_card_states", "profile_id,course_id,course_knowledge_item_id,level,updated_at", [["eq", "course_id", COURSE_ID], ["in", "course_knowledge_item_id", exclusiveKnowledgeIds]]);

  console.log(JSON.stringify({
    mode: APPLY ? "APPLY" : "INVENTORY_ONLY",
    course: course[0],
    lesson: lesson[0],
    packages: packages.length,
    sessions: sessions.length,
    outcomes: outcomes.length,
    delivery: delivery.length,
    gamificationEvents: events.length,
    exclusiveKnowledgeItems: exclusiveKnowledgeIds.length,
    sharedKnowledgeItems: sharedKnowledgeIds,
    srsStates: srsStates.length,
    reviewPackagesContainingLesson: reviewPackages.filter(row => Array.isArray(row.included_lesson_ids) && row.included_lesson_ids.includes(LESSON_ID)).map(row => ({ id: row.id, scope: row.scope, unit_id: row.unit_id, is_current: row.is_current, included_lesson_ids: row.included_lesson_ids }))
  }, null, 2));

  if (!APPLY) {
    console.log("Inventario terminado. Ejecuta con --apply para limpiar únicamente los artefactos generados de esta lección.");
    return;
  }

  const packageIds = packages.map(row => row.id);
  const deleted: Record<string, number> = {};
  deleted.study_activity_outcomes = await deleteRows(client, "study_activity_outcomes", [["eq", "course_id", COURSE_ID], ["eq", "lesson_id", LESSON_ID]]);
  deleted.study_sessions = await deleteRows(client, "study_sessions", [["eq", "course_id", COURSE_ID], ["eq", "lesson_id", LESSON_ID]]);
  deleted.study_package_delivery_states = await deleteRows(client, "study_package_delivery_states", [["eq", "course_id", COURSE_ID], ["eq", "lesson_id", LESSON_ID]]);
  deleted.study_packages = await deleteRows(client, "study_packages", [["eq", "course_id", COURSE_ID], ["eq", "lesson_id", LESSON_ID]]);
  deleted.gamification_events = await deleteRows(client, "gamification_events", [["eq", "course_id", COURSE_ID], ["eq", "lesson_id", LESSON_ID]]);
  if (exclusiveKnowledgeIds.length > 0) {
    deleted.srs_card_states = await deleteRows(client, "srs_card_states", [["eq", "course_id", COURSE_ID], ["in", "course_knowledge_item_id", exclusiveKnowledgeIds]]);
  } else {
    deleted.srs_card_states = 0;
  }
  console.log(JSON.stringify({ deleted, preserved: { sourceLesson: true, lessonKnowledge: true, sharedKnowledgeItems: sharedKnowledgeIds.length, reviewPackages: true } }, null, 2));
}

main().catch(error => {
  console.error(`[ERROR] ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
