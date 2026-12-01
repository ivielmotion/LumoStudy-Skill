import { randomUUID } from "node:crypto";
import { AIProviderRequestError } from "../knowledge/aiProviderRuntime";
import { createLessonAnalysisCheckpoint } from "../knowledge/lessonAnalysisCheckpoint";
import { getCourseRepository } from "../persistence/persistenceGateway";
import { claimFailedLessonMaterial } from "../persistence/lessonMaterialRetryRepository";
import { claimMaterialJob, hasQueuedMaterialAnalysis, updateClaimedMaterialJob, type MaterialJob } from "../persistence/lessonMaterialJobRepository";
import { findLesson, invalidateSmaExamAfterUnitChange } from "../routes/courseStudySupport";
import { LessonMaterialProcessingError, processSavedLessonMaterial } from "./lessonMaterialProcessing";

const intervalMs = 5_000;
const heartbeatMs = 25_000;
const maxAutomaticRetries = 2;

async function processJob(job: MaterialJob, token: string, invocationBudgetMs?: number) {
  const controller = new AbortController();
  const deadline = AbortSignal.timeout(invocationBudgetMs ?? 20 * 60_000);
  const signal = AbortSignal.any([controller.signal, deadline]);
  const update = (values: Parameters<typeof updateClaimedMaterialJob>[2]) =>
    updateClaimedMaterialJob(job.material_id, token, values);

  let renewing = false;
  const heartbeat = setInterval(async () => {
    if (renewing) return;
    renewing = true;
    try { await update({}); }
    catch (error) { controller.abort(error); }
    finally { renewing = false; }
  }, heartbeatMs);

  try {
    const resolved = await findLesson(job.lesson_id);
    if (!resolved) throw new Error("No se encontró la lección del material.");
    const { courseId, lesson } = resolved;
    const materials = await getCourseRepository().getMaterialsForLesson(courseId, job.lesson_id);
    const material = materials.find(item => item.id === job.material_id);
    if (!material) throw new Error("No se encontró el material guardado.");

    signal.throwIfAborted();
    if (material.status === "error" && !(await claimFailedLessonMaterial(courseId, job.lesson_id, job.material_id))) {
      throw new Error("El estado del material cambió antes de reanudarlo.");
    }
    if (!job.retry && material.status !== "ready") await invalidateSmaExamAfterUnitChange(courseId, lesson.unitId);
    const checkpoint = createLessonAnalysisCheckpoint(job.checkpoints, checkpoints => update({ checkpoints }), signal);
    const result = await processSavedLessonMaterial({
      ...resolved, material, retry: job.retry, signal, checkpoint,
      deferActivities: async () => {
        const siblings = await getCourseRepository().getLessons(courseId, lesson.unitId);
        return hasQueuedMaterialAnalysis(siblings.map(item => item.id));
      }
    });
    signal.throwIfAborted();
    if (result.stage === "queued-activities") {
      clearInterval(heartbeat);
      await update({ state: "queued", stage: "activities", checkpoints: {} });
      return;
    }
    if (result.stage !== "complete") {
      throw new LessonMaterialProcessingError("activities", job.material_id, new Error(result.studyPackage.errorMessage));
    }
    clearInterval(heartbeat);
    // The final knowledge and activities are now independently persisted in their own tables.
    await update({ state: "complete", stage: "complete", checkpoints: {} });
  } catch (error) {
    clearInterval(heartbeat);
    if (controller.signal.aborted) return; // Another worker can recover after the lease expires.
    const cause = error instanceof LessonMaterialProcessingError ? error.cause : error;
    const stage = error instanceof LessonMaterialProcessingError ? error.stage : "request";
    if (invocationBudgetMs && deadline.aborted) {
      await update({ state: "queued", stage });
      return;
    }
    const status = cause instanceof AIProviderRequestError ? cause.status : undefined;
    const temporary = (cause instanceof Error && (cause.name === "TimeoutError" ||
      (cause instanceof TypeError && cause.message === "fetch failed"))) ||
      (status !== undefined && (status === 429 || status >= 500));
    const retry = temporary && job.failures < maxAutomaticRetries;
    console.warn("[Material] Trabajo interrumpido", {
      stage, name: cause instanceof Error ? cause.name : undefined, status, autoRetry: retry,
      detail: cause instanceof Error ? cause.message.slice(0, 240) : undefined
    });
    await update({ state: retry ? "queued" : "error", stage, failures: job.failures + 1 });
  }
}

let active = false;

export async function runNextMaterialJob(invocationBudgetMs?: number) {
  if (active) return;
  active = true;
  try {
    const token = randomUUID();
    const job = await claimMaterialJob(token);
    if (job) await processJob(job, token, invocationBudgetMs);
  } catch (error) {
    const cause = error instanceof Error ? error.cause : undefined;
    const code = cause && typeof cause === "object" && "code" in cause ? cause.code : undefined;
    console.warn("[Material] No se pudo consultar o completar un trabajo de la cola.", { code });
  } finally {
    active = false;
  }
}

export function startLessonMaterialWorker() {
  void runNextMaterialJob();
  setInterval(() => void runNextMaterialJob(), intervalMs).unref();
}
