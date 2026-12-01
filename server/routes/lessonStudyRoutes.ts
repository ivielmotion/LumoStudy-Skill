import { Router } from "express";
import { validateStudyActivityOutcome } from "../study/masteryDomain";
import { selectStudySessionActivities } from "../study/studySessionSelector";
import { GENERATOR_VERSION } from "../study/studyPackageGenerator";
import { CourseMutex } from "../data/coursePersistenceLock";
import { getCourseRepository, getCourseWriteRepository } from "../persistence/persistenceGateway";
import { studyPackageRuntimeCache, resolveCourseIdForLesson, getSrsPriorityLessonKnowledgeItemIds, getLessonContextAndFingerprint, isStudyPackageFreshForMaterials } from "./courseStudySupport";
import { enqueueMaterialJob, requeueCompletedMaterialJob } from "../persistence/lessonMaterialJobRepository";
import { wakeMaterialQueue } from "../study/materialQueueDelivery";
import { createAndSaveStudySession } from "../study/lessonStudySession";

const router = Router();

router.get("/lessons/:lessonId/study-package", async (req, res) => {
  try {
    const { lessonId } = req.params;
    const courseId = await resolveCourseIdForLesson(lessonId);
    if (!courseId) {
      return res.status(404).json({ error: `No se pudo obtener el ID de curso para la lección: ${lessonId}` });
    }

    const readCurrentPackage = async () => {
      const courseRepo = getCourseRepository();
      const cachedPackage = studyPackageRuntimeCache.get(lessonId);

      // Supabase es la fuente de verdad. La memoria del servidor solo acelera
      // el proceso de generación; nunca puede ocultar una limpieza o una
      // regeneración hecha en la persistencia.
      const pckg = await courseRepo.getStudyPackage(courseId, lessonId);

      if (cachedPackage && (!pckg || cachedPackage.id !== pckg.id)) {
        studyPackageRuntimeCache.delete(lessonId);
      }

      if (!pckg) {
        return { status: "missing" };
      }

      const { fingerprint } = await getLessonContextAndFingerprint(lessonId, courseId);

      if (
        pckg.generatorVersion !== GENERATOR_VERSION ||
        pckg.sourceKnowledgeFingerprint !== fingerprint
      ) {
        studyPackageRuntimeCache.delete(lessonId);
        if (pckg.status === "ready") {
          pckg.status = "stale";
          pckg.updatedAt = new Date().toISOString();
        }
        return { status: "stale", studyPackage: pckg };
      }

      return { status: pckg.status, studyPackage: pckg };
    };

    res.json(await readCurrentPackage());
  } catch (err: any) {
    console.error("Error en GET /study-package:", err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/lessons/:lessonId/study-package/generate
router.post("/lessons/:lessonId/study-package/generate", async (req, res) => {
  try {
    const { lessonId } = req.params;
    const courseId = await resolveCourseIdForLesson(lessonId);
    if (!courseId) {
      return res.status(404).json({ error: `No se pudo obtener el ID de curso para la lección: ${lessonId}` });
    }

    const repository = getCourseRepository();
    const [materials, current, context] = await Promise.all([
      repository.getMaterialsForLesson(courseId, lessonId),
      repository.getStudyPackage(courseId, lessonId),
      getLessonContextAndFingerprint(lessonId, courseId)
    ]);
    if (current?.status === "ready" && current.generatorVersion === GENERATOR_VERSION &&
        current.sourceKnowledgeFingerprint === context.fingerprint) {
      return res.json({ success: true, studyPackage: current });
    }
    const material = materials.find(item => !item.status || item.status === "ready");
    if (!material) return res.status(409).json({ error: "Primero tiene que terminar el análisis del material." });

    const state = await enqueueMaterialJob(lessonId, material.id, true);
    if (!state) return res.status(404).json({ error: "El material ya no está disponible." });
    if (state === "complete") await requeueCompletedMaterialJob(lessonId, material.id);
    if (state === "queued" || state === "complete") await wakeMaterialQueue(lessonId, material.id);
    return res.status(202).json({ materialId: material.id, state: state === "complete" ? "queued" : state });
  } catch (err: any) {
    console.error("Error en POST /study-package/generate:", err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * Crea la primera sesión cuando el paquete ya está listo. Esto permite que
 * una lección recién cargada entre al estudio sin esperar una segunda ronda.
 */
// POST /api/lessons/:lessonId/study-session
router.post("/lessons/:lessonId/study-session", async (req, res) => {
  try {
    const { lessonId } = req.params;
    const courseId = await resolveCourseIdForLesson(lessonId);
    if (!courseId) {
      return res.status(404).json({ error: `No se pudo obtener el ID de curso para la lección: ${lessonId}` });
    }

    const result = await CourseMutex.run(courseId, async () => {
      const courseRepo = getCourseRepository();
      const writeRepo = getCourseWriteRepository();
      const cachedPackage = studyPackageRuntimeCache.get(lessonId);
      const pckg = await courseRepo.getStudyPackage(courseId, lessonId);

      if (cachedPackage && (!pckg || cachedPackage.id !== pckg.id)) {
        studyPackageRuntimeCache.delete(lessonId);
      }

      if (!pckg) {
        throw new Error("No existe un paquete de estudio para esta lección. Debe generarse primero.");
      }

      if (pckg.status !== "ready") {
        throw new Error(`El paquete de estudio no está listo. Estado actual: ${pckg.status}. Motivo: ${pckg.errorMessage || 'desconocido'}`);
      }

      const packageIsFresh = await isStudyPackageFreshForMaterials(courseId, lessonId, pckg);
      if (!packageIsFresh) {
        const contextData = await getLessonContextAndFingerprint(lessonId, courseId);
        if (
          pckg.generatorVersion !== GENERATOR_VERSION ||
          pckg.sourceKnowledgeFingerprint !== contextData.fingerprint
        ) {
          throw new Error("El paquete de estudio está desactualizado (stale). Debe regenerarse.");
        }
      }

      let deliveryState = await courseRepo.getDeliveryState(courseId, lessonId);
      if (!deliveryState || deliveryState.packageId !== pckg.id) {
        deliveryState = {
          packageId: pckg.id,
          lessonId,
          sequence: 0,
          deliveredActivityIds: [],
          activityExposureCount: {},
          knowledgeExposureCount: {},
          updatedAt: new Date().toISOString()
        };
      }

      deliveryState.sequence += 1;

      const srsPriorityIds = await getSrsPriorityLessonKnowledgeItemIds(courseId, lessonId);
      const studyOutcomes = await courseRepo.getStudyActivityOutcomes(courseId);
      const { selectedActivities, selectedKnowledgeItemIds } = selectStudySessionActivities(
        {
          studyPackage: pckg,
          deliveryState,
          outcomes: studyOutcomes,
          priorityKnowledgeItemIds: srsPriorityIds,
          maxActiveConcepts: 8
        }
      );

      if (selectedActivities.length === 0) {
        throw new Error("El paquete de estudio no contiene actividades.");
      }

      selectedActivities.forEach(act => {
        if (!deliveryState!.deliveredActivityIds.includes(act.id)) {
          deliveryState!.deliveredActivityIds.push(act.id);
        }
        deliveryState!.activityExposureCount[act.id] = (deliveryState!.activityExposureCount[act.id] || 0) + 1;
        act.knowledgeItemIds.forEach(id => {
          deliveryState!.knowledgeExposureCount[id] = (deliveryState!.knowledgeExposureCount[id] || 0) + 1;
        });
      });

      deliveryState.lastSessionAt = new Date().toISOString();
      deliveryState.updatedAt = new Date().toISOString();

      const session = {
        id: `session-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`,
        packageId: pckg.id,
        sequence: deliveryState.sequence,
        activityIds: selectedActivities.map(a => a.id),
        selectedKnowledgeItemIds,
        uncoveredKnowledgeItemIds: pckg.coverage.totalKnowledgeItemIds.filter(id => !deliveryState!.knowledgeExposureCount[id]),
        createdAt: new Date().toISOString()
      };

      const [, persistedSession] = await Promise.all([
        writeRepo.saveDeliveryState(courseId, deliveryState),
        writeRepo.saveStudySession(courseId, lessonId, session)
      ]);

      return {
        success: true,
        session: persistedSession,
        deliveryState
      };
    });

    res.json(result);
  } catch (err: any) {
    console.error("Error en POST /study-session:", err);
    res.status(400).json({ error: err.message });
  }
});

// GET /api/lessons/:lessonId/study-sessions/:sessionId/outcomes
// Comprueba si una sesión cacheada ya tiene respuestas persistidas. El
// navegador puede reutilizar un paquete vigente, pero nunca una sesión que
// ya empezó, porque eso provocaría conflictos de idempotencia al responderla
// otra vez después de una recarga.
router.get("/lessons/:lessonId/study-sessions/:sessionId/outcomes", async (req, res) => {
  try {
    const { lessonId, sessionId } = req.params;
    const courseId = await resolveCourseIdForLesson(lessonId);
    if (!courseId) {
      return res.status(404).json({ error: "Lección no encontrada." });
    }

    const outcomes = await getCourseRepository().getStudyActivityOutcomes(courseId);
    const completedActivityIds = [...new Set(
      outcomes
        .filter(outcome => outcome.lessonId === lessonId && outcome.sessionId === sessionId)
        .map(outcome => outcome.activityId)
    )];

    res.json({
      success: true,
      sessionId,
      hasPersistedOutcomes: completedActivityIds.length > 0,
      completedActivityIds
    });
  } catch (err: any) {
    console.error("Error en GET /study-session/outcomes:", err);
    res.status(500).json({ error: err.message || "No se pudo comprobar el estado de la sesión." });
  }
});

// POST /api/lessons/:lessonId/study-outcomes
router.post("/lessons/:lessonId/study-outcomes", async (req, res) => {
  const { lessonId } = req.params;
  const outcome = req.body;

  try {
    const courseId = await resolveCourseIdForLesson(lessonId);
    if (!courseId) {
      return res.status(404).json({ error: "Lección no encontrada." });
    }

    validateStudyActivityOutcome(outcome, courseId);

    if (outcome.lessonId !== lessonId) {
      return res.status(400).json({ error: "El lessonId del outcome no coincide con la ruta." });
    }
    if (outcome.courseId !== courseId) {
      return res.status(400).json({ error: "El courseId del outcome es inválido para esta lección." });
    }

    const result = await CourseMutex.run(courseId, async () => {
      const courseRepo = getCourseRepository();
      const writeRepo = getCourseWriteRepository();
      const pckg = await courseRepo.getStudyPackage(courseId, lessonId);
      if (!pckg) {
        throw new Error("No existe paquete de estudio para esta lección.");
      }
      if (pckg.status !== "ready") {
        throw new Error("El paquete de estudio no está listo.");
      }

      if (pckg.courseId !== courseId) {
        throw new Error("El courseId del paquete no coincide con el del curso.");
      }
      if (outcome.packageId !== pckg.id) {
        throw new Error("El packageId del outcome no coincide con el del paquete real.");
      }

      const { fingerprint: currentFingerprint } = await getLessonContextAndFingerprint(lessonId, courseId);
      if (pckg.sourceKnowledgeFingerprint !== currentFingerprint) {
        throw new Error("El paquete de estudio es obsoleto (stale).");
      }

      const act = pckg.activities.find(a => a.id === outcome.activityId);
      if (!act) {
        throw new Error(`Actividad '${outcome.activityId}' no encontrada en el paquete.`);
      }

      if (outcome.kind !== act.kind) {
        throw new Error("El kind del outcome no coincide con el de la actividad real.");
      }

      const actItemIds = [...act.knowledgeItemIds].sort();
      const outcomeItemIds = [...outcome.lessonKnowledgeItemIds].sort();
      const arraysEqual = actItemIds.length === outcomeItemIds.length &&
        actItemIds.every((val, index) => val === outcomeItemIds[index]);
      if (!arraysEqual) {
        throw new Error("Los lessonKnowledgeItemIds del outcome no coinciden exactamente con los de la actividad.");
      }

      const atomicResult = await writeRepo.submitStudyActivityOutcomeAtomic(
        courseId,
        outcome,
        req.body.gamification,
        (req.query.profileId as string) || "default-profile"
      );

      return {
        success: true,
        savedOutcome: atomicResult.savedOutcome,
        srsSummary: atomicResult.srsSummary,
        gamificationState: atomicResult.gamificationState,
        status: atomicResult.status
      };
    });

    res.status(201).json(result);
  } catch (err: any) {
    console.error("Error en POST /study-outcomes:", err);
    if (err.message && err.message.includes("Conflicto de idempotencia")) {
      return res.status(409).json({ error: err.message });
    }
    res.status(400).json({ error: err.message });
  }
});

export default router;
