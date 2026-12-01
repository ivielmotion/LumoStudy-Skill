import { createSupabaseServerClient } from "../persistence/supabaseServerClient";
import { createSmaAsrClient } from "./asrClient";
import { SMA_ASR_TABLES } from "./asrTables";

function persistenceError(operation: string, error: { message?: string } | null | undefined): Error {
  return new Error(`Supabase persistence error during ${operation}: ${error?.message || "error desconocido"}`);
}

export async function invalidateSmaExamForUnit(courseId: string, unitId: string): Promise<void> {
  const client = createSmaAsrClient();
  const now = new Date().toISOString();
  const { error: masterError } = await client
    .from(SMA_ASR_TABLES.masters)
    .update({ status: "stale", updated_at: now })
    .eq("course_id", courseId)
    .eq("unit_id", unitId)
    .eq("is_current", true);
  if (masterError) throw persistenceError("sma.invalidate.master", masterError);
  await invalidateSmaPackageForUnit(courseId, unitId, client, now);
}

export async function invalidateSmaPackageForUnit(
  courseId: string,
  unitId: string,
  existingClient = createSmaAsrClient(),
  timestamp = new Date().toISOString()
): Promise<void> {
  const client = existingClient;
  const now = timestamp;
  const { error: packageError } = await client
    .from(SMA_ASR_TABLES.packages)
    .update({ status: "stale", updated_at: now })
    .eq("course_id", courseId)
    .eq("unit_id", unitId)
    .eq("is_current", true);
  if (packageError) throw persistenceError("sma.invalidate.package", packageError);
  const { error: attemptError } = await client
    .from(SMA_ASR_TABLES.attempts)
    .update({ status: "abandoned", completed_at: now })
    .eq("course_id", courseId)
    .eq("unit_id", unitId)
    .eq("status", "in_progress");
  if (attemptError) throw persistenceError("sma.invalidate.attempts", attemptError);
}

export async function getSmaUnitIdForMaterial(courseId: string, materialId: string): Promise<string | null> {
  const client = createSupabaseServerClient();
  const { data: material, error: materialError } = await client
    .from("source_materials")
    .select("lesson_id")
    .eq("course_id", courseId)
    .eq("id", materialId)
    .maybeSingle();
  if (materialError) throw persistenceError("sma.getUnitIdForMaterial.material", materialError);
  if (!material) return null;
  const { data: lesson, error: lessonError } = await client
    .from("lessons")
    .select("unit_id")
    .eq("course_id", courseId)
    .eq("id", material.lesson_id)
    .maybeSingle();
  if (lessonError) throw persistenceError("sma.getUnitIdForMaterial.lesson", lessonError);
  return lesson?.unit_id || null;
}
