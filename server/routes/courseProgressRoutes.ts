import { Router } from "express";
import { buildCourseLearningState } from "../study/courseLearningState";
import { CourseMutex } from "../data/coursePersistenceLock";
import { getCourseRepository, getCourseWriteRepository, getCourseIdForUnit } from "../persistence/persistenceGateway";
import { studyPackageRuntimeCache, lessonCourseRuntimeCache, getScopedSRSSummary } from "./courseStudySupport";

const router = Router();

// GET /api/courses/:courseId/learning-state
router.get("/courses/:courseId/learning-state", async (req, res) => {
  try {
    const { courseId } = req.params;
    const courseRepo = getCourseRepository();
    const course = await courseRepo.getCourse(courseId);
    if (!course) {
      return res.status(404).json({ error: `Curso '${courseId}' no encontrado.` });
    }

    const courseKnowledge = await courseRepo.getCourseKnowledge(courseId);
    if (!courseKnowledge) {
      return res.status(404).json({ error: `Conocimientos del curso '${courseId}' no encontrados.` });
    }

    const units = await courseRepo.getUnits(courseId);
    const lessons: any[] = [];
    for (const u of units) {
      const unitLessons = await courseRepo.getLessons(courseId, u.id);
      lessons.push(...unitLessons);
    }

    const outcomes = await courseRepo.getStudyActivityOutcomes(courseId);
    const relations = await courseRepo.getKnowledgeRelations(courseId);

    const learningState = buildCourseLearningState({
      course,
      units,
      lessons,
      courseKnowledge,
      outcomes,
      relations
    });

    res.json(learningState);
  } catch (err: any) {
    console.error("Error en GET /courses/:courseId/learning-state:", err);
    res.status(500).json({ error: `Error inesperado: ${err.message}` });
  }
});

// -------------------------------------------------------------
// Reiniciar progreso de estudio de una unidad (Fase 1 y 2)
// -------------------------------------------------------------
router.post(["/units/:unitId/reset-progress", "/courses/:courseId/units/:unitId/reset-progress"], async (req, res) => {
  try {
    const { unitId } = req.params;
    let courseId = req.params.courseId;
    if (!courseId) {
      courseId = (await getCourseIdForUnit(unitId)) || "";
    }
    if (!courseId) {
      return res.status(404).json({ error: `Unidad con ID '${unitId}' no encontrada.` });
    }

    const result = await CourseMutex.run(courseId, async () => {
      const writeRepo = getCourseWriteRepository();
      return writeRepo.resetUnitProgress(courseId, unitId, req.body?.profileId || "default-profile");
    });

    studyPackageRuntimeCache.clear();
    lessonCourseRuntimeCache.clear();

    res.json({
      success: true,
      message: "Progreso de la unidad restablecido con éxito.",
      ...result
    });
  } catch (err: any) {
    console.error("Error en POST reset-progress:", err);
    res.status(500).json({ error: err.message || "Error al reiniciar el progreso de la unidad." });
  }
});

// -------------------------------------------------------------
// Consultar estado agregado de gamificación (Fase 2)
// -------------------------------------------------------------
router.get(["/gamification/state", "/courses/:courseId/gamification/state"], async (req, res) => {
  try {
    const profileId = (req.query.profileId as string) || "default-profile";
    const courseId = req.params.courseId as string | undefined;
    const repo = getCourseRepository();
    const state = await repo.getGamificationState(profileId, courseId);
    res.json({ success: true, state });
  } catch (err: any) {
    console.error("Error en GET /gamification/state:", err);
    res.status(500).json({ error: err.message || "Error al obtener estado de gamificación." });
  }
});

// -------------------------------------------------------------
// Registrar evento de gamificación vinculado a un outcome (Fase 2)
// -------------------------------------------------------------
router.post(["/gamification/events", "/courses/:courseId/gamification/events"], async (req, res) => {
  try {
    const { event, profileId } = req.body;
    if (!event || !event.idempotencyKey || !event.outcomeKey || !event.courseId) {
      return res.status(400).json({ error: "Payload de evento de gamificación inválido (requiere idempotencyKey, outcomeKey y courseId)." });
    }

    const courseId = event.courseId;
    const result = await CourseMutex.run(courseId, async () => {
      const writeRepo = getCourseWriteRepository();
      return writeRepo.recordGamificationEvent(event, profileId || "default-profile");
    });

    res.json({ success: true, ...result });
  } catch (err: any) {
    console.error("Error en POST /gamification/events:", err);
    res.status(500).json({ error: err.message || "Error al registrar evento de gamificación." });
  }
});

// -------------------------------------------------------------
// Rutas de Repetición Espaciada (SRS por Concepto)
// -------------------------------------------------------------

// Resumen agregado de SRS para un curso
router.get("/courses/:courseId/srs/summary", async (req, res) => {
  try {
    const { courseId } = req.params;
    const profileId = (req.query.profileId as string) || "default-profile";
    const unitId = req.query.unitId as string | undefined;
    const lessonId = req.query.lessonId as string | undefined;
    const summary = await getScopedSRSSummary(courseId, profileId, unitId, lessonId);
    res.json({ success: true, summary });
  } catch (err: any) {
    console.error("Error en GET /courses/:courseId/srs/summary:", err);
    res.status(500).json({ error: err.message || "Error al obtener resumen de SRS." });
  }
});

// Conceptos vencidos o pendientes para un curso
router.get("/courses/:courseId/srs/due", async (req, res) => {
  try {
    const { courseId } = req.params;
    const profileId = (req.query.profileId as string) || "default-profile";
    const unitId = req.query.unitId as string | undefined;
    const lessonId = req.query.lessonId as string | undefined;
    const summary = await getScopedSRSSummary(courseId, profileId, unitId, lessonId);
    const limitValue = Number(req.query.limit || 50);
    const limit = Number.isFinite(limitValue) ? Math.min(Math.max(Math.floor(limitValue), 1), 100) : 50;
    const dueItems = (summary.items || [])
      .filter(item => item.status === "due" || item.status === "new")
      .slice(0, limit);
    res.json({ success: true, dueItems, dueCount: dueItems.length, totalDueCount: summary.dueCount });
  } catch (err: any) {
    console.error("Error en GET /courses/:courseId/srs/due:", err);
    res.status(500).json({ error: err.message || "Error al obtener conceptos pendientes de SRS." });
  }
});

// Reconstrucción determinista de la proyección SRS de un curso
router.post("/courses/:courseId/srs/reconstruct", async (req, res) => {
  try {
    const { courseId } = req.params;
    const profileId = req.body?.profileId || "default-profile";
    const result = await CourseMutex.run(courseId, async () => {
      const writeRepo = getCourseWriteRepository();
      return writeRepo.reconstructCourseSRS(courseId, profileId);
    });
    res.json({ success: true, summary: result });
  } catch (err: any) {
    console.error("Error en POST /courses/:courseId/srs/reconstruct:", err);
    res.status(500).json({ error: err.message || "Error al reconstruir proyección de SRS." });
  }
});

export default router;
