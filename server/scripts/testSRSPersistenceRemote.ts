import assert from "node:assert/strict";
import dotenv from "dotenv";
import { createClient } from "@supabase/supabase-js";
import { SupabaseCourseWriteRepository } from "../persistence/supabaseCourseWriteRepository";

dotenv.config({ path: ".env.local" });

const supabaseUrl = process.env.SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

async function main() {
  if (!supabaseUrl || !serviceRoleKey) {
    console.log("[SKIP] Variables de Supabase no configuradas. Omitiendo prueba remota.");
    return;
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });

  const { data: course, error: courseError } = await supabase
    .from("courses")
    .select("id")
    .limit(1)
    .maybeSingle();

  if (courseError) {
    console.log("[SKIP] Error conectando a Supabase remoto:", courseError.message);
    return;
  }

  if (!course) {
    console.log("[SKIP] No existe un curso en Supabase remoto para ejecutar prueba controlada.");
    return;
  }

  const profileId = `srs-remote-test-${Date.now()}`;
  const conceptId = `srs-concept-test-${Date.now()}`;
  const nowIso = new Date().toISOString();

  try {
    // 1. Verificar si la tabla srs_card_states existe o puede crearse
    const { data: existing, error: selectError } = await supabase
      .from("srs_card_states")
      .select("*")
      .eq("profile_id", profileId);

    if (selectError) {
      if (selectError.code === "42P01") {
        console.log("[INFO] Tabla srs_card_states pendiente de migración en Supabase remoto.");
      } else {
        console.log("[INFO] Consulta remota srs_card_states:", selectError.message);
      }
      return;
    }

    // 2. Guardar estado SRS de prueba
    const { data: inserted, error: insertError } = await supabase
      .from("srs_card_states")
      .insert({
        profile_id: profileId,
        course_id: course.id,
        course_knowledge_item_id: conceptId,
        level: 1,
        interval_days: 1,
        good_count: 1,
        bad_count: 0,
        last_score: 0.95,
        last_outcome_key: `out-key-${Date.now()}`,
        last_reviewed_at: nowIso,
        next_review_at: new Date(Date.now() + 86400000).toISOString(),
        algorithm_version: "1.0.0-srs"
      })
      .select("*")
      .single();

    if (insertError) throw insertError;
    assert.equal(inserted.level, 1);
    assert.equal(inserted.interval_days, 1);
    console.log("[OK] Inserción remota en srs_card_states exitosa.");

    // 3. Upsert idempotente / actualización
    const { data: updated, error: updateError } = await supabase
      .from("srs_card_states")
      .upsert({
        profile_id: profileId,
        course_id: course.id,
        course_knowledge_item_id: conceptId,
        level: 2,
        interval_days: 3,
        good_count: 2,
        bad_count: 0,
        last_score: 1.0,
        last_outcome_key: `out-key-2-${Date.now()}`,
        last_reviewed_at: nowIso,
        next_review_at: new Date(Date.now() + 3 * 86400000).toISOString(),
        algorithm_version: "1.0.0-srs"
      }, { onConflict: "profile_id,course_id,course_knowledge_item_id" })
      .select("*")
      .single();

    if (updateError) throw updateError;
    assert.equal(updated.level, 2);
    assert.equal(updated.interval_days, 3);
    console.log("[OK] Actualización remota en srs_card_states exitosa.");

    // 4. Verificar el flujo real del repositorio: una respuesta académica debe
    // proyectarse en Supabase, no solamente en el almacén local.
    const { data: concept, error: conceptError } = await supabase
      .from("course_knowledge_items")
      .select("id")
      .eq("course_id", course.id)
      .limit(1)
      .maybeSingle();
    if (conceptError) throw conceptError;
    if (!concept) {
      console.log("[SKIP] El curso remoto no tiene conceptos para probar la proyección real.");
      return;
    }

    const writeRepo = new SupabaseCourseWriteRepository(supabase);
    const outcome = {
      idempotencyKey: `srs-outcome-${Date.now()}`,
      courseId: course.id,
      scope: "course" as const,
      packageId: "srs-remote-test-package",
      sessionId: "srs-remote-test-session",
      activityId: "srs-remote-test-activity",
      kind: "quiz" as const,
      evalLevel: "recall" as const,
      courseKnowledgeItemIds: [concept.id],
      lessonIds: [],
      relationIds: [],
      score: 1,
      status: "completed" as const,
      occurredAt: nowIso
    };

    const firstSummary = await writeRepo.applyOutcomeToSRS(course.id, outcome, profileId, new Date(nowIso));
    const firstItem = firstSummary.items.find(item => item.courseKnowledgeItemId === concept.id);
    assert.equal(firstItem?.level, 1);
    assert.equal(firstItem?.lastScore, 1);

    const { data: persistedByRepository, error: persistedByRepositoryError } = await supabase
      .from("srs_card_states")
      .select("level, good_count, last_outcome_key")
      .eq("profile_id", profileId)
      .eq("course_id", course.id)
      .eq("course_knowledge_item_id", concept.id)
      .single();
    if (persistedByRepositoryError) throw persistedByRepositoryError;
    assert.equal(persistedByRepository.level, 1);
    assert.equal(persistedByRepository.good_count, 1);
    assert.equal(persistedByRepository.last_outcome_key, outcome.idempotencyKey);
    console.log("[OK] El repositorio proyecta una respuesta académica en Supabase.");

    const retrySummary = await writeRepo.applyOutcomeToSRS(course.id, outcome, profileId, new Date(nowIso));
    const retryItem = retrySummary.items.find(item => item.courseKnowledgeItemId === concept.id);
    assert.equal(retryItem?.level, 1);
    assert.equal(retryItem?.lastScore, 1);
    console.log("[OK] La proyección remota es idempotente ante el mismo outcome.");

    await writeRepo.reconstructCourseSRS(course.id, profileId, new Date(nowIso));
    const { data: rebuiltRows, error: rebuiltRowsError } = await supabase
      .from("srs_card_states")
      .select("course_knowledge_item_id")
      .eq("profile_id", profileId)
      .eq("course_id", course.id);
    if (rebuiltRowsError) throw rebuiltRowsError;
    assert.equal((rebuiltRows || []).some(row => row.course_knowledge_item_id === concept.id), false);
    console.log("[OK] La reconstrucción remota elimina estados derivados sin historial académico.");

  } finally {
    // 5. Limpiar datos de prueba
    await supabase
      .from("srs_card_states")
      .delete()
      .eq("profile_id", profileId);
    console.log("[OK] Limpieza de datos de prueba remota completada.");
  }
}

main().catch(err => {
  console.error("Error en prueba remota:", err);
  process.exit(1);
});
