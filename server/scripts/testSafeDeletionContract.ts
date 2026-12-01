import assert from "assert";
import { readFileSync } from "fs";

const migrationPath = "supabase/migrations/20260822200000_safe_lesson_unit_deletion.sql";
const refinementMigrationPath = "supabase/migrations/20260822203000_refine_safe_lesson_deletion.sql";
const repositoryPath = "server/persistence/supabaseCourseWriteRepository.ts";
const appPath = "src/App.tsx";

const migration = readFileSync(migrationPath, "utf8");
const refinementMigration = readFileSync(refinementMigrationPath, "utf8");
const repository = readFileSync(repositoryPath, "utf8");
const app = readFileSync(appPath, "utf8");

function assertInOrder(source: string, labels: string[]) {
  let previous = -1;
  for (const label of labels) {
    const position = source.indexOf(label);
    assert.ok(position >= 0, `No se encontró en la migración: ${label}`);
    assert.ok(position > previous, `El orden de borrado no es seguro para: ${label}`);
    previous = position;
  }
}

assert.match(migration, /SECURITY DEFINER[\s\S]*SET search_path = public, pg_temp/);
assert.match(migration, /pg_advisory_xact_lock\(hashtextextended\(p_course_id, 0\)\)/);
assert.match(migration, /FOR UPDATE/);
assert.match(migration, /REVOKE ALL ON FUNCTION public\.delete_lesson_rpc\(VARCHAR, VARCHAR\) FROM PUBLIC;/);
assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.delete_lesson_rpc\(VARCHAR, VARCHAR\) TO service_role;/);
assert.match(migration, /REVOKE ALL ON FUNCTION public\.delete_unit_rpc\(VARCHAR, VARCHAR\) FROM PUBLIC;/);
assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.delete_unit_rpc\(VARCHAR, VARCHAR\) TO service_role;/);

const lessonRpc = migration.slice(migration.indexOf("CREATE OR REPLACE FUNCTION private.delete_lesson_rpc"));
const lessonRpcEnd = lessonRpc.indexOf("CREATE OR REPLACE FUNCTION public.delete_lesson_rpc");
const lessonBody = lessonRpc.slice(0, lessonRpcEnd);
assertInOrder(lessonBody, [
  "DELETE FROM public.study_activity_outcomes",
  "DELETE FROM public.study_sessions",
  "DELETE FROM public.study_package_delivery_states",
  "DELETE FROM public.study_packages",
  "DELETE FROM public.review_activity_outcomes",
  "DELETE FROM public.review_sessions",
  "DELETE FROM public.review_package_delivery_states",
  "DELETE FROM public.review_packages",
  "DELETE FROM public.knowledge_relations",
  "DELETE FROM public.srs_card_states",
  "DELETE FROM public.course_knowledge_items",
  "DELETE FROM public.lessons"
]);
assert.match(lessonBody, /lesson_id <> p_lesson_id/);
assert.match(lessonBody, /included_lesson_ids \? p_lesson_id/);
assert.match(lessonBody, /course_knowledge_item_id = ANY\(v_course_knowledge_ids\)/);
assert.match(refinementMigration, /course_knowledge_evidence deleted_evidence/);
assert.match(refinementMigration, /deleted_evidence\.lesson_id = p_lesson_id/);

const unitRpc = migration.slice(migration.indexOf("CREATE OR REPLACE FUNCTION private.delete_unit_rpc"));
assert.match(unitRpc, /PERFORM private\.delete_lesson_rpc\(p_course_id, v_lesson_id\);/);
assert.match(unitRpc, /DELETE FROM public\.units/);

const courseRpc = migration.slice(migration.indexOf("CREATE OR REPLACE FUNCTION private.delete_course_rpc"));
assert.match(courseRpc, /PERFORM private\.delete_unit_rpc\(p_course_id, v_unit_id\);/);
assert.match(courseRpc, /DELETE FROM public\.review_activity_outcomes WHERE course_id = p_course_id;/);
assert.match(courseRpc, /DELETE FROM public\.gamification_events WHERE course_id = p_course_id;/);

const deleteUnitMethod = repository.slice(
  repository.indexOf("async deleteUnit("),
  repository.indexOf("// --- Lecciones ---")
);
const deleteLessonMethod = repository.slice(
  repository.indexOf("async deleteLesson("),
  repository.indexOf("async updateLesson(")
);
assert.match(deleteUnitMethod, /rpc\("delete_unit_rpc"/);
assert.doesNotMatch(deleteUnitMethod, /\.from\("units"\)[\s\S]*\.delete\(\)/);
assert.match(deleteLessonMethod, /rpc\("delete_lesson_rpc"/);
assert.doesNotMatch(deleteLessonMethod, /\.from\("lessons"\)[\s\S]*\.delete\(\)/);

assert.match(app, /clearUnitWorkspaceCache\(selectedCourseId, unitId\)/);
assert.match(app, /clearUnitWorkspaceCache\(selectedCourseId, parentUnitId\)/);

console.log("=== CONTRATO DE BORRADO SEGURO VERIFICADO ===");
console.log("[OK] Lección, unidad y curso limpian dependencias antes de eliminar.");
console.log("[OK] Conceptos compartidos y cachés se conservan correctamente.");
