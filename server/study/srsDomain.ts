import {
  SRSCardState,
  SRSSummary,
  SRSSummaryItem,
  SRSConceptStatus,
  CourseKnowledge,
  CourseKnowledgeItem,
  StudyActivityOutcome,
  ReviewActivityOutcome
} from "../../src/types";
import { getMasteryKnowledgeItems, resolveSupportCourseKnowledgeIds } from "../knowledge/knowledgeRoles";
import type { KnowledgeRelation } from "../../src/types";
import { isEvaluativeStudyActivityKind } from "./studyActivityPolicy";

export const SRS_ALGORITHM_VERSION = "1.0.0-srs";

export const SRS_INTERVAL_DAYS_BY_LEVEL = [
  0,  // Nivel 0: Nuevo o nunca evaluado (inmediato)
  1,  // Nivel 1: 1 día
  3,  // Nivel 2: 3 días
  7,  // Nivel 3: 7 días
  14, // Nivel 4: 14 días
  30  // Nivel 5: 30 días
] as const;

export const SRS_MAX_CONSOLIDATED_INTERVAL_DAYS = 60;

export const SRS_SCORE_THRESHOLDS = {
  GOOD_MIN: 0.80,    // >= 0.80 -> Buena (avanza de nivel)
  PARTIAL_MIN: 0.50  // 0.50 a 0.79 -> Parcial (mantiene nivel, repasa en 1 día)
                     // < 0.50 -> Mala (regresa a nivel 1, repasa en 1 día)
} as const;

/**
 * Calcula el siguiente estado SRS para un concepto específico ante un resultado pedagógico.
 * Función pura y determinista: no depende del reloj del sistema (recibe currentDate).
 */
export function calculateNextSRSState(
  prevState: SRSCardState | undefined,
  outcome: {
    score: number;
    status?: "completed" | "abandoned";
    occurredAt: string;
    idempotencyKey: string;
    courseId: string;
    courseKnowledgeItemId: string;
    profileId?: string;
  },
  currentDate: Date = new Date()
): SRSCardState {
  if (prevState && outcome.idempotencyKey && prevState.lastOutcomeKey === outcome.idempotencyKey) {
    return prevState;
  }

  const profileId = outcome.profileId || prevState?.profileId || "default-profile";
  const courseId = outcome.courseId;
  const courseKnowledgeItemId = outcome.courseKnowledgeItemId;
  const normalizedScore = Math.max(0, Math.min(1, Number.isFinite(outcome.score) ? outcome.score : 0));
  const isAbandoned = outcome.status === "abandoned";

  const prevLevel = prevState ? Math.max(0, Math.min(5, prevState.level)) : 0;
  let nextLevel = prevLevel;
  let intervalDays = 1;
  let goodCount = prevState?.goodCount || 0;
  let badCount = prevState?.badCount || 0;

  if (isAbandoned) {
    // Abandonada: No avanza nivel y queda pendiente para revisión temprana (1 día o inmediato)
    nextLevel = prevLevel;
    intervalDays = 1;
    badCount += 1;
  } else if (normalizedScore >= SRS_SCORE_THRESHOLDS.GOOD_MIN) {
    // Respuesta Buena: Avanza nivel (máximo 5)
    if (prevLevel >= 5) {
      nextLevel = 5;
      intervalDays = SRS_MAX_CONSOLIDATED_INTERVAL_DAYS; // 60 días en repasos consolidados de nivel 5
    } else {
      nextLevel = prevLevel + 1;
      intervalDays = SRS_INTERVAL_DAYS_BY_LEVEL[nextLevel] || 30;
    }
    goodCount += 1;
  } else if (normalizedScore >= SRS_SCORE_THRESHOLDS.PARTIAL_MIN) {
    // Respuesta Parcial: Mantiene nivel actual y programa repaso en 1 día
    nextLevel = Math.max(1, prevLevel);
    intervalDays = 1;
  } else {
    // Respuesta Mala: Regresa a nivel 1 y programa repaso en 1 día
    nextLevel = 1;
    intervalDays = 1;
    badCount += 1;
  }

  // Base temporal de cálculo del próximo repaso: fecha del resultado (o currentDate si no válida)
  const baseTime = outcome.occurredAt ? new Date(outcome.occurredAt) : currentDate;
  const validBaseTime = isNaN(baseTime.getTime()) ? currentDate : baseTime;
  const nextReviewDate = new Date(validBaseTime.getTime() + intervalDays * 24 * 60 * 60 * 1000);

  return {
    profileId,
    courseId,
    courseKnowledgeItemId,
    level: nextLevel,
    intervalDays,
    goodCount,
    badCount,
    lastScore: normalizedScore,
    lastOutcomeKey: outcome.idempotencyKey,
    lastReviewedAt: outcome.occurredAt,
    nextReviewAt: nextReviewDate.toISOString(),
    algorithmVersion: SRS_ALGORITHM_VERSION,
    createdAt: prevState?.createdAt || outcome.occurredAt || currentDate.toISOString(),
    updatedAt: outcome.occurredAt || currentDate.toISOString()
  };
}

/**
 * Mapea los conceptos evaluados en un outcome a IDs de CourseKnowledgeItem canónicos del curso.
 */
export function mapOutcomeToCourseKnowledgeItemIds(
  outcome: StudyActivityOutcome | ReviewActivityOutcome,
  courseKnowledge?: CourseKnowledge,
  relations: KnowledgeRelation[] = []
): string[] {
  const resultIds = new Set<string>();

  // 1. Si es ReviewActivityOutcome (contiene courseKnowledgeItemIds canónicos directos)
  if ("courseKnowledgeItemIds" in outcome && Array.isArray(outcome.courseKnowledgeItemIds)) {
    for (const id of outcome.courseKnowledgeItemIds) {
      if (id && typeof id === "string") resultIds.add(id);
    }
    return courseKnowledge
      ? resolveSupportCourseKnowledgeIds(Array.from(resultIds), courseKnowledge.items, relations)
      : Array.from(resultIds);
  }

  // 2. Si es StudyActivityOutcome (contiene lessonKnowledgeItemIds y lessonId), mapear usando estrictamente lessonId + lessonKnowledgeItemId
  if ("lessonKnowledgeItemIds" in outcome && Array.isArray(outcome.lessonKnowledgeItemIds)) {
    const lessonItemIds = new Set(outcome.lessonKnowledgeItemIds);
    const outcomeLessonId = "lessonId" in outcome ? outcome.lessonId : undefined;

    // Un resultado de estudio sin lección no puede resolverse de forma segura:
    // aceptar todos los testimonios volvería a mezclar IDs repetidos entre lecciones.
    if (!outcomeLessonId) return [];

    if (courseKnowledge && Array.isArray(courseKnowledge.items)) {
      for (const item of courseKnowledge.items) {
        // Coincidencia estricta a través de evidencias con la pareja (lessonId + lessonKnowledgeItemId)
        if (item.evidence && item.evidence.some(ev => {
          return ev.lessonId === outcomeLessonId && lessonItemIds.has(ev.lessonKnowledgeItemId);
        })) {
          resultIds.add(item.id);
        }
      }
    }
  }

  return courseKnowledge
    ? resolveSupportCourseKnowledgeIds(Array.from(resultIds), courseKnowledge.items, relations)
    : Array.from(resultIds);
}

/**
 * Determina el estado categórico de un concepto SRS (new, due, learning, mastered).
 */
export function determineSRSConceptStatus(
  state: SRSCardState | undefined,
  currentDate: Date = new Date()
): SRSConceptStatus {
  if (!state || (state.level === 0 && state.goodCount === 0 && state.badCount === 0)) {
    return "new";
  }

  const nextDue = new Date(state.nextReviewAt);
  if (!isNaN(nextDue.getTime()) && nextDue.getTime() <= currentDate.getTime()) {
    return "due";
  }

  if (state.level >= 4) {
    return "mastered";
  }

  return "learning";
}

/**
 * Construye el resumen agregado de SRS para un curso.
 */
export function buildSRSSummary(
  courseId: string,
  profileId: string = "default-profile",
  states: SRSCardState[],
  courseKnowledge: CourseKnowledge,
  currentDate: Date = new Date()
): SRSSummary {
  const stateMap = new Map<string, SRSCardState>();
  for (const s of states) {
    if (s.courseId === courseId && s.profileId === profileId) {
      stateMap.set(s.courseKnowledgeItemId, s);
    }
  }

  const items: SRSSummaryItem[] = [];
  let newCount = 0;
  let dueCount = 0;
  let learningCount = 0;
  let masteredCount = 0;
  let earliestDueTime: number | null = null;

  const allConcepts = getMasteryKnowledgeItems(courseKnowledge?.items || []);

  for (const concept of allConcepts) {
    const s = stateMap.get(concept.id);
    const status = determineSRSConceptStatus(s, currentDate);

    if (status === "new") {
      newCount += 1;
      dueCount += 1; // Nuevos también están pendientes de primera práctica
    } else if (status === "due") {
      dueCount += 1;
    } else if (status === "learning") {
      learningCount += 1;
    } else if (status === "mastered") {
      masteredCount += 1;
    }

    const nextReviewIso = s?.nextReviewAt || currentDate.toISOString();
    const nextReviewTime = new Date(nextReviewIso).getTime();
    if (!isNaN(nextReviewTime)) {
      if (earliestDueTime === null || nextReviewTime < earliestDueTime) {
        earliestDueTime = nextReviewTime;
      }
    }

    items.push({
      courseKnowledgeItemId: concept.id,
      title: concept.title,
      importance: concept.importance || "medium",
      level: s?.level || 0,
      intervalDays: s?.intervalDays || 0,
      status,
      nextReviewAt: nextReviewIso,
      lastScore: s?.lastScore,
      lastReviewedAt: s?.lastReviewedAt
    });
  }

  return {
    profileId,
    courseId,
    totalConcepts: allConcepts.length,
    newCount,
    dueCount,
    learningCount,
    masteredCount,
    nextDueAt: earliestDueTime !== null ? new Date(earliestDueTime).toISOString() : undefined,
    items,
    updatedAt: currentDate.toISOString()
  };
}

/**
 * Reconstruye de forma 100% determinista la proyección SRS completa de un curso
 * a partir de la secuencia cronológica de sus outcomes académicos.
 */
export function reconstructCourseSRS(
  courseId: string,
  profileId: string = "default-profile",
  outcomes: (StudyActivityOutcome | ReviewActivityOutcome)[],
  courseKnowledge: CourseKnowledge,
  currentDate: Date = new Date(),
  relations: KnowledgeRelation[] = []
): { states: SRSCardState[]; summary: SRSSummary } {
  const courseOutcomes = outcomes.filter(o =>
    o.courseId === courseId &&
    // Flashcards de una lección son formativas. Las actividades de repaso
    // global conservan su propia evaluación y siguen alimentando el SRS.
    (!("lessonKnowledgeItemIds" in o) || isEvaluativeStudyActivityKind(o.kind))
  );

  courseOutcomes.sort((a, b) => {
    const timeA = a.occurredAt || "";
    const timeB = b.occurredAt || "";
    const comp = timeA.localeCompare(timeB);
    if (comp !== 0) return comp;
    return (a.idempotencyKey || "").localeCompare(b.idempotencyKey || "");
  });

  const statesMap = new Map<string, SRSCardState>();
  const processedIdempotencyByConcept = new Set<string>();

  for (const outcome of courseOutcomes) {
    const conceptIds = mapOutcomeToCourseKnowledgeItemIds(outcome, courseKnowledge, relations);
    for (const conceptId of conceptIds) {
      const idempotencyConceptKey = `${conceptId}:${outcome.idempotencyKey}`;
      if (processedIdempotencyByConcept.has(idempotencyConceptKey)) {
        continue;
      }
      processedIdempotencyByConcept.add(idempotencyConceptKey);

      const prevState = statesMap.get(conceptId);
      const nextState = calculateNextSRSState(
        prevState,
        {
          score: outcome.score,
          status: outcome.status,
          occurredAt: outcome.occurredAt,
          idempotencyKey: outcome.idempotencyKey,
          courseId,
          courseKnowledgeItemId: conceptId,
          profileId
        },
        currentDate
      );
      statesMap.set(conceptId, nextState);
    }
  }

  const states = Array.from(statesMap.values());
  const summary = buildSRSSummary(courseId, profileId, states, courseKnowledge, currentDate);

  return { states, summary };
}
