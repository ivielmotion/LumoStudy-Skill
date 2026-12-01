import type {
  StudyActivity,
  StudyActivityOutcome,
  StudyGuideEntry,
  StudyPackage,
  StudyPackageDeliveryState
} from "../../src/types";
import {
  ARCADE_STUDY_ACTIVITY_KINDS,
  EVALUATIVE_STUDY_ACTIVITY_KINDS,
  EvaluativeStudyActivityKind,
  MAX_ARCADE_ROUND_ITEMS,
  MAX_QUIZ_ROUND_ITEMS,
  MIN_ARCADE_ROUND_ITEMS,
  TARGET_ARCADE_ROUND_ITEMS,
  isEvaluativeStudyActivityKind,
  isGoodEvaluativeOutcome
} from "./studyActivityPolicy";

export const DEFAULT_ACTIVE_CONCEPT_WINDOW = 8;

export interface StudySessionSelectionOptions {
  studyPackage: StudyPackage;
  deliveryState: StudyPackageDeliveryState;
  outcomes?: StudyActivityOutcome[];
  priorityKnowledgeItemIds?: Set<string>;
  maxActiveConcepts?: number;
}

interface ConceptHistory {
  goodKinds: Set<EvaluativeStudyActivityKind>;
  usedKinds: Set<EvaluativeStudyActivityKind>;
  goodSessions: Set<string>;
  lastKind?: EvaluativeStudyActivityKind;
  lastEvaluatedAt?: string;
  lastScore?: number;
}

const IMPORTANCE_WEIGHT: Record<string, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1
};

const KIND_ORDER = new Map<EvaluativeStudyActivityKind, number>(
  EVALUATIVE_STUDY_ACTIVITY_KINDS.map((kind, index) => [kind, index])
);

function getConceptIds(studyPackage: StudyPackage): string[] {
  const orderedIds = [
    ...(studyPackage.guideEntries || [])
      .filter(entry => entry.learningRole ? entry.learningRole === "essential" : !entry.isSupport)
      .map(entry => entry.knowledgeItemId),
    ...(studyPackage.coverage?.totalKnowledgeItemIds || [])
  ];
  return [...new Set(orderedIds.filter(Boolean))];
}

function getHistory(
  studyPackage: StudyPackage,
  outcomes: StudyActivityOutcome[]
): Map<string, ConceptHistory> {
  const history = new Map<string, ConceptHistory>();
  const relevantOutcomes = outcomes
    .filter(outcome =>
      outcome.courseId === studyPackage.courseId &&
      outcome.lessonId === studyPackage.lessonId &&
      outcome.packageId === studyPackage.id &&
      isEvaluativeStudyActivityKind(outcome.kind)
    )
    .sort((a, b) => {
      const time = a.occurredAt.localeCompare(b.occurredAt);
      return time !== 0 ? time : a.idempotencyKey.localeCompare(b.idempotencyKey);
    });

  for (const outcome of relevantOutcomes) {
    const kind = outcome.kind as EvaluativeStudyActivityKind;
    for (const conceptId of outcome.lessonKnowledgeItemIds) {
      const current = history.get(conceptId) || {
        goodKinds: new Set<EvaluativeStudyActivityKind>(),
        usedKinds: new Set<EvaluativeStudyActivityKind>(),
        goodSessions: new Set<string>()
      };
      current.usedKinds.add(kind);
      current.lastKind = kind;
      current.lastEvaluatedAt = outcome.occurredAt;
      current.lastScore = outcome.score;
      if (isGoodEvaluativeOutcome(outcome)) {
        current.goodKinds.add(kind);
        current.goodSessions.add(outcome.sessionId);
      }
      history.set(conceptId, current);
    }
  }
  return history;
}

function getImportanceMap(studyPackage: StudyPackage): Map<string, number> {
  const map = new Map<string, number>();
  for (const entry of studyPackage.guideEntries || []) {
    if (entry.learningRole ? entry.learningRole !== "essential" : entry.isSupport) continue;
    map.set(entry.knowledgeItemId, IMPORTANCE_WEIGHT[entry.importance] || 1);
  }
  return map;
}

function getAvailableEvaluativeKinds(
  studyPackage: StudyPackage,
  conceptId: string
): Set<EvaluativeStudyActivityKind> {
  return new Set(
    studyPackage.activities
      .filter(activity =>
        isEvaluativeStudyActivityKind(activity.kind) &&
        activity.knowledgeItemIds.includes(conceptId)
      )
      .map(activity => activity.kind as EvaluativeStudyActivityKind)
  );
}

function isConsolidated(
  history: ConceptHistory | undefined,
  availableKinds: Set<EvaluativeStudyActivityKind>
): boolean {
  if (!history) return false;
  if (history.goodKinds.size >= 2) return true;
  // En un paquete antiguo que solo tenga una forma evaluativa, dos aciertos
  // en sesiones distintas también permiten avanzar sin bloquear al alumno.
  return availableKinds.size <= 1 && history.goodSessions.size >= 2;
}

function sortConcepts(
  conceptIds: string[],
  studyPackage: StudyPackage,
  deliveryState: StudyPackageDeliveryState,
  history: Map<string, ConceptHistory>,
  priorityIds: Set<string>
): string[] {
  const importance = getImportanceMap(studyPackage);
  const sequenceOffset = Math.max(0, deliveryState.sequence - 1);
  return conceptIds
    .map((id, index) => ({
      id,
      index,
      priority: priorityIds.has(id) ? 1 : 0,
      importance: importance.get(id) || 1,
      exposure: deliveryState.knowledgeExposureCount[id] || 0,
      lastScore: history.get(id)?.lastScore ?? -1,
      lastEvaluatedAt: history.get(id)?.lastEvaluatedAt || ""
    }))
    .sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      if (b.importance !== a.importance) return b.importance - a.importance;
      if (a.lastScore !== b.lastScore) return a.lastScore - b.lastScore;
      if (a.exposure !== b.exposure) return a.exposure - b.exposure;
      if (a.lastEvaluatedAt !== b.lastEvaluatedAt) return a.lastEvaluatedAt.localeCompare(b.lastEvaluatedAt);
      const aRotated = (a.index - sequenceOffset) % Math.max(1, conceptIds.length);
      const bRotated = (b.index - sequenceOffset) % Math.max(1, conceptIds.length);
      if (aRotated !== bRotated) return aRotated - bRotated;
      return a.id.localeCompare(b.id);
    })
    .map(item => item.id);
}

function selectActiveConcepts(
  studyPackage: StudyPackage,
  deliveryState: StudyPackageDeliveryState,
  history: Map<string, ConceptHistory>,
  priorityIds: Set<string>,
  maxActiveConcepts: number
): string[] {
  const conceptIds = getConceptIds(studyPackage);
  const ordered = sortConcepts(conceptIds, studyPackage, deliveryState, history, priorityIds);
  const unresolved = ordered.filter(id =>
    priorityIds.has(id) ||
    !isConsolidated(history.get(id), getAvailableEvaluativeKinds(studyPackage, id))
  );
  const active = unresolved.slice(0, maxActiveConcepts);

  // Cuando un concepto se consolida, su lugar se ocupa con el siguiente
  // concepto pendiente. Así la ventana se mantiene manejable, pero el bloque
  // avanza de manera progresiva sin mostrar toda la lección de golpe.
  if (active.length < maxActiveConcepts) {
    const alreadyActive = new Set(active);
    for (const id of ordered) {
      if (active.length >= maxActiveConcepts) break;
      if (alreadyActive.has(id)) continue;
      active.push(id);
      alreadyActive.add(id);
    }
  }

  // Si todos los conceptos están consolidados y todavía no hay nada vencido,
  // se conserva una sesión útil con una pequeña rotación determinista.
  if (active.length === 0) {
    return ordered.slice(0, maxActiveConcepts);
  }
  return active;
}

function chooseFlashcard(
  activities: StudyActivity[],
  conceptId: string,
  deliveryState: StudyPackageDeliveryState
): StudyActivity | undefined {
  return activities
    .filter(activity => activity.kind === "flashcard" && activity.knowledgeItemIds.includes(conceptId))
    .sort((a, b) => {
      const exposure = (deliveryState.activityExposureCount[a.id] || 0) - (deliveryState.activityExposureCount[b.id] || 0);
      return exposure !== 0 ? exposure : a.id.localeCompare(b.id);
    })[0];
}

function chooseEvaluation(
  activities: StudyActivity[],
  conceptId: string,
  history: ConceptHistory | undefined,
  deliveryState: StudyPackageDeliveryState
): StudyActivity | undefined {
  let candidates = activities.filter(activity =>
    isEvaluativeStudyActivityKind(activity.kind) &&
    activity.knowledgeItemIds.includes(conceptId)
  );
  if (candidates.length === 0) return undefined;

  const unusedFormats = candidates.filter(activity => !history?.goodKinds.has(activity.kind as EvaluativeStudyActivityKind));
  if (unusedFormats.length > 0) candidates = unusedFormats;

  if (history?.lastKind && candidates.some(activity => activity.kind !== history.lastKind)) {
    candidates = candidates.filter(activity => activity.kind !== history.lastKind);
  }

  candidates.sort((a, b) => {
    const exposure = (deliveryState.activityExposureCount[a.id] || 0) - (deliveryState.activityExposureCount[b.id] || 0);
    if (exposure !== 0) return exposure;
    const aKind = KIND_ORDER.get(a.kind as EvaluativeStudyActivityKind) ?? 99;
    const bKind = KIND_ORDER.get(b.kind as EvaluativeStudyActivityKind) ?? 99;
    if (aKind !== bKind) return aKind - bKind;
    return a.id.localeCompare(b.id);
  });
  return candidates[0];
}

type ArcadeStudyActivityKind = (typeof ARCADE_STUDY_ACTIVITY_KINDS)[number];

interface RoundCandidate {
  kind: ArcadeStudyActivityKind;
  activities: StudyActivity[];
  coveredConceptIds: Set<string>;
}

interface RoundCollectionOptions {
  excludedConceptIds?: Set<string>;
  conceptOrder?: string[];
}

function chooseActivityForKind(
  activities: StudyActivity[],
  conceptId: string,
  kind: "quiz" | ArcadeStudyActivityKind,
  history: ConceptHistory | undefined,
  deliveryState: StudyPackageDeliveryState
): StudyActivity | undefined {
  let candidates = activities.filter(activity =>
    activity.kind === kind && activity.knowledgeItemIds.includes(conceptId)
  );
  if (candidates.length === 0) return undefined;

  const unusedFormats = candidates.filter(activity =>
    !history?.goodKinds.has(activity.kind as EvaluativeStudyActivityKind)
  );
  if (unusedFormats.length > 0) candidates = unusedFormats;

  if (history?.lastKind && candidates.some(activity => activity.kind !== history.lastKind)) {
    candidates = candidates.filter(activity => activity.kind !== history.lastKind);
  }

  candidates.sort((a, b) => {
    const exposure = (deliveryState.activityExposureCount[a.id] || 0) -
      (deliveryState.activityExposureCount[b.id] || 0);
    if (exposure !== 0) return exposure;
    return a.id.localeCompare(b.id);
  });
  return candidates[0];
}

function collectRoundCandidates(
  activities: StudyActivity[],
  kind: "quiz" | ArcadeStudyActivityKind,
  activeConceptIds: string[],
  history: Map<string, ConceptHistory>,
  deliveryState: StudyPackageDeliveryState,
  limit: number,
  options: RoundCollectionOptions = {}
): RoundCandidate {
  const activeSet = new Set(activeConceptIds);
  const selected: StudyActivity[] = [];
  const selectedIds = new Set<string>();
  const coveredConceptIds = new Set<string>();
  const excludedConceptIds = options.excludedConceptIds || new Set<string>();
  const orderedConceptIds = options.conceptOrder || activeConceptIds;
  const preferredConceptIds = orderedConceptIds.filter(conceptId =>
    !excludedConceptIds.has(conceptId)
  );

  for (const conceptId of preferredConceptIds) {
    if (coveredConceptIds.has(conceptId)) continue;
    const activity = chooseActivityForKind(
      activities,
      conceptId,
      kind,
      history.get(conceptId),
      deliveryState
    );
    if (!activity) continue;

    if (!selectedIds.has(activity.id)) {
      selected.push(activity);
      selectedIds.add(activity.id);
    }

    activity.knowledgeItemIds.forEach(id => {
      if (activeSet.has(id)) coveredConceptIds.add(id);
    });

    if (selected.length >= limit) break;
  }

  return { kind: kind as ArcadeStudyActivityKind, activities: selected, coveredConceptIds };
}

function getArcadeRoundTarget(
  activities: StudyActivity[],
  kind: ArcadeStudyActivityKind,
  activeConceptIds: string[]
): number {
  const activeSet = new Set(activeConceptIds);
  const availableActivities = activities.filter(activity =>
    activity.kind === kind && activity.knowledgeItemIds.some(id => activeSet.has(id))
  ).length;
  if (availableActivities === 0) return 0;

  const naturalTarget = activeConceptIds.length <= MIN_ARCADE_ROUND_ITEMS
    ? activeConceptIds.length
    : Math.min(TARGET_ARCADE_ROUND_ITEMS, activeConceptIds.length);
  return Math.min(MAX_ARCADE_ROUND_ITEMS, naturalTarget, availableActivities);
}

function orderConceptsForArcadeKind(
  activeConceptIds: string[],
  kind: ArcadeStudyActivityKind,
  history: Map<string, ConceptHistory>,
  deliveryState: StudyPackageDeliveryState
): string[] {
  if (activeConceptIds.length <= 1) return [...activeConceptIds];

  const kindIndex = ARCADE_STUDY_ACTIVITY_KINDS.indexOf(kind);
  const offset = (
    Math.max(0, deliveryState.sequence - 1) +
    kindIndex * TARGET_ARCADE_ROUND_ITEMS
  ) % activeConceptIds.length;
  const rotated = [
    ...activeConceptIds.slice(offset),
    ...activeConceptIds.slice(0, offset)
  ];

  // Un concepto que ya respondió bien en este formato espera otro formato
  // cuando hay alternativas disponibles. Los débiles o nuevos van primero.
  return [
    ...rotated.filter(id => !history.get(id)?.goodKinds.has(kind)),
    ...rotated.filter(id => history.get(id)?.goodKinds.has(kind))
  ];
}

function chooseArcadeRounds(
  activities: StudyActivity[],
  activeConceptIds: string[],
  history: Map<string, ConceptHistory>,
  deliveryState: StudyPackageDeliveryState
): RoundCandidate[] {
  const selectedRounds = new Map<ArcadeStudyActivityKind, RoundCandidate>();
  const usedConceptIds = new Set<string>();
  const rotationOffset = Math.max(0, deliveryState.sequence - 1) % ARCADE_STUDY_ACTIVITY_KINDS.length;
  const orderedKinds = [
    ...ARCADE_STUDY_ACTIVITY_KINDS.slice(rotationOffset),
    ...ARCADE_STUDY_ACTIVITY_KINDS.slice(0, rotationOffset)
  ];

  for (const kind of orderedKinds) {
    const targetSize = getArcadeRoundTarget(activities, kind, activeConceptIds);
    if (targetSize === 0) continue;

    const conceptOrder = orderConceptsForArcadeKind(
      activeConceptIds,
      kind,
      history,
      deliveryState
    );
    let round = collectRoundCandidates(
      activities,
      kind,
      activeConceptIds,
      history,
      deliveryState,
      targetSize,
      { excludedConceptIds: usedConceptIds, conceptOrder }
    );

    // Si la separación por conceptos deja la modalidad con menos elementos
    // de los disponibles, completarla reutilizando conceptos de la ventana.
    if (round.activities.length < targetSize) {
      const fallback = collectRoundCandidates(
        activities,
        kind,
        activeConceptIds,
        history,
        deliveryState,
        targetSize,
        { conceptOrder }
      );
      const merged = [...round.activities];
      const selectedIds = new Set(merged.map(activity => activity.id));
      for (const activity of fallback.activities) {
        if (merged.length >= targetSize) break;
        if (selectedIds.has(activity.id)) continue;
        merged.push(activity);
        selectedIds.add(activity.id);
      }
      const activeSet = new Set(activeConceptIds);
      const coveredConceptIds = new Set<string>();
      merged.forEach(activity => activity.knowledgeItemIds.forEach(id => {
        if (activeSet.has(id)) coveredConceptIds.add(id);
      }));
      round = { ...round, activities: merged, coveredConceptIds };
    }

    if (round.activities.length > 0) {
      selectedRounds.set(kind, round);
      round.coveredConceptIds.forEach(id => usedConceptIds.add(id));
    }
  }

  return ARCADE_STUDY_ACTIVITY_KINDS
    .map(kind => selectedRounds.get(kind))
    .filter((round): round is RoundCandidate => Boolean(round));
}

/**
 * Elige una ventana pequeña de conceptos. Las flashcards introducen cada
 * concepto y la evaluación combina Quiz con las tres modalidades actuales de
 * LumoArcade. Cada modalidad recibe su propia ronda jugable.
 */
export function selectRotatingStudySessionActivities({
  studyPackage,
  deliveryState,
  outcomes = [],
  priorityKnowledgeItemIds = new Set<string>(),
  maxActiveConcepts = DEFAULT_ACTIVE_CONCEPT_WINDOW
}: StudySessionSelectionOptions): {
  selectedActivities: StudyActivity[];
  selectedKnowledgeItemIds: string[];
  activeKnowledgeItemIds: string[];
} {
  const allActivities = studyPackage.activities || [];
  if (allActivities.length === 0) {
    return { selectedActivities: [], selectedKnowledgeItemIds: [], activeKnowledgeItemIds: [] };
  }

  const history = getHistory(studyPackage, outcomes);
  const activeKnowledgeItemIds = selectActiveConcepts(
    studyPackage,
    deliveryState,
    history,
    priorityKnowledgeItemIds,
    Math.max(1, Math.min(DEFAULT_ACTIVE_CONCEPT_WINDOW, maxActiveConcepts))
  );
  const selected: StudyActivity[] = [];
  const selectedIds = new Set<string>();

  for (const conceptId of activeKnowledgeItemIds) {
    const flashcard = chooseFlashcard(allActivities, conceptId, deliveryState);
    if (flashcard && !selectedIds.has(flashcard.id)) {
      selected.push(flashcard);
      selectedIds.add(flashcard.id);
    }
  }

  // Las tres modalidades de LumoArcade se entregan en la misma ronda. Se
  // reparten los conceptos entre modalidades cuando es posible y se reutiliza
  // alguno solo si hace falta para alcanzar una ronda jugable.
  const arcadeRounds = chooseArcadeRounds(
    allActivities,
    activeKnowledgeItemIds,
    history,
    deliveryState
  );
  const quizRound = collectRoundCandidates(
    allActivities,
    "quiz",
    activeKnowledgeItemIds,
    history,
    deliveryState,
    MAX_QUIZ_ROUND_ITEMS
  );

  for (const activity of quizRound.activities) {
    if (!selectedIds.has(activity.id)) {
      selected.push(activity);
      selectedIds.add(activity.id);
    }
  }

  for (const round of arcadeRounds) {
    for (const activity of round.activities) {
      if (!selectedIds.has(activity.id)) {
        selected.push(activity);
        selectedIds.add(activity.id);
      }
    }
  }

  const selectedKnowledgeItemIds = [...new Set(selected.flatMap(activity => activity.knowledgeItemIds))];
  return { selectedActivities: selected, selectedKnowledgeItemIds, activeKnowledgeItemIds };
}
