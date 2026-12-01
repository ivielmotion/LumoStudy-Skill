import type { SavedAnalysisSteps } from "../knowledge/lessonAnalysisCheckpoint";
import { createSupabaseServerClient } from "./supabaseServerClient";

const table = "lesson_material_jobs";
export type MaterialJobState = "queued" | "running" | "complete" | "error";
export interface MaterialJob {
  material_id: string;
  lesson_id: string;
  retry: boolean;
  failures: number;
  checkpoints: SavedAnalysisSteps;
}

export async function submitMaterialJob(
  courseId: string, lessonId: string, fileName: string, fileType: string, text: string
) {
  const { data, error } = await createSupabaseServerClient().rpc("submit_lesson_material_job", {
    p_course_id: courseId, p_lesson_id: lessonId, p_material_id: `mat-${crypto.randomUUID()}`,
    p_file_name: fileName, p_file_type: fileType, p_text: text
  }).maybeSingle();
  if (error) throw new Error("No se pudo guardar y encolar el material.", { cause: error });
  return data as { material_id: string; duplicate: boolean } | null;
}

export async function enqueueMaterialJob(lessonId: string, materialId: string, retry: boolean) {
  const { data, error } = await createSupabaseServerClient().rpc("enqueue_lesson_material_job", {
    p_lesson_id: lessonId, p_material_id: materialId, p_retry: retry
  });
  if (error) throw new Error("No se pudo poner el material en cola.", { cause: error });
  return data as MaterialJobState | null;
}

export async function requeueCompletedMaterialJob(lessonId: string, materialId: string) {
  const { error } = await createSupabaseServerClient().from(table)
    .update({ state: "queued", stage: null, retry: true, failures: 0, updated_at: new Date().toISOString() })
    .eq("lesson_id", lessonId).eq("material_id", materialId).eq("state", "complete");
  if (error) throw new Error("No se pudo volver a preparar las actividades.", { cause: error });
}

export async function listActiveMaterialJobs(materialIds: string[]) {
  const results = [];
  const db = createSupabaseServerClient();
  // Keep the PostgREST request URL bounded for large courses.
  for (let offset = 0; offset < materialIds.length; offset += 80) {
    const { data, error } = await db.from(table).select("material_id,state")
      .in("material_id", materialIds.slice(offset, offset + 80)).neq("state", "complete");
    if (error) throw new Error("No se pudo consultar el estado de los materiales.", { cause: error });
    results.push(...data as Array<{ material_id: string; state: "queued" | "running" | "error" }>);
  }
  return results;
}

export async function hasQueuedMaterialAnalysis(lessonIds: string[]) {
  const db = createSupabaseServerClient();
  for (let offset = 0; offset < lessonIds.length; offset += 80) {
    const { data, error } = await db.from(table).select("material_id")
      .in("lesson_id", lessonIds.slice(offset, offset + 80))
      .eq("state", "queued").or("stage.is.null,stage.in.(fragments,analysis,knowledge)").limit(1);
    if (error) throw new Error("No se pudo consultar el análisis pendiente de la unidad.", { cause: error });
    if (data.length) return true;
  }
  return false;
}

export async function getMaterialJobStatus(lessonId: string, materialId: string) {
  const { data, error } = await createSupabaseServerClient().from(table)
    .select("state,stage").eq("lesson_id", lessonId).eq("material_id", materialId).maybeSingle();
  if (error) throw new Error("No se pudo consultar la cola de materiales.", { cause: error });
  return data as { state: MaterialJobState; stage: string | null } | null;
}

export async function claimMaterialJob(token: string) {
  const { data, error } = await createSupabaseServerClient().rpc("claim_lesson_material_job", {
    p_lease_token: token
  }).maybeSingle();
  if (error) throw new Error("No se pudo reservar el siguiente material.", { cause: error });
  return data as MaterialJob | null;
}

export async function updateClaimedMaterialJob(
  materialId: string, token: string,
  update: { state?: MaterialJobState; stage?: string | null; failures?: number; checkpoints?: SavedAnalysisSteps }
) {
  const now = new Date();
  const lease = update.state && update.state !== "running"
    ? { lease_token: null, lease_until: null }
    : { lease_until: new Date(now.getTime() + 150_000).toISOString() };
  const { data, error } = await createSupabaseServerClient().from(table)
    .update({ ...update, ...lease, updated_at: now.toISOString() })
    .eq("material_id", materialId).eq("lease_token", token).eq("state", "running")
    .gt("lease_until", now.toISOString()).select("material_id").maybeSingle();
  if (error) throw new Error("No se pudo guardar el avance del material.", { cause: error });
  if (!data) throw new DOMException("El trabajo ya no está reservado por este servidor.", "AbortError");
}
