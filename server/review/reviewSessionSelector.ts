import {
  ReviewPackage,
  ReviewActivity,
  ReviewPackageDeliveryState,
  UnitMasterySummary
} from "../../src/types";

const REVIEW_ACTIVITY_KINDS: Array<ReviewActivity["kind"]> = [
  "flashcard",
  "quiz",
  "match",
  "speed",
  "cloze"
];

/**
 * Selector determinista para elegir las actividades de una sesión de repaso de unidad.
 * Aplica una cuota independiente de hasta `quotaPerKind` (por defecto 5) para cada tipo.
 */
export function selectReviewSessionActivities(
  reviewPackage: ReviewPackage,
  deliveryState: ReviewPackageDeliveryState,
  unitMasterySummary?: UnitMasterySummary,
  quotaPerKind: number | Partial<Record<ReviewActivity["kind"], number>> = 5,
  priorityCourseKnowledgeItemIds: Set<string> = new Set()
): {
  selectedActivities: ReviewActivity[];
  selectedCourseKnowledgeItemIds: string[];
  uncoveredCourseKnowledgeItemIds: string[];
} {
  const allActivities = reviewPackage.activities || [];
  if (allActivities.length === 0) {
    return {
      selectedActivities: [],
      selectedCourseKnowledgeItemIds: [],
      uncoveredCourseKnowledgeItemIds: reviewPackage.coverage?.totalCourseKnowledgeItemIds || []
    };
  }

  const deliveredIds = new Set(deliveryState.deliveredActivityIds || []);
  const weakItemIds = new Set(unitMasterySummary?.weakCourseKnowledgeItemIds || []);
  const criticalItemIds = new Set(reviewPackage.coverage?.criticalCourseKnowledgeItemIds || []);
  const highItemIds = new Set(reviewPackage.coverage?.highCourseKnowledgeItemIds || []);

  const selected: ReviewActivity[] = [];

  const getQuota = (kind: ReviewActivity["kind"]): number => {
    if (typeof quotaPerKind === "number") return quotaPerKind;
    return quotaPerKind[kind] ?? 5;
  };

  for (const kind of REVIEW_ACTIVITY_KINDS) {
    const quota = getQuota(kind);
    if (quota <= 0) continue;

    const kindActivities = allActivities.filter(act => act.kind === kind);
    if (kindActivities.length === 0) continue;

    let candidates = kindActivities.filter(act => !deliveredIds.has(act.id));

    // Si todas las actividades de este tipo ya fueron entregadas, permitimos rotación
    if (candidates.length === 0) {
      candidates = [...kindActivities];
    }

    const selectedForKind: ReviewActivity[] = [];

    while (selectedForKind.length < quota && candidates.length > 0) {
      const ranked = candidates.map(act => {
        let pedagogicalScore = 0;

        // 1. Puntuación por conocimientos no expuestos o críticos
        act.courseKnowledgeItemIds.forEach(kId => {
          if (priorityCourseKnowledgeItemIds.has(kId)) {
            pedagogicalScore += 20000;
          }
          const exposure = deliveryState.knowledgeExposureCount[kId] || 0;
          if (exposure === 0) {
            if (criticalItemIds.has(kId)) pedagogicalScore += 10000;
            else if (highItemIds.has(kId)) pedagogicalScore += 5000;
            else pedagogicalScore += 1000;
          }

          // 2. Refuerzo de conceptos débiles detectados en la unidad
          if (weakItemIds.has(kId)) {
            pedagogicalScore += 8000;
          }
        });

        // 3. Nivel de evaluación (priorizar aplicación y conexión si hay balance)
        if (act.evalLevel === "application") pedagogicalScore += 300;
        else if (act.evalLevel === "connection") pedagogicalScore += 200;
        else pedagogicalScore += 100;

        // 4. Exposición previa de la actividad
        const activityExposure = deliveryState.activityExposureCount[act.id] || 0;

        return {
          activity: act,
          pedagogicalScore,
          activityExposure
        };
      });

      // Ordenación multicriterio determinista
      ranked.sort((a, b) => {
        if (b.pedagogicalScore !== a.pedagogicalScore) {
          return b.pedagogicalScore - a.pedagogicalScore;
        }
        if (a.activityExposure !== b.activityExposure) {
          return a.activityExposure - b.activityExposure;
        }
        return a.activity.id.localeCompare(b.activity.id);
      });

      const best = ranked[0].activity;
      selectedForKind.push(best);
      candidates = candidates.filter(c => c.id !== best.id);
    }

    selected.push(...selectedForKind);
  }

  const selectedCourseKnowledgeItemIds = Array.from(
    new Set(selected.flatMap(act => act.courseKnowledgeItemIds))
  );

  const allPackageItemIds = reviewPackage.coverage?.totalCourseKnowledgeItemIds || [];
  const uncoveredCourseKnowledgeItemIds = allPackageItemIds.filter(
    id => !selectedCourseKnowledgeItemIds.includes(id)
  );

  return {
    selectedActivities: selected,
    selectedCourseKnowledgeItemIds,
    uncoveredCourseKnowledgeItemIds
  };
}
