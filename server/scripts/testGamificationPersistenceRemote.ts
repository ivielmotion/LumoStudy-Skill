import assert from "node:assert/strict";
import dotenv from "dotenv";
import { createClient } from "@supabase/supabase-js";

dotenv.config({ path: ".env.local" });

const supabaseUrl = process.env.SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!supabaseUrl || !serviceRoleKey) {
  throw new Error("Faltan las variables de Supabase para la prueba remota.");
}

const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false }
});
const testBaseUrl = process.env.LUMOSTUDY_TEST_BASE_URL || "http://localhost:3001";

const profileId = `codex-remote-check-${Date.now()}`;
const eventId = `codex-remote-event-${Date.now()}`;
const idempotencyKey = `codex-remote-idempotency-${Date.now()}`;
const tempCourseId = `codex-remote-course-${Date.now()}`;
const tempUnitId = `codex-remote-unit-${Date.now()}`;

async function main() {
  const { data: course, error: courseError } = await supabase
    .from("courses")
    .select("id")
    .limit(1)
    .maybeSingle();
  if (courseError) throw courseError;
  if (!course) throw new Error("No existe un curso remoto para ejecutar la prueba controlada.");

  try {
    const eventArgs = {
      p_profile_id: profileId,
      p_event_id: eventId,
      p_idempotency_key: idempotencyKey,
      p_outcome_key: `codex-outcome-${Date.now()}`,
      p_course_id: course.id,
      p_unit_id: null,
      p_lesson_id: null,
      p_activity_kind: "flashcard",
      p_xp_earned: 7,
      p_cards_mastered_delta: 1,
      p_quizzes_delta: 0,
      p_games_delta: 0,
      p_occurred_at: new Date().toISOString(),
      p_status: "completed"
    };

    const firstResponse = await fetch(`${testBaseUrl}/api/gamification/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profileId, event: {
        id: eventId,
        idempotencyKey: eventArgs.p_idempotency_key,
        outcomeKey: eventArgs.p_outcome_key,
        courseId: eventArgs.p_course_id,
        activityKind: eventArgs.p_activity_kind,
        xpEarned: eventArgs.p_xp_earned,
        cardsMasteredDelta: eventArgs.p_cards_mastered_delta,
        quizzesDelta: eventArgs.p_quizzes_delta,
        gamesDelta: eventArgs.p_games_delta,
        occurredAt: eventArgs.p_occurred_at,
        status: eventArgs.p_status
      } })
    });
    const first = await firstResponse.json() as any;
    if (!firstResponse.ok) throw new Error(first.error || "Falló la primera escritura remota por la ruta.");
    assert.ok(first.event, "La primera escritura remota debe devolver el evento.");
    assert.ok(first.state, "La primera escritura remota debe devolver el estado.");
    assert.equal(first.state.xp, 7);

    const secondResponse = await fetch(`${testBaseUrl}/api/gamification/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profileId, event: {
        id: eventId,
        idempotencyKey: eventArgs.p_idempotency_key,
        outcomeKey: eventArgs.p_outcome_key,
        courseId: eventArgs.p_course_id,
        activityKind: eventArgs.p_activity_kind,
        xpEarned: eventArgs.p_xp_earned,
        cardsMasteredDelta: eventArgs.p_cards_mastered_delta,
        quizzesDelta: eventArgs.p_quizzes_delta,
        gamesDelta: eventArgs.p_games_delta,
        occurredAt: eventArgs.p_occurred_at,
        status: eventArgs.p_status
      } })
    });
    const second = await secondResponse.json() as any;
    if (!secondResponse.ok) throw new Error(second.error || "Falló la segunda escritura remota por la ruta.");
    assert.equal(second.event?.idempotencyKey, idempotencyKey);
    assert.equal(second.state?.xp, 7);

    const { data: rows, error: rowsError } = await supabase
      .from("gamification_events")
      .select("id")
      .eq("profile_id", profileId)
      .eq("idempotency_key", idempotencyKey);
    if (rowsError) throw rowsError;
    assert.equal(rows?.length, 1, "La misma idempotencia no debe duplicar el evento.");

    const { data: state, error: stateError } = await supabase
      .from("gamification_states")
      .select("xp, cards_mastered")
      .eq("profile_id", profileId)
      .maybeSingle();
    if (stateError) throw stateError;
    assert.equal(state?.xp, 7, "El estado remoto debe reflejar el XP guardado.");
    assert.equal(state?.cards_mastered, 1);

    const { error: tempCourseError } = await supabase.from("courses").insert({
      id: tempCourseId,
      title: "Codex prueba remota temporal",
      description: "Se elimina al finalizar la prueba."
    });
    if (tempCourseError) throw tempCourseError;

    const { error: tempUnitError } = await supabase.from("units").insert({
      id: tempUnitId,
      course_id: tempCourseId,
      title: "Unidad temporal de verificación",
      order: 1
    });
    if (tempUnitError) throw tempUnitError;

    const resetResponse = await fetch(`${testBaseUrl}/api/courses/${tempCourseId}/units/${tempUnitId}/reset-progress`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profileId })
    });
    const reset = await resetResponse.json() as any;
    if (!resetResponse.ok) throw new Error(reset.error || "Falló el reinicio remoto por la ruta.");
    assert.equal(reset.clearedLessonOutcomesCount, 0);
    assert.equal(reset.clearedUnitOutcomesCount, 0);
    assert.equal(reset.clearedSessionsCount, 0);
    assert.equal(reset.clearedGamificationEventsCount, 0);

    const { data: preservedUnit, error: preservedUnitError } = await supabase
      .from("units")
      .select("id")
      .eq("id", tempUnitId)
      .maybeSingle();
    if (preservedUnitError) throw preservedUnitError;
    assert.equal(preservedUnit?.id, tempUnitId, "El reinicio no debe borrar la unidad.");

    const resetAgainResponse = await fetch(`${testBaseUrl}/api/courses/${tempCourseId}/units/${tempUnitId}/reset-progress`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profileId })
    });
    const resetAgain = await resetAgainResponse.json() as any;
    if (!resetAgainResponse.ok) throw new Error(resetAgain.error || "Falló el segundo reinicio remoto por la ruta.");
    assert.equal(resetAgain.clearedSessionsCount, 0);

    console.log("REMOTE GAMIFICATION TEST: PASS");
    console.log("- Migración y tablas remotas disponibles");
    console.log("- Ruta Express, evento persistido y estado remoto actualizado");
    console.log("- Idempotencia sin duplicación");
    console.log("- Reinicio RPC controlado e idempotente");
    console.log("- Contenido temporal conservado durante el reinicio");
  } finally {
    await supabase.from("gamification_events").delete().eq("profile_id", profileId);
    await supabase.from("gamification_states").delete().eq("profile_id", profileId);
    await supabase.from("courses").delete().eq("id", tempCourseId);
  }
}

main().catch(error => {
  console.error("REMOTE GAMIFICATION TEST: FAIL");
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
