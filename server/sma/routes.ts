import { Router } from "express";
import { SmaExamAttempt, SmaExamEvaluation, SmaExamPackage, SmaUnitKnowledgeMaster } from "../../src/smaExamTypes";
import { CourseMutex } from "../data/coursePersistenceLock";
import { getCourseRepository } from "../persistence/persistenceGateway";
import { createSupabaseServerClient } from "../persistence/supabaseServerClient";
import {
  SMA_EVALUATION_TIMEOUT_MS,
  SMA_EXAM_GENERATION_TIMEOUT_MS,
  SMA_MASTER_AI_TIMEOUT_MS,
  withSmaAiTimeout
} from "./aiExecution";
import { createSmaAsrClient } from "./asrClient";
import { invalidateSmaExamForUnit, invalidateSmaPackageForUnit } from "./invalidation";
import { generateSmaUnitKnowledgeMaster, SMA_MASTER_GENERATOR_VERSION } from "./masterGenerator";
import { SmaMasterRepository } from "./masterRepository";
import { SMA1_GENERATOR_ID, SMA1_GENERATOR_VERSION, SMA1_METHOD_ID } from "./questionBlueprint";
import { SmaExamRepository, toPublicSmaPackage } from "./repository";
import { createSmaRegistry, evaluateSmaInteraction, prepareSmaExamPackage } from "./runtime";
import { SMA_PLANNER_ID, SMA_PLANNER_VERSION } from "./methodPlanner";
import { loadSmaSourceBundle, SMA_EXAM_GENERATOR_VERSION, SmaSourceBundle } from "./sourceBundle";
import { diagnoseSmaEvaluationFailure, logSmaEvaluationFailure } from "./evaluationDiagnostics";

const router = Router();
const registry = createSmaRegistry();
const sourceCache = new Map<string, { bundle: SmaSourceBundle; loadedAt: number }>();
const activeEvaluationRequests = new Map<string, Promise<SmaExamEvaluation>>();
const SOURCE_CACHE_TTL_MS = 10 * 60_000;

function profileIdFrom(req: any): string {
  const profileId = typeof req.query.profileId === "string" ? req.query.profileId : req.body?.profileId;
  return profileId?.trim() || "default-profile";
}

function repositories() {
  const client = createSmaAsrClient();
  return { exam: new SmaExamRepository(client), master: new SmaMasterRepository(client) };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "No se pudo procesar el examen SMA.";
}

function repositoryError(operation: string, error: { message?: string } | null | undefined): Error {
  return new Error(`Supabase persistence error during ${operation}: ${error?.message || "error desconocido"}`);
}

async function getSource(courseId: string, unitId: string, force = false): Promise<SmaSourceBundle> {
  const key = `${courseId}:${unitId}`;
  const cached = sourceCache.get(key);
  if (!force && cached && Date.now() - cached.loadedAt < SOURCE_CACHE_TTL_MS) return cached.bundle;
  const bundle = await loadSmaSourceBundle(getCourseRepository(), courseId, unitId);
  sourceCache.set(key, { bundle, loadedAt: Date.now() });
  return bundle;
}

async function getUnitReadiness(courseId: string, unitId: string): Promise<{ unitTitle: string; lessonIds: string[]; lessonCount: number; readyLessonCount: number }> {
  const client = createSupabaseServerClient();
  const [unitResult, lessonsResult] = await Promise.all([
    client.from("units").select("title").eq("course_id", courseId).eq("id", unitId).maybeSingle(),
    client.from("lessons").select("id").eq("course_id", courseId).eq("unit_id", unitId).order("order", { ascending: true })
  ]);
  if (unitResult.error) throw repositoryError("sma.getUnitReadiness.unit", unitResult.error);
  if (lessonsResult.error) throw repositoryError("sma.getUnitReadiness.lessons", lessonsResult.error);
  const lessonIds = (lessonsResult.data || []).map(lesson => lesson.id);
  if (lessonIds.length === 0) return { unitTitle: unitResult.data?.title || "Unidad", lessonIds, lessonCount: 0, readyLessonCount: 0 };
  const { data: materials, error } = await client.from("source_materials").select("lesson_id,status").eq("course_id", courseId).in("lesson_id", lessonIds);
  if (error) throw repositoryError("sma.getUnitReadiness.materials", error);
  const readyLessonCount = lessonIds.filter(lessonId => {
    const rows = (materials || []).filter(material => material.lesson_id === lessonId);
    return rows.length > 0 && rows.every(material => !material.status || material.status === "ready");
  }).length;
  return { unitTitle: unitResult.data?.title || "Unidad", lessonIds, lessonCount: lessonIds.length, readyLessonCount };
}

function methodMatches(examPackage: SmaExamPackage): boolean {
  try {
    if (examPackage.methodId === SMA_PLANNER_ID) {
      if (examPackage.methodVersion !== SMA_PLANNER_VERSION || examPackage.methodIds.length === 0 || examPackage.plan.blocks.length === 0) return false;
      const plannedMethods = new Set(examPackage.plan.blocks.map(block => `${block.methodId}:${block.methodVersion}`));
      return examPackage.interactions.length > 0 && examPackage.interactions.every(interaction => {
        const key = `${interaction.methodId || ""}:${interaction.methodVersion || ""}`;
        return plannedMethods.has(key) && registry.get(interaction.methodId || "").manifest.version === interaction.methodVersion;
      });
    }
    return registry.get(examPackage.methodId).manifest.version === examPackage.methodVersion;
  } catch {
    return false;
  }
}

function isCurrentOpenCasePackage(examPackage: SmaExamPackage): boolean {
  if (examPackage.methodId !== SMA1_METHOD_ID || examPackage.plan.blocks.length !== 1) return false;
  const block = examPackage.plan.blocks[0];
  if (
    block.methodId !== SMA1_METHOD_ID ||
    block.generatorId !== SMA1_GENERATOR_ID ||
    block.generatorVersion !== SMA1_GENERATOR_VERSION
  ) return false;
  return examPackage.interactions.length > 0 && examPackage.interactions.every(interaction => (
    interaction.methodId === SMA1_METHOD_ID &&
    !interaction.choices?.length &&
    !interaction.correctChoiceId &&
    !/elige una opción|opción correcta|opciones visibles/i.test(interaction.responseInstruction || "")
  ));
}

function packageMatchesMaster(examPackage: SmaExamPackage, master: SmaUnitKnowledgeMaster | null): boolean {
  return Boolean(
    master && master.status === "ready" && master.isCurrent &&
    examPackage.masterId === master.id && examPackage.masterVersion === master.version &&
    examPackage.sourceFingerprint === master.sourceFingerprint &&
    examPackage.generatorVersion === SMA_EXAM_GENERATOR_VERSION &&
    methodMatches(examPackage) &&
    isCurrentOpenCasePackage(examPackage)
  );
}

function toPublicPackage(examPackage: SmaExamPackage) {
  return toPublicSmaPackage(examPackage, "Examen SMA");
}

router.get("/courses/:courseId/units/:unitId/sma-exam/workspace", async (req, res) => {
  const { courseId, unitId } = req.params;
  const profileId = profileIdFrom(req);
  try {
    const { exam: examRepository, master: masterRepository } = repositories();
    const [readiness, initialMaster, initialPackage] = await Promise.all([
      getUnitReadiness(courseId, unitId),
      masterRepository.getCurrent(courseId, unitId),
      examRepository.getCurrentPackage(courseId, unitId)
    ]);
    const canPrepare = readiness.lessonCount > 0 && readiness.readyLessonCount === readiness.lessonCount;
    let master = initialMaster;
    let examPackage = initialPackage;
    let masterStatus: "ready" | "stale" | "error" | "missing" = master?.status || "missing";
    let packageStatus: "ready" | "stale" | "error" | "missing" = examPackage?.status || "missing";

    if (master?.status === "ready" && master.generatorVersion !== SMA_MASTER_GENERATOR_VERSION) {
      await invalidateSmaExamForUnit(courseId, unitId);
      master = { ...master, status: "stale" };
      masterStatus = "stale";
      if (examPackage) {
        examPackage = { ...examPackage, status: "stale" };
        packageStatus = "stale";
      }
    } else if (canPrepare && master?.status === "ready") {
      // Esta comprobación solo lee y calcula una huella; no llama a la IA.
      // Es la barrera de respaldo si una mutación previa no pudo marcar el
      // maestro como desactualizado.
      const currentSource = await getSource(courseId, unitId, true);
      if (currentSource.sourceFingerprint !== master.sourceFingerprint) {
        await invalidateSmaExamForUnit(courseId, unitId);
        master = { ...master, status: "stale" };
        masterStatus = "stale";
        if (examPackage) {
          examPackage = { ...examPackage, status: "stale" };
          packageStatus = "stale";
        }
      }
    }

    if (examPackage?.status === "ready" && !packageMatchesMaster(examPackage, master)) {
      await invalidateSmaPackageForUnit(courseId, unitId);
      examPackage = { ...examPackage, status: "stale" };
      packageStatus = "stale";
    }

    let activeAttempt: SmaExamAttempt | null = examPackage?.status === "ready"
      ? await examRepository.getActiveAttempt(courseId, unitId, profileId, examPackage.id)
      : null;
    if (activeAttempt) {
      const currentId = activeAttempt.interactionIds[activeAttempt.currentInteractionIndex];
      if (!currentId || !examPackage?.interactions.some(interaction => interaction.id === currentId)) {
        await examRepository.abandonAttempt(activeAttempt.id);
        activeAttempt = null;
      }
    }

    res.json({
      courseId,
      unitId,
      unitTitle: readiness.unitTitle,
      lessonCount: readiness.lessonCount,
      readyLessonCount: readiness.readyLessonCount,
      masterStatus,
      hasMaster: Boolean(master),
      masterVersion: master?.version || null,
      packageStatus,
      hasPackage: Boolean(examPackage),
      canPrepare,
      package: examPackage?.status === "ready" ? toPublicPackage(examPackage) : null,
      activeAttempt
    });
  } catch (error) {
    res.status(500).json({ error: errorMessage(error) });
  }
});

router.post("/courses/:courseId/units/:unitId/sma-exam/prepare", async (req, res) => {
  const { courseId, unitId } = req.params;
  try {
    const result = await CourseMutex.run(courseId, async () => {
      const { exam: examRepository, master: masterRepository } = repositories();
      const source = await getSource(courseId, unitId, true);
      let master = await masterRepository.getCurrent(courseId, unitId);
      let masterReused = Boolean(master && master.status === "ready" && master.generatorVersion === SMA_MASTER_GENERATOR_VERSION && master.sourceFingerprint === source.sourceFingerprint);
      if (!masterReused) {
        const masterVersion = await masterRepository.getLatestVersion(courseId, unitId) + 1;
        const generatedMaster = await withSmaAiTimeout(
          signal => generateSmaUnitKnowledgeMaster(source, masterVersion, { signal }),
          SMA_MASTER_AI_TIMEOUT_MS
        );
        // El Documento Maestro es un artefacto válido e independiente del
        // paquete de preguntas. Se conserva aunque MIL rechace una redacción,
        // para no volver a analizar ni pagar por los TXT en el siguiente clic.
        master = await masterRepository.save(generatedMaster);
      }
      if (!master) throw new Error("No se pudo obtener el Documento Maestro de esta unidad.");
      const history = await examRepository.getRecentMethodAndScenarioHistory(courseId, unitId);
      const latestCoverage = await examRepository.getLatestCompletedCoverage(courseId, unitId, profileIdFrom(req));
      const allCoverageIds = [...new Set([
        ...master.coverage.requiredConceptIds,
        ...master.coverage.supportingConceptIds
      ])];
      const pendingCoverageIds = allCoverageIds.filter(id => !latestCoverage.includes(id));
      const version = await examRepository.getLatestVersion(courseId, unitId) + 1;
      const prepared = await withSmaAiTimeout(signal => prepareSmaExamPackage(
        master,
        registry,
        version,
        history.methodIds,
        history.scenarioKeys,
        signal,
        source,
        pendingCoverageIds.length > 0 ? latestCoverage : []
      ), SMA_EXAM_GENERATION_TIMEOUT_MS);
      const saved = await examRepository.savePackage(prepared);
      return { saved, master, masterReused };
    });
    res.json({
      success: true,
      package: toPublicPackage(result.saved),
      master: { id: result.master.id, version: result.master.version, generatedAt: result.master.generatedAt, reused: result.masterReused }
    });
  } catch (error) {
    res.status(502).json({ error: errorMessage(error) });
  }
});

router.post("/courses/:courseId/units/:unitId/sma-exam/attempts", async (req, res) => {
  const { courseId, unitId } = req.params;
  const profileId = profileIdFrom(req);
  try {
    const { exam: examRepository, master: masterRepository } = repositories();
    const examPackage = await examRepository.getCurrentPackage(courseId, unitId);
    if (!examPackage || examPackage.status !== "ready") return res.status(409).json({ error: "Primero prepara el examen SMA de esta unidad." });
    const master = await masterRepository.getCurrent(courseId, unitId);
    if (!packageMatchesMaster(examPackage, master)) {
      await invalidateSmaPackageForUnit(courseId, unitId);
      return res.status(409).json({ error: "El examen ya no coincide con el Documento Maestro vigente. Prepara una nueva versión." });
    }
    const currentSource = await getSource(courseId, unitId, true);
    if (!master || currentSource.sourceFingerprint !== master.sourceFingerprint) {
      await invalidateSmaExamForUnit(courseId, unitId);
      return res.status(409).json({ error: "El contenido de la unidad cambió. Prepara nuevamente el examen SMA." });
    }
    const attempt = await examRepository.createAttempt(courseId, unitId, examPackage, profileId);
    res.json({ attempt, package: toPublicPackage(examPackage) });
  } catch (error) {
    res.status(500).json({ error: errorMessage(error) });
  }
});

router.get("/courses/:courseId/units/:unitId/sma-exam/attempts/:attemptId", async (req, res) => {
  const { courseId, unitId, attemptId } = req.params;
  try {
    const { exam: examRepository } = repositories();
    const attempt = await examRepository.getAttempt(attemptId, courseId, unitId);
    if (!attempt) return res.status(404).json({ error: "Intento de examen SMA no encontrado." });
    const examPackage = await examRepository.getPackageById(attempt.packageId, courseId, unitId);
    res.json({ attempt, package: examPackage ? toPublicPackage(examPackage) : null });
  } catch (error) {
    res.status(500).json({ error: errorMessage(error) });
  }
});

router.post("/courses/:courseId/units/:unitId/sma-exam/attempts/:attemptId/interactions/:interactionId/answer", async (req, res) => {
  const { courseId, unitId, attemptId, interactionId } = req.params;
  const responseText = typeof req.body?.responseText === "string" ? req.body.responseText.trim() : "";
  const submissionKey = typeof req.body?.submissionKey === "string" ? req.body.submissionKey.trim() : "";
  if (!responseText) return res.status(400).json({ error: "Escribe una respuesta antes de enviarla." });
  if (!submissionKey) return res.status(400).json({ error: "Falta la identificación de esta respuesta." });
  try {
    const { exam: examRepository, master: masterRepository } = repositories();
    const attempt = await examRepository.getAttempt(attemptId, courseId, unitId);
    if (!attempt) return res.status(404).json({ error: "Intento de examen SMA no encontrado." });
    const previousAnswer = attempt.answers.find(answer => answer.interactionId === interactionId);
    if (previousAnswer?.evaluation) {
      const historicalPackage = await examRepository.getPackageById(attempt.packageId, courseId, unitId);
      if (!historicalPackage) return res.status(409).json({ error: "El paquete histórico de este intento ya no está disponible." });
      const nextId = attempt.status === "in_progress" ? attempt.interactionIds[attempt.currentInteractionIndex] : null;
      const nextInteraction = nextId ? historicalPackage.interactions.find(candidate => candidate.id === nextId) : null;
      return res.json({
        answer: previousAnswer,
        evaluation: previousAnswer.evaluation,
        attempt,
        nextInteraction: nextInteraction ? toPublicPackage({ ...historicalPackage, interactions: [nextInteraction] }).interactions[0] : null,
        package: toPublicPackage(historicalPackage)
      });
    }
    if (attempt.status !== "in_progress") return res.status(409).json({ error: "Este examen ya terminó." });
    const examPackage = await examRepository.getCurrentPackage(courseId, unitId);
    if (!examPackage || examPackage.id !== attempt.packageId || examPackage.status !== "ready") return res.status(409).json({ error: "El examen ya no está vigente." });
    const master = await masterRepository.getById(examPackage.masterId, courseId, unitId);
    if (!master || !master.isCurrent || master.status !== "ready" || master.version !== examPackage.masterVersion || master.sourceFingerprint !== examPackage.sourceFingerprint) return res.status(409).json({ error: "El Documento Maestro de este examen ya no está vigente." });
    const currentSource = await getSource(courseId, unitId, true);
    if (currentSource.sourceFingerprint !== master.sourceFingerprint) {
      await invalidateSmaExamForUnit(courseId, unitId);
      return res.status(409).json({ error: "El contenido cambió durante el examen. Prepara una nueva versión." });
    }
    const expectedId = attempt.interactionIds[attempt.currentInteractionIndex];
    if (expectedId !== interactionId) return res.status(409).json({ error: "Esta no es la interacción actual del examen." });
    const interaction = examPackage.interactions.find(candidate => candidate.id === interactionId);
    if (!interaction) return res.status(404).json({ error: "Interacción del examen no encontrada." });
    const evaluationKey = `${attemptId}:${interactionId}`;
    if (activeEvaluationRequests.has(evaluationKey)) {
      return res.status(409).json({ error: "Esta respuesta ya se está evaluando. Espera a que termine la evaluación actual." });
    }
    let evaluation: SmaExamEvaluation;
    const evaluationStartedAt = Date.now();
    const evaluationPromise = withSmaAiTimeout(
      signal => evaluateSmaInteraction(master, registry, examPackage, interaction, responseText, signal),
      SMA_EVALUATION_TIMEOUT_MS
    );
    activeEvaluationRequests.set(evaluationKey, evaluationPromise);
    try {
      evaluation = await evaluationPromise;
    } catch (error) {
      const diagnostic = diagnoseSmaEvaluationFailure(error);
      logSmaEvaluationFailure(diagnostic, Date.now() - evaluationStartedAt);
      return res.status(502).json({ error: diagnostic.userMessage });
    } finally {
      if (activeEvaluationRequests.get(evaluationKey) === evaluationPromise) {
        activeEvaluationRequests.delete(evaluationKey);
      }
    }
    const saved = await examRepository.saveAnswerAndEvaluation(attempt, interaction, responseText, submissionKey, evaluation);
    const nextId = saved.attempt.status === "in_progress" ? saved.attempt.interactionIds[saved.attempt.currentInteractionIndex] : null;
    const nextInteraction = nextId ? examPackage.interactions.find(candidate => candidate.id === nextId) : null;
    res.json({
      answer: saved.answer,
      evaluation,
      attempt: saved.attempt,
      nextInteraction: nextInteraction ? toPublicPackage({ ...examPackage, interactions: [nextInteraction] }).interactions[0] : null,
      package: toPublicPackage(examPackage)
    });
  } catch (error) {
    res.status(502).json({ error: errorMessage(error) });
  }
});

export default router;
