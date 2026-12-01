import { 
  Course,
  CourseUnit,
  Lesson,
  CourseKnowledge, 
  CourseKnowledgeItem, 
  StudyActivityOutcome, 
  LessonToCourseKnowledgeMap, 
  KnowledgeMasterySnapshot, 
  PracticeDomainProjection,
  CoursePracticeAggregate,
  LessonPracticeAggregate,
  UnitPracticeAggregate,
  PracticeAggregateMetrics
} from "../../src/types";
import type { KnowledgeRelation } from "../../src/types";
import { getMasteryKnowledgeItems, isSupportKnowledgeType } from "../knowledge/knowledgeRoles";
import { mapOutcomeToCourseKnowledgeItemIds } from "./srsDomain";
import { isEvaluativeStudyActivityKind } from "./studyActivityPolicy";

/**
 * Valida un outcome de actividad en runtime.
 */
export function validateStudyActivityOutcome(
  outcome: StudyActivityOutcome,
  expectedCourseId?: string
): void {
  // Validar strings no vacíos
  const stringFields: (keyof StudyActivityOutcome)[] = [
    "idempotencyKey", 
    "courseId", 
    "lessonId", 
    "packageId", 
    "sessionId", 
    "activityId", 
    "occurredAt"
  ];
  stringFields.forEach((field) => {
    const val = outcome[field];
    if (typeof val !== "string" || val.trim() === "") {
      throw new Error(`El campo '${field}' debe ser un string no vacío.`);
    }
  });

  // Validar kind
  const validKinds = ["flashcard", "quiz", "match", "speed", "cloze"];
  if (!validKinds.includes(outcome.kind)) {
    throw new Error(`El campo 'kind' de valor '${outcome.kind}' es inválido.`);
  }

  // Validar status
  const validStatuses = ["completed", "abandoned"];
  if (!validStatuses.includes(outcome.status)) {
    throw new Error(`El campo 'status' de valor '${outcome.status}' es inválido.`);
  }

  // Validar lessonKnowledgeItemIds
  if (!Array.isArray(outcome.lessonKnowledgeItemIds) || outcome.lessonKnowledgeItemIds.length === 0) {
    throw new Error(`El campo 'lessonKnowledgeItemIds' debe ser un arreglo no vacío.`);
  }
  outcome.lessonKnowledgeItemIds.forEach((id) => {
    if (typeof id !== "string" || id.trim() === "") {
      throw new Error("El arreglo 'lessonKnowledgeItemIds' contiene elementos vacíos o inválidos.");
    }
  });

  // Validar score en [0, 1] y número finito
  const score = outcome.score;
  if (typeof score !== "number" || !Number.isFinite(score) || score < 0 || score > 1) {
    throw new Error(`El campo 'score' con valor '${score}' no es un número finito en [0, 1].`);
  }

  // Validar coincidencia de courseId
  if (expectedCourseId && outcome.courseId !== expectedCourseId) {
    throw new Error(`Coincidencia de courseId inválida. Esperado: ${expectedCourseId}, Obtenido: ${outcome.courseId}`);
  }
}

/**
 * Construye un mapa determinista de mapeo entre IDs de conocimiento de lección
 * y sus correspondientes IDs de conocimiento de curso.
 */
export function buildLessonToCourseKnowledgeMap(
  courseKnowledge: CourseKnowledge
): LessonToCourseKnowledgeMap {
  const tempMap: Record<string, Record<string, string[]>> = {};

  courseKnowledge.items.forEach((item) => {
    item.evidence.forEach((ev) => {
      const lessonId = ev.lessonId;
      const lessonKey = ev.lessonKnowledgeItemId;
      if (!lessonId || !lessonKey) {
        console.warn(`Evidencia en curso ${courseKnowledge.courseId} contiene lessonId o lessonKnowledgeItemId vacío.`);
        return;
      }
      if (!tempMap[lessonId]) {
        tempMap[lessonId] = {};
      }
      if (!tempMap[lessonId][lessonKey]) {
        tempMap[lessonId][lessonKey] = [];
      }
      if (!tempMap[lessonId][lessonKey].includes(item.id)) {
        tempMap[lessonId][lessonKey].push(item.id);
      }
    });
  });

  const sortedMap: LessonToCourseKnowledgeMap = {};
  const sortedLessonIds = Object.keys(tempMap).sort();

  sortedLessonIds.forEach((lessonId) => {
    sortedMap[lessonId] = {};
    const sortedLessonKeys = Object.keys(tempMap[lessonId]).sort();

    sortedLessonKeys.forEach((lessonKey) => {
      sortedMap[lessonId][lessonKey] = [...tempMap[lessonId][lessonKey]].sort();
    });
  });

  return sortedMap;
}

/**
 * Proyecta los resultados de prácticas (outcomes) en un resumen de dominio por concepto
 * de forma pura, determinista y sin mutaciones.
 */
export function projectPracticeToMastery(
  courseKnowledge: CourseKnowledge,
  outcomes: StudyActivityOutcome[],
  relations: KnowledgeRelation[] = []
): PracticeDomainProjection {
  const courseId = courseKnowledge.courseId;
  const lessonToCourseMap = buildLessonToCourseKnowledgeMap(courseKnowledge);

  const ignoredDuplicateOutcomeKeysSet = new Set<string>();
  const processedKeys = new Set<string>();
  const orphanedLessonKnowledgeItemIdsSet = new Set<string>();

  // Agrupación de estadísticas por CourseKnowledgeItem
  // Inicializar acumuladores para TODOS los CourseKnowledgeItem del curso
  const masteryStats: Record<string, {
    attempts: number;
    completions: number;
    totalScore: number;
    lastPracticedAt?: string;
  }> = {};

  getMasteryKnowledgeItems(courseKnowledge.items).forEach((item) => {
    masteryStats[item.id] = {
      attempts: 0,
      completions: 0,
      totalScore: 0,
      lastPracticedAt: undefined
    };
  });

  // 1. Validar en runtime cada outcome antes de ordenar/procesar
  outcomes.forEach((outcome) => {
    validateStudyActivityOutcome(outcome, courseId);
  });

  // Las flashcards son aprendizaje guiado. No deben crear intentos, notas ni
  // debilidad en el dominio evaluativo del concepto.
  // Copiar y ordenar de forma determinista para estabilidad absoluta de idempotencia
  const sortedOutcomes = [...outcomes].sort((a, b) => {
    const keyComp = a.idempotencyKey.localeCompare(b.idempotencyKey);
    if (keyComp !== 0) return keyComp;
    // En caso de misma clave de idempotencia, priorizar el menor score o fecha para un desempate estable
    const scoreComp = a.score - b.score;
    if (scoreComp !== 0) return scoreComp;
    return a.occurredAt.localeCompare(b.occurredAt);
  });

  // Procesar cada outcome de forma idempotente e inmutable
  sortedOutcomes.forEach((outcome) => {
    // Validar idempotencyKey
    if (processedKeys.has(outcome.idempotencyKey)) {
      ignoredDuplicateOutcomeKeysSet.add(outcome.idempotencyKey);
      return;
    }
    processedKeys.add(outcome.idempotencyKey);

    // La flashcard se valida y participa en la auditoría de idempotencia,
    // pero no se proyecta como intento, nota o debilidad.
    if (!isEvaluativeStudyActivityKind(outcome.kind)) return;

    // Determinar mapeo a CourseKnowledgeItem
    const resolvedCourseKIds = mapOutcomeToCourseKnowledgeItemIds(outcome, courseKnowledge, relations);
    if (resolvedCourseKIds.length > 0) {
        resolvedCourseKIds.forEach((courseKId) => {
          const stats = masteryStats[courseKId];
          if (stats) {
            stats.attempts++;
            if (outcome.status === "completed") {
              stats.completions++;
              stats.totalScore += outcome.score;
            }
            // Actualizar la fecha más reciente de forma determinista
            if (!stats.lastPracticedAt || outcome.occurredAt > stats.lastPracticedAt) {
              stats.lastPracticedAt = outcome.occurredAt;
            }
          }
        });
    } else {
      outcome.lessonKnowledgeItemIds.forEach((lessonKId) => {
        orphanedLessonKnowledgeItemIdsSet.add(lessonKId);
      });
    }

    // Si el outcome no tenía IDs o no se mapeó ninguno de ellos
    if (outcome.lessonKnowledgeItemIds.length === 0) {
      // Registrar como huérfano sin ID si corresponde, pero el plan nos pide ids específicos
    }
  });

  // Generar snapshots de maestría para todos los ítems del curso
  const snapshots: KnowledgeMasterySnapshot[] = getMasteryKnowledgeItems(courseKnowledge.items).map((item) => {
    const stats = masteryStats[item.id];
    const completedCount = stats.completions;
    const scoreAverage = completedCount > 0 ? Math.round((stats.totalScore / completedCount) * 10000) / 10000 : 0;
    const isWeak = completedCount === 0 || scoreAverage < 0.7;

    return {
      courseKnowledgeItemId: item.id,
      attemptCount: stats.attempts,
      completedCount,
      scoreAverage,
      lastPracticedAt: stats.lastPracticedAt,
      isWeak
    };
  });

  // Ordenar snapshots alfabéticamente por courseKnowledgeItemId
  snapshots.sort((a, b) => a.courseKnowledgeItemId.localeCompare(b.courseKnowledgeItemId));

  // Ordenar determinísticamente las listas de salida
  const orphanedLessonKnowledgeItemIds = Array.from(orphanedLessonKnowledgeItemIdsSet).sort();
  const ignoredDuplicateOutcomeKeys = Array.from(ignoredDuplicateOutcomeKeysSet).sort();

  return {
    courseId,
    snapshots,
    orphanedLessonKnowledgeItemIds,
    ignoredDuplicateOutcomeKeys
  };
}

/**
 * Agrupa y calcula las métricas de dominio de práctica a través de la jerarquía
 * del curso (curso, unidades y lecciones) de forma inmutable y determinista.
 */
export function aggregatePracticeByHierarchy(
  course: Course,
  units: CourseUnit[],
  lessons: Lesson[],
  courseKnowledge: CourseKnowledge,
  outcomes: StudyActivityOutcome[],
  relations: KnowledgeRelation[] = []
): CoursePracticeAggregate {
  // 1. Validaciones de consistencia
  if (courseKnowledge.courseId !== course.id) {
    throw new Error("El courseId del courseKnowledge no coincide con el del curso.");
  }
  units.forEach((unit) => {
    if (unit.courseId !== course.id) {
      throw new Error(`La unidad '${unit.id}' no pertenece al curso '${course.id}'.`);
    }
  });
  lessons.forEach((lesson) => {
    const parentUnit = units.find((u) => u.id === lesson.unitId);
    if (!parentUnit) {
      throw new Error(`La lección '${lesson.id}' pertenece a una unidad '${lesson.unitId}' no recibida.`);
    }
  });

  // 2. Obtener proyección de maestría a nivel de curso
  const masteryItems = getMasteryKnowledgeItems(courseKnowledge.items);
  const projection = projectPracticeToMastery(courseKnowledge, outcomes, relations);
  const lessonToCourseMap = buildLessonToCourseKnowledgeMap(courseKnowledge);

  // Helper para calcular métricas de una lista de IDs de CourseKnowledgeItem en un conjunto de snapshots locales
  const calculateMetricsForScope = (
    itemIds: string[],
    scopeSnapshots: KnowledgeMasterySnapshot[],
    scopeOutcomes: StudyActivityOutcome[] = []
  ): PracticeAggregateMetrics => {
    const evaluativeScopeOutcomes = scopeOutcomes.filter(outcome =>
      isEvaluativeStudyActivityKind(outcome.kind)
    );
    // Calcular conteo real de actividades evaluadas (completadas, deduplicadas por idempotencyKey)
    const seenOutcomeKeys = new Set<string>();
    let evaluatedActivitiesCount = 0;
    for (const outcome of evaluativeScopeOutcomes) {
      if (seenOutcomeKeys.has(outcome.idempotencyKey)) continue;
      seenOutcomeKeys.add(outcome.idempotencyKey);
      if (outcome.status === "completed") {
        evaluatedActivitiesCount++;
      }
    }

    const totalKnowledgeItemCount = itemIds.length;
    if (totalKnowledgeItemCount === 0) {
      return {
        totalKnowledgeItemCount: 0,
        practicedKnowledgeItemCount: 0,
        attemptCount: 0,
        completedCount: 0,
        evaluatedActivitiesCount,
        outcomesCount: evaluatedActivitiesCount,
        scoreAverage: 0,
        progressRatio: 0,
        weakCourseKnowledgeItemIds: [],
        lastPracticedAt: undefined
      };
    }

    let practicedKnowledgeItemCount = 0;
    let attemptCount = 0;
    let completedCount = 0;
    let weightedScoreSum = 0;
    let lastPracticedAt: string | undefined = undefined;
    const weakCourseKnowledgeItemIds: string[] = [];

    itemIds.forEach((id) => {
      const snap = scopeSnapshots.find(s => s.courseKnowledgeItemId === id) || {
        courseKnowledgeItemId: id,
        attemptCount: 0,
        completedCount: 0,
        scoreAverage: 0,
        isWeak: true
      };
      if (snap.attemptCount > 0) {
        practicedKnowledgeItemCount++;
      }
      attemptCount += snap.attemptCount;
      completedCount += snap.completedCount;
      weightedScoreSum += snap.scoreAverage * snap.completedCount;

      if (snap.isWeak) {
        weakCourseKnowledgeItemIds.push(id);
      }

      if (snap.lastPracticedAt) {
        if (!lastPracticedAt || snap.lastPracticedAt > lastPracticedAt) {
          lastPracticedAt = snap.lastPracticedAt;
        }
      }
    });

    const scoreAverage = completedCount > 0 
      ? Math.round((weightedScoreSum / completedCount) * 10000) / 10000 
      : 0;

    const progressRatio = totalKnowledgeItemCount > 0 
      ? Math.round((practicedKnowledgeItemCount / totalKnowledgeItemCount) * 10000) / 10000 
      : 0;

    weakCourseKnowledgeItemIds.sort();

    return {
      totalKnowledgeItemCount,
      practicedKnowledgeItemCount,
      attemptCount,
      completedCount,
      evaluatedActivitiesCount,
      outcomesCount: evaluatedActivitiesCount,
      scoreAverage,
      progressRatio,
      weakCourseKnowledgeItemIds,
      lastPracticedAt
    };
  };

  // 3. Procesar lecciones (ordenar por order asc, luego por id asc)
  const sortedLessons = [...lessons].sort((a, b) => {
    const ordComp = a.order - b.order;
    if (ordComp !== 0) return ordComp;
    return a.id.localeCompare(b.id);
  });

  const lessonAggregates: LessonPracticeAggregate[] = sortedLessons.map((lesson) => {
    // Obtener los CourseKnowledgeItems asociados a esta lección por evidencia
    const lessonItemIds: string[] = [];
    masteryItems.forEach((item) => {
      const hasEv = item.evidence.some(ev => ev.lessonId === lesson.id);
      if (hasEv && !lessonItemIds.includes(item.id)) {
        lessonItemIds.push(item.id);
      }
    });
    lessonItemIds.sort();

    // Proyectar de forma selectiva para esta lección específica
    const lessonOutcomes = outcomes.filter(o => o.lessonId === lesson.id);
    const lessonProjection = projectPracticeToMastery(courseKnowledge, lessonOutcomes, relations);

    const metrics = calculateMetricsForScope(lessonItemIds, lessonProjection.snapshots, lessonOutcomes);

    // Identificar huérfanos de la lección
    const orphanedLessonKnowledgeItemIds: string[] = [];
    (lesson.knowledgeItems || []).forEach((ki) => {
      if (isSupportKnowledgeType(ki.type)) return;
      const courseIds = lessonToCourseMap[lesson.id]?.[ki.id];
      if (!courseIds || courseIds.length === 0) {
        if (!orphanedLessonKnowledgeItemIds.includes(ki.id)) {
          orphanedLessonKnowledgeItemIds.push(ki.id);
        }
      }
    });
    orphanedLessonKnowledgeItemIds.sort();

    return {
      courseId: course.id,
      unitId: lesson.unitId,
      lessonId: lesson.id,
      order: lesson.order,
      orphanedLessonKnowledgeItemIds,
      ...metrics
    };
  });

  // 4. Procesar unidades (ordenar por order asc, luego por id asc)
  const sortedUnits = [...units].sort((a, b) => {
    const ordComp = a.order - b.order;
    if (ordComp !== 0) return ordComp;
    return a.id.localeCompare(b.id);
  });

  const unitAggregates: UnitPracticeAggregate[] = sortedUnits.map((unit) => {
    // Obtener lecciones de esta unidad
    const unitLessons = sortedLessons.filter(l => l.unitId === unit.id);
    const lessonIds = unitLessons.map(l => l.id); // ya ordenadas

    // Unión deduplicada de CourseKnowledgeItems asociados a estas lecciones
    const unitItemIds: string[] = [];
    unitLessons.forEach((l) => {
      masteryItems.forEach((item) => {
        const hasEv = item.evidence.some(ev => ev.lessonId === l.id);
        if (hasEv && !unitItemIds.includes(item.id)) {
          unitItemIds.push(item.id);
        }
      });
    });
    unitItemIds.sort();

    // Proyectar de forma selectiva para esta unidad
    const unitOutcomes = outcomes.filter(o => lessonIds.includes(o.lessonId));
    const unitProjection = projectPracticeToMastery(courseKnowledge, unitOutcomes, relations);

    const metrics = calculateMetricsForScope(unitItemIds, unitProjection.snapshots, unitOutcomes);

    return {
      courseId: course.id,
      unitId: unit.id,
      order: unit.order,
      lessonIds,
      ...metrics
    };
  });

  // 5. Procesar curso completo (todos los CourseKnowledgeItem de courseKnowledge)
  const courseItemIds = masteryItems.map(item => item.id);
  courseItemIds.sort();

  const courseMetrics = calculateMetricsForScope(courseItemIds, projection.snapshots, outcomes);

  // Unión ordenada de todos los huérfanos
  const allOrphanedSet = new Set<string>();
  lessonAggregates.forEach((la) => {
    la.orphanedLessonKnowledgeItemIds.forEach(id => allOrphanedSet.add(id));
  });
  projection.orphanedLessonKnowledgeItemIds.forEach(id => allOrphanedSet.add(id));

  const orphanedLessonKnowledgeItemIds = Array.from(allOrphanedSet).sort();

  return {
    courseId: course.id,
    metrics: courseMetrics,
    units: unitAggregates,
    lessons: lessonAggregates,
    orphanedLessonKnowledgeItemIds,
    ignoredDuplicateOutcomeKeys: [...projection.ignoredDuplicateOutcomeKeys].sort()
  };
}
