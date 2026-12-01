import { StudyPackage, StudyActivity, StudyActivityOutcome, StudyPackageDeliveryState } from "../../src/types";
import {
  selectRotatingStudySessionActivities,
  StudySessionSelectionOptions
} from "./conceptRotationDomain";

const ACTIVITY_KINDS: Array<StudyActivity["kind"]> = [
  "flashcard",
  "quiz",
  "match",
  "speed",
  "cloze"
];

/**
 * Selector determinista puro para elegir las actividades de una sesión de estudio.
 * Aplica una cuota independiente de hasta `quotaPerKind` (por defecto 5) para cada
 * uno de los 5 tipos de actividad (flashcard, quiz, match, speed, cloze).
 */
function selectLegacyStudySessionActivities(
  studyPackage: StudyPackage,
  deliveryState: StudyPackageDeliveryState,
  quotaPerKind: number | Partial<Record<StudyActivity["kind"], number>> = 5,
  priorityKnowledgeItemIds: Set<string> = new Set()
): {
  selectedActivities: StudyActivity[];
  selectedKnowledgeItemIds: string[];
} {
  const allActivities = studyPackage.activities || [];
  if (allActivities.length === 0) {
    return { selectedActivities: [], selectedKnowledgeItemIds: [] };
  }

  // Mapear importancias de conocimientos para acceso rápido
  const importanceMap: Record<string, string> = {};
  if (studyPackage.guideEntries) {
    studyPackage.guideEntries.forEach(entry => {
      importanceMap[entry.knowledgeItemId] = entry.importance;
    });
  }

  const deliveredIds = new Set(deliveryState.deliveredActivityIds || []);
  const selected: StudyActivity[] = [];

  // Obtener la cuota límite para cada tipo
  const getQuota = (kind: StudyActivity["kind"]): number => {
    if (typeof quotaPerKind === "number") return quotaPerKind;
    return quotaPerKind[kind] ?? 5;
  };

  // Seleccionar de forma independiente para cada uno de los 5 tipos
  for (const kind of ACTIVITY_KINDS) {
    const quota = getQuota(kind);
    if (quota <= 0) continue;

    const kindActivities = allActivities.filter(act => act.kind === kind);
    if (kindActivities.length === 0) continue;

    // Priorizar actividades del tipo aún no entregadas
    let candidates = kindActivities.filter(act => !deliveredIds.has(act.id));

    // Si todas las de este tipo ya fueron entregadas, permitimos rotación dentro de este tipo
    if (candidates.length === 0) {
      candidates = [...kindActivities];
    }

    const selectedForKind: StudyActivity[] = [];

    while (selectedForKind.length < quota && candidates.length > 0) {
      const ranked = candidates.map(act => {
        // 1 y 2. Puntuación pedagógica por conocimientos importantes no expuestos
        let pedagogicalScore = 0;
        act.knowledgeItemIds.forEach(kId => {
          if (priorityKnowledgeItemIds.has(kId)) {
            pedagogicalScore += 20000;
          }
          const exposure = deliveryState.knowledgeExposureCount[kId] || 0;
          if (exposure === 0) {
            const importance = importanceMap[kId] || "low";
            let baseWeight = 100;
            if (importance === "critical") baseWeight = 10000;
            else if (importance === "high") baseWeight = 5000;
            else if (importance === "medium") baseWeight = 1000;

            pedagogicalScore += baseWeight;
          }
        });

        // 3. Exposición previa de la actividad
        const activityExposure = deliveryState.activityExposureCount[act.id] || 0;

        return {
          activity: act,
          pedagogicalScore,
          activityExposure
        };
      });

      // Ordenación multicriterio determinista
      ranked.sort((a, b) => {
        // Criterio 1: Mayor puntuación pedagógica
        if (b.pedagogicalScore !== a.pedagogicalScore) {
          return b.pedagogicalScore - a.pedagogicalScore;
        }
        // Criterio 2: Menor exposición previa de la actividad
        if (a.activityExposure !== b.activityExposure) {
          return a.activityExposure - b.activityExposure;
        }
        // Criterio 3: Desempate estable por ID de actividad
        return a.activity.id.localeCompare(b.activity.id);
      });

      const best = ranked[0].activity;
      selectedForKind.push(best);
      candidates = candidates.filter(c => c.id !== best.id);
    }

    selected.push(...selectedForKind);
  }

  const selectedKnowledgeItemIds = Array.from(
    new Set(selected.flatMap(act => act.knowledgeItemIds))
  );

  return {
    selectedActivities: selected,
    selectedKnowledgeItemIds
  };
}

/**
 * API nueva para las sesiones reales: ventana de 8 conceptos, flashcards
 * formativas y una comprobación evaluativa rotativa por concepto.
 *
 * Se conserva la firma antigua para que los scripts históricos puedan seguir
 * comprobando paquetes legacy sin cambiar su significado.
 */
export function selectStudySessionActivities(
  options: StudySessionSelectionOptions
): ReturnType<typeof selectRotatingStudySessionActivities>;
export function selectStudySessionActivities(
  studyPackage: StudyPackage,
  deliveryState: StudyPackageDeliveryState,
  quotaPerKind?: number | Partial<Record<StudyActivity["kind"], number>>,
  priorityKnowledgeItemIds?: Set<string>
): { selectedActivities: StudyActivity[]; selectedKnowledgeItemIds: string[] };
export function selectStudySessionActivities(
  first: StudyPackage | StudySessionSelectionOptions,
  deliveryState?: StudyPackageDeliveryState,
  quotaPerKind: number | Partial<Record<StudyActivity["kind"], number>> = 5,
  priorityKnowledgeItemIds: Set<string> = new Set()
): ReturnType<typeof selectRotatingStudySessionActivities> | { selectedActivities: StudyActivity[]; selectedKnowledgeItemIds: string[] } {
  if ("studyPackage" in first) {
    return selectRotatingStudySessionActivities(first);
  }
  if (!deliveryState) {
    throw new Error("Se requiere el estado de entrega para seleccionar una sesión legacy.");
  }
  return selectLegacyStudySessionActivities(first, deliveryState, quotaPerKind, priorityKnowledgeItemIds);
}
