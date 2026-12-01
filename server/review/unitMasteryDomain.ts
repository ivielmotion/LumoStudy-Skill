import {
  CourseUnit,
  Lesson,
  CourseKnowledge,
  CourseKnowledgeItem,
  KnowledgeRelation,
  ReviewPackage,
  ReviewActivityOutcome,
  UnitMasterySummary,
  UnitLessonMasteryDetail,
  ReviewMasteryStatus,
  StudyPackage
} from "../../src/types";
import { isMasteryKnowledgeType } from "../knowledge/knowledgeRoles";
import { filterCourseKnowledgeToEssential } from "../study/learningDesignScope";

/**
 * Configuración centralizada para la evaluación del dominio de unidad.
 * Centraliza los umbrales pedagógicos sin números mágicos dispersos.
 */
export const REVIEW_MASTERY_CONFIG = {
  MIN_OVERALL_SCORE: 0.70,
  MIN_CONNECTION_SCORE: 0.70,
  MIN_APPLICATION_SCORE: 0.70,
  MIN_CRITICAL_ITEM_SCORE: 0.70,
  MIN_IMPORTANT_COVERAGE_RATIO: 1.00, // 100% de conceptos críticos y altos evaluados
  MIN_APPLICATION_ACTIVITIES_COMPLETED: 1,
  MIN_CONNECTION_ACTIVITIES_COMPLETED_MULTI_LESSON: 1
} as const;

/**
 * Extrae los CourseKnowledgeItems respaldados por las lecciones de la unidad.
 * Reúne conceptos de la memoria del curso o de las lecciones directamente como respaldo,
 * eliminando duplicados de forma estable y preservando evidencias multi-lección.
 */
export function getCourseKnowledgeItemsForUnit(
  unitLessons: Lesson[],
  courseKnowledge?: CourseKnowledge,
  options: { includeSupport?: boolean } = {}
): CourseKnowledgeItem[] {
  const lessonIdsSet = new Set(unitLessons.map(l => l.id));
  const includeSupport = options.includeSupport === true;
  const keepItem = (item: CourseKnowledgeItem) => includeSupport || isMasteryKnowledgeType(item.type);

  if (courseKnowledge && courseKnowledge.items && courseKnowledge.items.length > 0) {
    const matched = courseKnowledge.items.filter(item => {
      if (!keepItem(item)) return false;
      if (!item.evidence || item.evidence.length === 0) return false;
      return item.evidence.some(ev => lessonIdsSet.has(ev.lessonId));
    });

    if (matched.length > 0) {
      return matched;
    }
  }

  // Respaldo determinista: extraer conocimientos directamente desde unitLessons
  const extractedItems: CourseKnowledgeItem[] = [];
  const itemByTermNorm = new Map<string, CourseKnowledgeItem>();

  for (const lesson of unitLessons) {
    const items = (lesson as any).knowledgeItems || [];
    for (const item of items) {
      if (!includeSupport && !isMasteryKnowledgeType(item.type)) continue;
      const termRaw = item.term || item.title || "";
      const termNorm = termRaw.trim().toLowerCase();
      if (!termNorm) continue;

      const existing = itemByTermNorm.get(termNorm);
      if (existing) {
        // Acumular evidencia de esta lección si no existe ya
        if (!existing.evidence.some(ev => ev.lessonId === lesson.id)) {
          existing.evidence.push({
            lessonId: lesson.id,
            lessonKnowledgeItemId: item.id || `ki-${lesson.id}-${existing.evidence.length + 1}`,
            sourceRefs: item.sourceQuote ? [item.sourceQuote] : [],
            sourceQuote: item.sourceQuote || ""
          });
        }
        continue;
      }

      const importance =
        item.importance === "critical" || item.importance === "alta"
          ? "critical"
          : item.importance === "high"
          ? "high"
          : item.importance === "medium" || item.importance === "media"
          ? "medium"
          : "low";

      const newItem: CourseKnowledgeItem = {
        id: item.id || `cki-${lesson.id}-${extractedItems.length + 1}`,
        courseId: (lesson as any).courseId || "course-default",
        title: termRaw,
        explanation: item.definition || item.explanation || "",
        importance,
        type: item.type || item.category || "concept",
        scope: "domain_specific",
        evidence: [
          {
            lessonId: lesson.id,
            lessonKnowledgeItemId: item.id || `ki-${lesson.id}-1`,
            sourceRefs: item.sourceQuote ? [item.sourceQuote] : [],
            sourceQuote: item.sourceQuote || ""
          }
        ]
      };

      itemByTermNorm.set(termNorm, newItem);
      extractedItems.push(newItem);
    }
  }

  return extractedItems;
}

/**
 * Extrae las relaciones internas de la unidad (donde origen y destino pertenezcan a la unidad).
 */
export function getKnowledgeRelationsForUnit(
  unitCourseKnowledgeItems: CourseKnowledgeItem[],
  allRelations: KnowledgeRelation[]
): KnowledgeRelation[] {
  const unitItemIds = new Set(unitCourseKnowledgeItems.map(k => k.id));
  return allRelations.filter(
    r => unitItemIds.has(r.sourceItemId) && unitItemIds.has(r.targetItemId)
  );
}

/**
 * Calcula deterministamente el resumen de dominio de una unidad.
 */
export function calculateUnitMasterySummary(
  courseId: string,
  unit: CourseUnit,
  unitLessons: Lesson[],
  courseKnowledge: CourseKnowledge | undefined,
  relations: KnowledgeRelation[],
  reviewPackage: ReviewPackage | undefined,
  outcomes: ReviewActivityOutcome[],
  lessonStudyPackages: StudyPackage[] = []
): UnitMasterySummary {
  const lessonIds = new Set(unitLessons.map(lesson => lesson.id));
  const essentialCourseKnowledge = courseKnowledge
    ? filterCourseKnowledgeToEssential(courseKnowledge, lessonStudyPackages, lessonIds)
    : undefined;
  const unitCourseItems = getCourseKnowledgeItemsForUnit(unitLessons, essentialCourseKnowledge);
  const totalCourseKnowledgeCount = unitCourseItems.length;

  // Filtrar outcomes relevantes para esta unidad
  const unitOutcomes = outcomes.filter(
    o => o.courseId === courseId && o.scope === "unit" && o.unitId === unit.id && o.status === "completed"
  );

  const outcomesCount = unitOutcomes.length;
  const sessionsCount = new Set(unitOutcomes.map(o => o.sessionId)).size;
  const lastReviewedAt = unitOutcomes.length > 0
    ? unitOutcomes.map(o => o.occurredAt).sort().reverse()[0]
    : undefined;

  // Si la unidad no tiene lecciones preparadas o carece de conocimientos acumulados
  if (unitLessons.length === 0 || totalCourseKnowledgeCount === 0 || !reviewPackage || reviewPackage.status === "error") {
    return {
      unitId: unit.id,
      unitTitle: unit.title,
      courseId,
      status: "not_ready",
      statusReason: "Faltan lecciones o conocimientos preparados en la unidad.",
      totalCourseKnowledgeCount,
      evaluatedCourseKnowledgeCount: 0,
      importantCoverageRatio: 0,
      overallScoreAverage: 0,
      recallScoreAverage: 0,
      connectionScoreAverage: 0,
      applicationScoreAverage: 0,
      completedRecallCount: 0,
      completedConnectionCount: 0,
      completedApplicationCount: 0,
      lessons: unitLessons.map(l => ({
        lessonId: l.id,
        lessonTitle: l.title,
        totalKnowledgeCount: 0,
        evaluatedKnowledgeCount: 0,
        scoreAverage: 0,
        isWeak: false
      })),
      weakCourseKnowledgeItemIds: [],
      weakCourseKnowledgeTitles: [],
      unassessedCriticalItemIds: [],
      sessionsCount,
      outcomesCount,
      lastReviewedAt
    };
  }

  // Agrupar evaluaciones por CourseKnowledgeItem
  const itemScoresMap = new Map<string, number[]>();
  // Agrupar evaluaciones por Lección
  const lessonScoresMap = new Map<string, number[]>();
  const lessonEvaluatedItemsMap = new Map<string, Set<string>>();

  unitLessons.forEach(l => {
    lessonScoresMap.set(l.id, []);
    lessonEvaluatedItemsMap.set(l.id, new Set<string>());
  });

  let recallScores: number[] = [];
  let connectionScores: number[] = [];
  let applicationScores: number[] = [];
  let allScores: number[] = [];

  unitOutcomes.forEach(out => {
    allScores.push(out.score);
    if (out.evalLevel === "recall") recallScores.push(out.score);
    if (out.evalLevel === "connection") connectionScores.push(out.score);
    if (out.evalLevel === "application") applicationScores.push(out.score);

    (out.courseKnowledgeItemIds || []).forEach(kId => {
      if (!itemScoresMap.has(kId)) itemScoresMap.set(kId, []);
      itemScoresMap.get(kId)!.push(out.score);
    });

    (out.lessonIds || []).forEach(lId => {
      if (lessonScoresMap.has(lId)) {
        lessonScoresMap.get(lId)!.push(out.score);
      }
      if (lessonEvaluatedItemsMap.has(lId)) {
        (out.courseKnowledgeItemIds || []).forEach(kId => lessonEvaluatedItemsMap.get(lId)!.add(kId));
      }
    });
  });

  const avg = (arr: number[]) => (arr.length > 0 ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);

  const overallScoreAverage = avg(allScores);
  const recallScoreAverage = avg(recallScores);
  const connectionScoreAverage = avg(connectionScores);
  const applicationScoreAverage = avg(applicationScores);

  const completedRecallCount = recallScores.length;
  const completedConnectionCount = connectionScores.length;
  const completedApplicationCount = applicationScores.length;

  const evaluatedItemIds = new Set(itemScoresMap.keys());
  const evaluatedCourseKnowledgeCount = evaluatedItemIds.size;

  // Identificar items críticos y altos
  const criticalItems = unitCourseItems.filter(k => k.importance === "critical");
  const highItems = unitCourseItems.filter(k => k.importance === "high");
  const importantItems = [...criticalItems, ...highItems];

  const evaluatedImportantCount = importantItems.filter(k => evaluatedItemIds.has(k.id)).length;
  const importantCoverageRatio = importantItems.length > 0
    ? evaluatedImportantCount / importantItems.length
    : 1.0;

  // Conceptos débiles y críticos sin evaluar
  const weakCourseKnowledgeItemIds: string[] = [];
  const weakCourseKnowledgeTitles: string[] = [];
  const unassessedCriticalItemIds: string[] = [];

  unitCourseItems.forEach(item => {
    const scores = itemScoresMap.get(item.id);
    if (!scores || scores.length === 0) {
      if (item.importance === "critical") {
        unassessedCriticalItemIds.push(item.id);
      }
    } else {
      const itemAvg = avg(scores);
      if (itemAvg < REVIEW_MASTERY_CONFIG.MIN_CRITICAL_ITEM_SCORE && (item.importance === "critical" || item.importance === "high")) {
        weakCourseKnowledgeItemIds.push(item.id);
        weakCourseKnowledgeTitles.push(item.title);
      }
    }
  });

  // Resumen por lección
  const lessonsMastery: UnitLessonMasteryDetail[] = unitLessons.map(lesson => {
    const lessonItems = unitCourseItems.filter(k => k.evidence?.some(ev => ev.lessonId === lesson.id));
    const scores = lessonScoresMap.get(lesson.id) || [];
    const lessonAvg = avg(scores);
    const evaluatedCount = lessonEvaluatedItemsMap.get(lesson.id)?.size || 0;
    const isWeak = (scores.length > 0 && lessonAvg < REVIEW_MASTERY_CONFIG.MIN_OVERALL_SCORE) || (scores.length === 0 && outcomesCount > 0);

    return {
      lessonId: lesson.id,
      lessonTitle: lesson.title,
      totalKnowledgeCount: lessonItems.length,
      evaluatedKnowledgeCount: evaluatedCount,
      scoreAverage: lessonAvg,
      isWeak
    };
  });

  // Determinar estado de dominio
  let status: ReviewMasteryStatus = "not_ready";
  let statusReason = "";

  if (outcomesCount === 0) {
    status = "ready_for_review";
    statusReason = "Unidad lista para iniciar el repaso pedagógico.";
  } else {
    // Evaluar reglas de dominio
    const hasFullImportantCoverage = importantCoverageRatio >= REVIEW_MASTERY_CONFIG.MIN_IMPORTANT_COVERAGE_RATIO;
    const allLessonsAssessed = lessonsMastery.every(l => l.evaluatedKnowledgeCount > 0);
    const noWeakLessons = lessonsMastery.every(l => !l.isWeak);
    const noUnassessedCritical = unassessedCriticalItemIds.length === 0;
    const noWeakCritical = weakCourseKnowledgeItemIds.length === 0;
    const overallScoreValid = overallScoreAverage >= REVIEW_MASTERY_CONFIG.MIN_OVERALL_SCORE;
    const applicationCompleted = completedApplicationCount >= REVIEW_MASTERY_CONFIG.MIN_APPLICATION_ACTIVITIES_COMPLETED && applicationScoreAverage >= REVIEW_MASTERY_CONFIG.MIN_APPLICATION_SCORE;
    
    const isMultiLesson = unitLessons.length >= 2;
    const connectionCompleted = isMultiLesson
      ? (completedConnectionCount >= REVIEW_MASTERY_CONFIG.MIN_CONNECTION_ACTIVITIES_COMPLETED_MULTI_LESSON && connectionScoreAverage >= REVIEW_MASTERY_CONFIG.MIN_CONNECTION_SCORE)
      : true; // Para 1 sola lección no se exige conexión entre lecciones

    const isMastered =
      hasFullImportantCoverage &&
      allLessonsAssessed &&
      noWeakLessons &&
      noUnassessedCritical &&
      noWeakCritical &&
      overallScoreValid &&
      applicationCompleted &&
      connectionCompleted;

    if (isMastered) {
      status = "mastered";
      statusReason = "Dominio completo demostrado en todos los conceptos, lecciones y niveles evaluados.";
    } else {
      // Diferenciar entre 'in_progress' y 'needs_reinforcement'
      const hasWeaknesses = weakCourseKnowledgeItemIds.length > 0 || lessonsMastery.some(l => l.isWeak && l.evaluatedKnowledgeCount > 0) || overallScoreAverage < REVIEW_MASTERY_CONFIG.MIN_OVERALL_SCORE;
      if (hasWeaknesses && outcomesCount >= 3) {
        status = "needs_reinforcement";
        statusReason = "Existen conceptos importantes o lecciones con rendimiento inferior al 70%.";
      } else {
        status = "in_progress";
        statusReason = "Repaso en progreso. Se requieren más rondas para cubrir todas las lecciones y niveles.";
      }
    }
  }

  return {
    unitId: unit.id,
    unitTitle: unit.title,
    courseId,
    status,
    statusReason,
    totalCourseKnowledgeCount,
    evaluatedCourseKnowledgeCount,
    importantCoverageRatio,
    overallScoreAverage,
    recallScoreAverage,
    connectionScoreAverage,
    applicationScoreAverage,
    completedRecallCount,
    completedConnectionCount,
    completedApplicationCount,
    lessons: lessonsMastery,
    weakCourseKnowledgeItemIds,
    weakCourseKnowledgeTitles,
    unassessedCriticalItemIds,
    sessionsCount,
    outcomesCount,
    lastReviewedAt
  };
}
