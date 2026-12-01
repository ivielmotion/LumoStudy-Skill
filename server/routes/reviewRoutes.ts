import { Router, Request, Response } from "express";
import crypto from "crypto";
import { CourseMutex } from "../data/coursePersistenceLock";
import {
  getCourseRepository,
  getCourseWriteRepository,
  getCourseIdForUnit
} from "../persistence/persistenceGateway";
import {
  ReviewPackageGenerator,
  REVIEW_GENERATOR_VERSION
} from "../review/reviewPackageGenerator";
import {
  selectReviewSessionActivities
} from "../review/reviewSessionSelector";
import {
  calculateUnitMasterySummary,
  getCourseKnowledgeItemsForUnit,
  getKnowledgeRelationsForUnit
} from "../review/unitMasteryDomain";
import {
  ReviewPackage,
  ReviewPackageDeliveryState,
  ReviewSession,
  ReviewActivityOutcome,
  StudyPackage,
  UnitMasterySummary
} from "../../src/types";
import { filterCourseKnowledgeToEssential } from "../study/learningDesignScope";

const router = Router();

async function resolveCourseId(req: Request): Promise<string | undefined> {
  const paramCourseId = req.params.courseId;
  if (paramCourseId) return paramCourseId;
  const unitId = req.params.unitId;
  if (unitId) {
    return getCourseIdForUnit(unitId);
  }
  return undefined;
}

// -------------------------------------------------------------
// 1. GET /units/:unitId/review/status o /courses/:courseId/units/:unitId/review/status
// -------------------------------------------------------------
async function handleGetReviewStatus(req: Request, res: Response): Promise<void> {
  try {
    const { unitId } = req.params;
    const courseId = await resolveCourseId(req);
    if (!courseId) {
      res.status(404).json({ error: `Unidad con ID '${unitId}' no encontrada.` });
      return;
    }

    const repo = getCourseRepository();
    const [units, lessons, courseKnowledge, relations, existingPkg, outcomes, allStudyPackages] = await Promise.all([
      repo.getUnits(courseId),
      repo.getLessons(courseId, unitId),
      repo.getCourseKnowledge(courseId),
      repo.getKnowledgeRelations(courseId),
      repo.getReviewPackage(courseId, "unit", unitId),
      repo.getReviewActivityOutcomes(courseId, "unit", unitId),
      repo.getStudyPackagesForCourse(courseId)
    ]);

    const unit = units.find(u => u.id === unitId);
    if (!unit) {
      res.status(404).json({ error: `Unidad con ID '${unitId}' no encontrada en el curso.` });
      return;
    }

    const lessonIds = new Set(lessons.map(lesson => lesson.id));
    const lessonStudyPackages = allStudyPackages.filter(pkg => lessonIds.has(pkg.lessonId));

    // Verificar si el paquete existe y si está stale
    let currentPkg = existingPkg;
    if (currentPkg && currentPkg.status === "ready") {
      const essentialCourseKnowledge = courseKnowledge
        ? filterCourseKnowledgeToEssential(courseKnowledge, lessonStudyPackages, lessonIds)
        : undefined;
      const unitCourseItems = getCourseKnowledgeItemsForUnit(lessons, essentialCourseKnowledge);
      const unitContextItems = getCourseKnowledgeItemsForUnit(lessons, courseKnowledge, { includeSupport: true });
      const unitRelations = getKnowledgeRelationsForUnit(unitContextItems, relations);
      const currentFingerprint = ReviewPackageGenerator.calculateFingerprint(
        unitId,
        lessons,
        unitCourseItems,
        unitRelations
      );
      if (
        currentPkg.sourceKnowledgeFingerprint !== currentFingerprint ||
        currentPkg.generatorVersion !== REVIEW_GENERATOR_VERSION
      ) {
        currentPkg = {
          ...currentPkg,
          status: "stale",
          updatedAt: new Date().toISOString()
        };
        const writeRepo = getCourseWriteRepository();
        await writeRepo.saveReviewPackage(courseId, currentPkg);
      }
    }

    const masterySummary = calculateUnitMasterySummary(
      courseId,
      unit,
      lessons,
      courseKnowledge,
      relations,
      currentPkg,
      outcomes,
      lessonStudyPackages
    );

    res.json({
      unitId,
      courseId,
      status: masterySummary.status,
      masterySummary,
      hasPackage: Boolean(currentPkg && currentPkg.status === "ready"),
      packageStatus: currentPkg ? currentPkg.status : "missing"
    });
  } catch (error: any) {
    console.error("Error en GET review status:", error);
    res.status(500).json({ error: error.message || "Error al obtener estado de repaso de unidad." });
  }
}

// -------------------------------------------------------------
// 2. GET /units/:unitId/review/package
// -------------------------------------------------------------
async function handleGetReviewPackage(req: Request, res: Response): Promise<void> {
  try {
    const { unitId } = req.params;
    const courseId = await resolveCourseId(req);
    if (!courseId) {
      res.status(404).json({ error: `Unidad con ID '${unitId}' no encontrada.` });
      return;
    }

    const repo = getCourseRepository();
    const [units, lessons, courseKnowledge, relations, existingPkg] = await Promise.all([
      repo.getUnits(courseId),
      repo.getLessons(courseId, unitId),
      repo.getCourseKnowledge(courseId),
      repo.getKnowledgeRelations(courseId),
      repo.getReviewPackage(courseId, "unit", unitId)
    ]);

    const unit = units.find(u => u.id === unitId);
    if (!unit) {
      res.status(404).json({ error: `Unidad no encontrada.` });
      return;
    }

    if (!existingPkg) {
      res.json({ status: "missing", reviewPackage: null });
      return;
    }

    let currentPkg = existingPkg;
    if (currentPkg.status === "ready") {
      const unitCourseItems = getCourseKnowledgeItemsForUnit(lessons, courseKnowledge);
      const unitContextItems = getCourseKnowledgeItemsForUnit(lessons, courseKnowledge, { includeSupport: true });
      const unitRelations = getKnowledgeRelationsForUnit(unitContextItems, relations);
      const currentFingerprint = ReviewPackageGenerator.calculateFingerprint(
        unitId,
        lessons,
        unitCourseItems,
        unitRelations
      );
      if (currentPkg.sourceKnowledgeFingerprint !== currentFingerprint) {
        currentPkg = {
          ...currentPkg,
          status: "stale",
          updatedAt: new Date().toISOString()
        };
        const writeRepo = getCourseWriteRepository();
        await writeRepo.saveReviewPackage(courseId, currentPkg);
      }
    }

    res.json({
      status: currentPkg.status,
      reviewPackage: currentPkg
    });
  } catch (error: any) {
    console.error("Error en GET review package:", error);
    res.status(500).json({ error: error.message || "Error al obtener paquete de repaso." });
  }
}

// -------------------------------------------------------------
// 3. POST /units/:unitId/review/package/generate
// -------------------------------------------------------------
async function handleGenerateReviewPackage(req: Request, res: Response): Promise<void> {
  const { unitId } = req.params;
  const courseId = await resolveCourseId(req);
  if (!courseId) {
    res.status(404).json({ error: `Unidad con ID '${unitId}' no encontrada.` });
    return;
  }

  try {
    const result = await CourseMutex.run(courseId, async () => {
      const repo = getCourseRepository();
      const writeRepo = getCourseWriteRepository();

      const [units, lessons, courseKnowledge, relations] = await Promise.all([
        repo.getUnits(courseId),
        repo.getLessons(courseId, unitId),
        repo.getCourseKnowledge(courseId),
        repo.getKnowledgeRelations(courseId)
      ]);

      const unit = units.find(u => u.id === unitId);
      if (!unit) {
        throw new Error(`Unidad con ID '${unitId}' no encontrada.`);
      }

      const lessonStudyPackages: StudyPackage[] = [];
      for (const lesson of lessons) {
        const pkg = await repo.getStudyPackage(courseId, lesson.id);
        if (pkg && pkg.status === "ready") {
          lessonStudyPackages.push(pkg);
        }
      }

      const generatedPackage = await ReviewPackageGenerator.generateUnitReviewPackage(
        courseId,
        unit,
        lessons,
        courseKnowledge,
        relations,
        lessonStudyPackages
      );

      await writeRepo.saveReviewPackage(courseId, generatedPackage);

      // Reiniciar o preparar estado de delivery para la nueva versión del paquete
      if (generatedPackage.status === "ready") {
        const initialDeliveryState: ReviewPackageDeliveryState = {
          packageId: generatedPackage.id,
          courseId,
          scope: "unit",
          unitId,
          sequence: 0,
          deliveredActivityIds: [],
          activityExposureCount: {},
          knowledgeExposureCount: {},
          updatedAt: new Date().toISOString()
        };
        await writeRepo.saveReviewDeliveryState(courseId, initialDeliveryState);
      }

      return generatedPackage;
    });

    if (result.status === "error") {
      res.status(422).json({
        success: false,
        error: result.errorMessage || "No se pudo generar un paquete de repaso válido.",
        reviewPackage: result
      });
      return;
    }

    res.json({
      success: true,
      reviewPackage: result
    });
  } catch (error: any) {
    console.error("Error en generate review package:", error);
    res.status(500).json({ error: error.message || "Error al generar paquete de repaso." });
  }
}

// -------------------------------------------------------------
// 4. POST /units/:unitId/review/session
// -------------------------------------------------------------
async function handleCreateReviewSession(req: Request, res: Response): Promise<void> {
  const { unitId } = req.params;
  const courseId = await resolveCourseId(req);
  if (!courseId) {
    res.status(404).json({ error: `Unidad con ID '${unitId}' no encontrada.` });
    return;
  }

  try {
    const sessionResponse = await CourseMutex.run(courseId, async () => {
      const repo = getCourseRepository();
      const writeRepo = getCourseWriteRepository();

      const [units, lessons, courseKnowledge, relations, pckg, currentDelivery, outcomes, srsSummary, allStudyPackages] = await Promise.all([
        repo.getUnits(courseId),
        repo.getLessons(courseId, unitId),
        repo.getCourseKnowledge(courseId),
        repo.getKnowledgeRelations(courseId),
        repo.getReviewPackage(courseId, "unit", unitId),
        repo.getReviewDeliveryState(courseId, "unit", unitId),
        repo.getReviewActivityOutcomes(courseId, "unit", unitId),
        repo.getSRSSummary(courseId),
        repo.getStudyPackagesForCourse(courseId)
      ]);

      const unit = units.find(u => u.id === unitId);
      if (!unit) throw new Error("Unidad no encontrada.");
      const lessonIdSet = new Set(lessons.map(lesson => lesson.id));
      const lessonStudyPackages = allStudyPackages.filter(pkg => lessonIdSet.has(pkg.lessonId));

      if (!pckg) {
        throw new Error("No existe un paquete de repaso para esta unidad. Debe generarse primero.");
      }
      if (pckg.status === "stale") {
        throw new Error("El paquete de repaso está obsoleto (stale). Debe regenerarse.");
      }
      if (pckg.status === "error") {
        throw new Error("El paquete de repaso contiene errores. Debe regenerarse.");
      }

      let deliveryState: ReviewPackageDeliveryState = currentDelivery
        ? JSON.parse(JSON.stringify(currentDelivery))
        : {
            packageId: pckg.id,
            courseId,
            scope: "unit",
            unitId,
            sequence: 0,
            deliveredActivityIds: [],
            activityExposureCount: {},
            knowledgeExposureCount: {},
            updatedAt: new Date().toISOString()
          };

      // Si el delivery correspondía a un paquete anterior, resetear
      if (deliveryState.packageId !== pckg.id) {
        deliveryState = {
          packageId: pckg.id,
          courseId,
          scope: "unit",
          unitId,
          sequence: 0,
          deliveredActivityIds: [],
          activityExposureCount: {},
          knowledgeExposureCount: {},
          updatedAt: new Date().toISOString()
        };
      }

      const masterySummary = calculateUnitMasterySummary(
        courseId,
        unit,
        lessons,
        courseKnowledge,
        relations,
        pckg,
        outcomes,
        lessonStudyPackages
      );

      deliveryState.sequence += 1;

      const unitLessonIds = new Set(lessons.map(lesson => lesson.id));
      const dueConceptIds = new Set(
        srsSummary.items
          .filter(item => item.status === "new" || item.status === "due")
          .map(item => item.courseKnowledgeItemId)
      );
      const priorityCourseKnowledgeItemIds = new Set(
        (courseKnowledge?.items || [])
          .filter(item => dueConceptIds.has(item.id) && item.evidence.some(evidence => unitLessonIds.has(evidence.lessonId)))
          .map(item => item.id)
      );

      const { selectedActivities, selectedCourseKnowledgeItemIds, uncoveredCourseKnowledgeItemIds } =
        selectReviewSessionActivities(pckg, deliveryState, masterySummary, 5, priorityCourseKnowledgeItemIds);

      if (selectedActivities.length === 0) {
        throw new Error("El paquete de repaso no contiene actividades disponibles.");
      }

      // Actualizar estado de entrega
      selectedActivities.forEach(act => {
        if (!deliveryState.deliveredActivityIds.includes(act.id)) {
          deliveryState.deliveredActivityIds.push(act.id);
        }
        deliveryState.activityExposureCount[act.id] = (deliveryState.activityExposureCount[act.id] || 0) + 1;
        act.courseKnowledgeItemIds.forEach(kId => {
          deliveryState.knowledgeExposureCount[kId] = (deliveryState.knowledgeExposureCount[kId] || 0) + 1;
        });
      });

      deliveryState.lastSessionAt = new Date().toISOString();
      deliveryState.updatedAt = new Date().toISOString();

      const newSession: ReviewSession = {
        id: `rev-session-${unitId}-${deliveryState.sequence}-${Date.now()}`,
        courseId,
        scope: "unit",
        unitId,
        packageId: pckg.id,
        sequence: deliveryState.sequence,
        activityIds: selectedActivities.map(a => a.id),
        selectedCourseKnowledgeItemIds,
        uncoveredCourseKnowledgeItemIds,
        createdAt: new Date().toISOString()
      };

      await Promise.all([
        writeRepo.saveReviewSession(courseId, newSession),
        writeRepo.saveReviewDeliveryState(courseId, deliveryState)
      ]);

      return {
        session: newSession,
        deliveryState,
        reviewPackage: pckg
      };
    });

    res.json(sessionResponse);
  } catch (error: any) {
    console.error("Error en create review session:", error);
    res.status(500).json({ error: error.message || "Error al crear la sesión de repaso." });
  }
}

// -------------------------------------------------------------
// 5. POST /units/:unitId/review/outcomes
// -------------------------------------------------------------
async function handleSaveReviewOutcome(req: Request, res: Response): Promise<void> {
  const { unitId } = req.params;
  const courseId = await resolveCourseId(req);
  if (!courseId) {
    res.status(404).json({ error: `Unidad con ID '${unitId}' no encontrada.` });
    return;
  }

  const {
    idempotencyKey,
    packageId,
    sessionId,
    activityId,
    kind,
    evalLevel,
    courseKnowledgeItemIds,
    lessonIds,
    relationIds,
    score,
    status
  } = req.body;

  if (!idempotencyKey || typeof idempotencyKey !== "string") {
    res.status(400).json({ error: "Campo obligatorio 'idempotencyKey' ausente o inválido." });
    return;
  }
  if (!packageId || !sessionId || !activityId || !kind || !evalLevel) {
    res.status(400).json({ error: "Faltan campos obligatorios en el outcome de repaso." });
    return;
  }
  if (typeof score !== "number" || score < 0 || score > 1) {
    res.status(400).json({ error: "El score debe ser un número entre 0 y 1." });
    return;
  }

  try {
    const result = await CourseMutex.run(courseId, async () => {
      const repo = getCourseRepository();
      const writeRepo = getCourseWriteRepository();

      const [units, lessons, courseKnowledge, relations, pckg, allStudyPackages] = await Promise.all([
        repo.getUnits(courseId),
        repo.getLessons(courseId, unitId),
        repo.getCourseKnowledge(courseId),
        repo.getKnowledgeRelations(courseId),
        repo.getReviewPackage(courseId, "unit", unitId),
        repo.getStudyPackagesForCourse(courseId)
      ]);

      const unit = units.find(u => u.id === unitId);
      if (!unit) throw new Error("Unidad no encontrada.");
      const lessonIdSet = new Set(lessons.map(lesson => lesson.id));
      const lessonStudyPackages = allStudyPackages.filter(pkg => lessonIdSet.has(pkg.lessonId));

      if (!pckg || pckg.id !== packageId) {
        throw new Error("El paquete indicado no coincide con el paquete activo de la unidad.");
      }

      const activity = pckg.activities.find(a => a.id === activityId);
      if (!activity) {
        throw new Error(`La actividad '${activityId}' no pertenece al paquete de repaso.`);
      }

      const outcomeToSave: ReviewActivityOutcome = {
        idempotencyKey,
        courseId,
        scope: "unit",
        unitId,
        packageId,
        sessionId,
        activityId,
        kind: activity.kind,
        evalLevel: activity.evalLevel,
        courseKnowledgeItemIds: activity.courseKnowledgeItemIds,
        lessonIds: activity.lessonIds,
        relationIds: activity.relationIds,
        score,
        status: status === "abandoned" ? "abandoned" : "completed",
        occurredAt: new Date().toISOString()
      };

      const atomicRes = await writeRepo.submitReviewActivityOutcomeAtomic(
        courseId,
        outcomeToSave,
        req.body.gamification,
        (req.query.profileId as string) || "default-profile"
      );

      let masterySummary: UnitMasterySummary | undefined;
      try {
        const allOutcomes = await repo.getReviewActivityOutcomes(courseId, "unit", unitId);
        masterySummary = calculateUnitMasterySummary(
          courseId,
          unit,
          lessons,
          courseKnowledge,
          relations,
          pckg,
          allOutcomes,
          lessonStudyPackages
        );
      } catch (masteryError) {
        console.error("Outcome de repaso guardado; no se pudo hidratar el dominio de unidad:", masteryError);
      }

      return {
        success: true,
        savedOutcome: atomicRes.savedOutcome,
        masterySummary,
        srsSummary: atomicRes.srsSummary,
        gamificationState: atomicRes.gamificationState,
        status: atomicRes.status
      };
    });

    res.json(result);
  } catch (error: any) {
    console.error("Error en save review outcome:", error);
    if (error.message && error.message.includes("Conflicto de idempotencia")) {
      res.status(409).json({ error: error.message });
      return;
    }
    res.status(500).json({ error: error.message || "Error al guardar el outcome de repaso." });
  }
}

// -------------------------------------------------------------
// 6. GET /units/:unitId/review/mastery
// -------------------------------------------------------------
async function handleGetUnitMastery(req: Request, res: Response): Promise<void> {
  try {
    const { unitId } = req.params;
    const courseId = await resolveCourseId(req);
    if (!courseId) {
      res.status(404).json({ error: `Unidad con ID '${unitId}' no encontrada.` });
      return;
    }

    const repo = getCourseRepository();
    const [units, lessons, courseKnowledge, relations, pckg, outcomes, allStudyPackages] = await Promise.all([
      repo.getUnits(courseId),
      repo.getLessons(courseId, unitId),
      repo.getCourseKnowledge(courseId),
      repo.getKnowledgeRelations(courseId),
      repo.getReviewPackage(courseId, "unit", unitId),
      repo.getReviewActivityOutcomes(courseId, "unit", unitId),
      repo.getStudyPackagesForCourse(courseId)
    ]);

    const unit = units.find(u => u.id === unitId);
    if (!unit) {
      res.status(404).json({ error: "Unidad no encontrada." });
      return;
    }
    const lessonIdSet = new Set(lessons.map(lesson => lesson.id));
    const lessonStudyPackages = allStudyPackages.filter(pkg => lessonIdSet.has(pkg.lessonId));

    const masterySummary = calculateUnitMasterySummary(
      courseId,
      unit,
      lessons,
      courseKnowledge,
      relations,
      pckg,
      outcomes,
      lessonStudyPackages
    );

    res.json(masterySummary);
  } catch (error: any) {
    console.error("Error en get unit mastery:", error);
    res.status(500).json({ error: error.message || "Error al obtener dominio de unidad." });
  }
}

// -------------------------------------------------------------
// 7. GET /units/:unitId/review/workspace o /courses/:courseId/units/:unitId/review/workspace
// Devuelve en UNA sola llamada atómica todo el espacio de estudio de la unidad
// -------------------------------------------------------------
async function handleGetReviewWorkspace(req: Request, res: Response): Promise<void> {
  try {
    const { unitId } = req.params;
    const courseId = await resolveCourseId(req);
    if (!courseId) {
      res.status(404).json({ error: `Unidad con ID '${unitId}' no encontrada.` });
      return;
    }

    const repo = getCourseRepository();
    const [units, lessons, courseKnowledge, relations, existingPkg, deliveryState, sessions, outcomes, allStudyPackages] = await Promise.all([
      repo.getUnits(courseId),
      repo.getLessons(courseId, unitId),
      repo.getCourseKnowledge(courseId),
      repo.getKnowledgeRelations(courseId),
      repo.getReviewPackage(courseId, "unit", unitId),
      repo.getReviewDeliveryState(courseId, "unit", unitId),
      repo.getReviewSessions(courseId, "unit", unitId),
      repo.getReviewActivityOutcomes(courseId, "unit", unitId),
      repo.getStudyPackagesForCourse(courseId)
    ]);

    const unit = units.find(u => u.id === unitId);
    if (!unit) {
      res.status(404).json({ error: `Unidad con ID '${unitId}' no encontrada en el curso.` });
      return;
    }
    const lessonIdSet = new Set(lessons.map(lesson => lesson.id));
    const lessonStudyPackages = allStudyPackages.filter(pkg => lessonIdSet.has(pkg.lessonId));

    // Verificar si el paquete existe y si está stale por cambio en lecciones/conceptos/relaciones
    let currentPkg = existingPkg;
    if (currentPkg && currentPkg.status === "ready") {
      const essentialCourseKnowledge = courseKnowledge
        ? filterCourseKnowledgeToEssential(courseKnowledge, lessonStudyPackages, lessonIdSet)
        : undefined;
      const unitCourseItems = getCourseKnowledgeItemsForUnit(lessons, essentialCourseKnowledge);
      const unitContextItems = getCourseKnowledgeItemsForUnit(lessons, courseKnowledge, { includeSupport: true });
      const unitRelations = getKnowledgeRelationsForUnit(unitContextItems, relations);
      const currentFingerprint = ReviewPackageGenerator.calculateFingerprint(
        unitId,
        lessons,
        unitCourseItems,
        unitRelations
      );
      if (
        currentPkg.sourceKnowledgeFingerprint !== currentFingerprint ||
        currentPkg.generatorVersion !== REVIEW_GENERATOR_VERSION
      ) {
        currentPkg = {
          ...currentPkg,
          status: "stale",
          updatedAt: new Date().toISOString()
        };
        const writeRepo = getCourseWriteRepository();
        await writeRepo.saveReviewPackage(courseId, currentPkg);
      }
    }

    const masterySummary = calculateUnitMasterySummary(
      courseId,
      unit,
      lessons,
      courseKnowledge,
      relations,
      currentPkg,
      outcomes,
      lessonStudyPackages
    );

    // Obtener la última sesión compatible con el paquete actual si existe
    let latestSession: ReviewSession | null = null;
    if (currentPkg && currentPkg.status === "ready") {
      const packageActIds = new Set(currentPkg.activities.map(a => a.id));
      const compatibleSessions = sessions.filter(s => {
        if (s.packageId !== currentPkg!.id) return false;
        if (!Array.isArray(s.activityIds) || s.activityIds.length === 0) return false;
        return s.activityIds.every(id => packageActIds.has(id));
      });
      if (compatibleSessions.length > 0) {
        latestSession = compatibleSessions[compatibleSessions.length - 1];
      }
    }

    res.json({
      unitId,
      courseId,
      status: masterySummary.status,
      hasPackage: Boolean(currentPkg && currentPkg.status === "ready"),
      packageStatus: currentPkg ? currentPkg.status : "missing",
      reviewPackage: currentPkg || null,
      courseKnowledge: courseKnowledge || null,
      deliveryState: deliveryState || null,
      latestSession,
      masterySummary,
      recentOutcomes: outcomes.slice(-20)
    });
  } catch (error: any) {
    console.error("Error en GET review workspace:", error);
    res.status(500).json({ error: error.message || "Error al obtener espacio de trabajo de repaso de unidad." });
  }
}

// Registro de rutas (admiten tanto con prefijo /courses/:courseId como directo /units/:unitId)
router.get("/units/:unitId/review/workspace", handleGetReviewWorkspace);
router.get("/courses/:courseId/units/:unitId/review/workspace", handleGetReviewWorkspace);

router.get("/units/:unitId/review/status", handleGetReviewStatus);
router.get("/courses/:courseId/units/:unitId/review/status", handleGetReviewStatus);

router.get("/units/:unitId/review/package", handleGetReviewPackage);
router.get("/courses/:courseId/units/:unitId/review/package", handleGetReviewPackage);

router.post("/units/:unitId/review/package/generate", handleGenerateReviewPackage);
router.post("/courses/:courseId/units/:unitId/review/package/generate", handleGenerateReviewPackage);

router.post("/units/:unitId/review/session", handleCreateReviewSession);
router.post("/courses/:courseId/units/:unitId/review/session", handleCreateReviewSession);

router.post("/units/:unitId/review/outcomes", handleSaveReviewOutcome);
router.post("/courses/:courseId/units/:unitId/review/outcomes", handleSaveReviewOutcome);

router.get("/units/:unitId/review/mastery", handleGetUnitMastery);
router.get("/courses/:courseId/units/:unitId/review/mastery", handleGetUnitMastery);

export default router;
