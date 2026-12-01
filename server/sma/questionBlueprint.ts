import { SmaDecisionBlueprint, SmaQuestionBlueprint, SmaTransferContext, SmaUnitKnowledgeMaster } from "../../src/smaExamTypes";
import { OPEN_CASE_GENERATOR_ID, OPEN_CASE_GENERATOR_VERSION } from "./openCaseGenerator";
import { selectTransferContexts } from "./scenarioSelector";

export const SMA1_METHOD_ID = "integrated_case";
export const SMA1_GENERATOR_ID = OPEN_CASE_GENERATOR_ID;
export const SMA1_GENERATOR_VERSION = OPEN_CASE_GENERATOR_VERSION;

const FORBIDDEN_PATTERNS = [
  "copiar ejemplos o frases de la fuente",
  "repetir una plantilla superficial",
  "hacer que la respuesta sea la opción más larga o más humana",
  "resolver la situación solamente con sentido común",
  "mostrar el concepto, la confusión o la respuesta esperada"
];

function decisionBlueprint(master: SmaUnitKnowledgeMaster, conceptIds: string[], bridgeIds: string[]): SmaDecisionBlueprint {
  const bridge = bridgeIds
    .map(id => master.bridges.find(candidate => candidate.id === id))
    .find(Boolean);
  const concepts = conceptIds
    .map(id => master.concepts.find(candidate => candidate.id === id))
    .filter(Boolean);
  const first = concepts[0];
  const second = concepts[1];
  const firstName = first?.name || "el primer criterio objetivo";
  const secondName = second?.name || "el segundo criterio objetivo";
  if (conceptIds.length > 2 || bridgeIds.length > 1) {
    return {
      objective: "Integrar los conocimientos de la unidad en una decisión concreta y observable.",
      conditions: [
        "La situación debe reunir los aprendizajes relevantes de las lecciones incluidas sin convertirlos en una lista de definiciones.",
        "La respuesta debe explicar una decisión, su relación con el caso y el resultado que permitiría comprobarla."
      ],
      actionSlots: [
        "interpretar el problema y sus señales principales",
        "construir una respuesta coherente con el conjunto de conocimientos",
        "justificar la decisión con una evidencia concreta del caso",
        "explicar el resultado observable que permitiría comprobarla"
      ],
      distractorChanges: [
        { slotIndex: 1, replacement: "mencionar conceptos aislados sin relacionarlos con la decisión" },
        { slotIndex: 3, replacement: "proponer una respuesta general sin indicar cómo se comprobaría" }
      ]
    };
  }
  return {
    objective: bridge?.description || "Resolver la situación y comprobar un resultado observable.",
    conditions: [
      `La situación debe exigir la aplicación conjunta de ${firstName} y ${secondName} al mismo problema.`,
      "La decisión debe explicar un resultado observable del caso y no apoyarse únicamente en una etiqueta o recurso superficial."
    ],
    actionSlots: [
      `interpretar los hechos del caso mediante ${firstName}`,
      `hacer visible en la respuesta ${secondName}`,
      "decidir una intervención coherente con la relación entre ambos criterios",
      "comprobar el efecto de la intervención en el resultado del caso"
    ],
    distractorChanges: [
      { slotIndex: 1, replacement: "dar prioridad al aspecto más visible del caso y dejar en segundo plano el segundo criterio" },
      { slotIndex: 3, replacement: "aplicar una pauta estándar que parece adecuada para resolver el caso" }
    ]
  };
}

function targetConceptIds(master: SmaUnitKnowledgeMaster): string[] {
  return [...new Set([...master.coverage.requiredConceptIds, ...master.coverage.supportingConceptIds])];
}

function addUnique(values: string[], additions: string[]): string[] {
  return [...new Set([...values, ...additions])];
}

function sourceIdsFor(master: SmaUnitKnowledgeMaster, conceptIds: string[], bridgeIds: string[]): string[] {
  const concepts = conceptIds
    .map(id => master.concepts.find(concept => concept.id === id))
    .filter(Boolean);
  const bridges = bridgeIds
    .map(id => master.bridges.find(bridge => bridge.id === id))
    .filter(Boolean);
  const antipatterns = master.antipatterns.filter(item => item.conceptIds.some(id => conceptIds.includes(id)));
  return [...new Set([
    ...concepts.flatMap(concept => concept?.sourceFragmentIds || []),
    ...bridges.flatMap(bridge => bridge?.sourceFragmentIds || []),
    ...antipatterns.flatMap(item => item.sourceFragmentIds)
  ])];
}

function makeBlueprint(
  master: SmaUnitKnowledgeMaster,
  index: number,
  conceptIds: string[],
  bridgeIds: string[],
  context: SmaTransferContext
): SmaQuestionBlueprint {
  return {
    id: `sma1-open-case-${master.version}-${index + 1}`,
    methodId: SMA1_METHOD_ID,
    generatorId: SMA1_GENERATOR_ID,
    targetConceptIds: [...new Set(conceptIds)],
    targetBridgeIds: [...new Set(bridgeIds)],
    cognitiveTask: "diagnose_decide_justify",
    transferContextKey: context.key,
    sourceFragmentIds: sourceIdsFor(master, conceptIds, bridgeIds),
    forbiddenPatterns: [...FORBIDDEN_PATTERNS],
    decisionBlueprint: decisionBlueprint(master, conceptIds, bridgeIds)
  };
}

function importanceScore(master: SmaUnitKnowledgeMaster, conceptId: string): number {
  const importance = master.concepts.find(concept => concept.id === conceptId)?.importance;
  return importance === "critical" ? 3 : importance === "high" ? 2 : 1;
}

function bridgeLessonKey(bridge: SmaUnitKnowledgeMaster["bridges"][number]): string {
  return [...bridge.lessonIds].sort().join("|");
}

function bridgeSelectionScore(
  master: SmaUnitKnowledgeMaster,
  bridge: SmaUnitKnowledgeMaster["bridges"][number],
  usedConceptIds: Set<string>,
  usedLessonPairs: Set<string>
): number {
  const newConcepts = [bridge.conceptAId, bridge.conceptBId].filter(id => !usedConceptIds.has(id)).length;
  const newLessons = usedLessonPairs.has(bridgeLessonKey(bridge)) ? 0 : 1;
  return newConcepts * 10
    + newLessons * 4
    + importanceScore(master, bridge.conceptAId)
    + importanceScore(master, bridge.conceptBId);
}

function targetedQuestionCount(master: SmaUnitKnowledgeMaster, targetCount: number): number {
  const lessonCount = new Set(master.includedLessonIds).size;
  const basedOnCoverage = Math.ceil(targetCount / 6);
  const basedOnLessons = lessonCount > 1 ? Math.min(3, lessonCount - 1) : 1;
  return Math.min(4, Math.max(1, basedOnCoverage, basedOnLessons));
}

export function createSma1QuestionBlueprints(
  master: SmaUnitKnowledgeMaster,
  packageVersion: number,
  recentScenarioKeys: string[] = [],
  previousCoverageItemIds: string[] = []
): SmaQuestionBlueprint[] {
  const allTargets = targetConceptIds(master);
  if (allTargets.length === 0) throw new Error("SMA 1 no encontró conocimientos evaluables en el Documento Maestro.");
  const previousCoverage = new Set(previousCoverageItemIds);
  const unresolvedTargets = allTargets.filter(id => !previousCoverage.has(id));
  const isFollowUp = previousCoverageItemIds.length > 0 && unresolvedTargets.length > 0;
  const targets = isFollowUp ? unresolvedTargets : allTargets;

  const targetSet = new Set(targets);
  const bridges = master.bridges
    .filter(bridge => {
      const connectsFocus = targetSet.has(bridge.conceptAId) && targetSet.has(bridge.conceptBId);
      const supportsFocus = isFollowUp && (targetSet.has(bridge.conceptAId) || targetSet.has(bridge.conceptBId));
      return (connectsFocus || supportsFocus) && new Set(bridge.lessonIds).size >= 2;
    })
    .sort((left, right) => left.id.localeCompare(right.id));
  if (master.includedLessonIds.length > 1 && bridges.length === 0) {
    throw new Error("SMA 1 necesita al menos una relación entre lecciones para crear una pregunta integrada.");
  }

  const targetedCount = targetedQuestionCount(master, targets.length);
  const groups: Array<{ conceptIds: string[]; bridgeIds: string[] }> = [];
  const assigned = new Set<string>();
  const usedLessonPairs = new Set<string>();
  const remainingBridges = [...bridges];

  // Las preguntas específicas representan conexiones distintas. La cobertura
  // completa queda reservada para la pregunta integradora final.
  while (groups.length < targetedCount && remainingBridges.length > 0) {
    remainingBridges.sort((left, right) =>
      bridgeSelectionScore(master, right, assigned, usedLessonPairs)
      - bridgeSelectionScore(master, left, assigned, usedLessonPairs)
      || left.id.localeCompare(right.id)
    );
    const bridge = remainingBridges.shift();
    if (!bridge) break;
    const conceptIds = [bridge.conceptAId, bridge.conceptBId];
    groups.push({ conceptIds, bridgeIds: [bridge.id] });
    conceptIds.forEach(id => assigned.add(id));
    usedLessonPairs.add(bridgeLessonKey(bridge));
  }

  // Si una unidad tiene pocas conexiones, completamos los espacios con un
  // concepto importante. No inventamos conceptos ni forzamos una relación.
  for (const conceptId of targets) {
    if (groups.length >= targetedCount || assigned.has(conceptId)) continue;
    const second = targets.find(candidate => candidate !== conceptId && !assigned.has(candidate));
    const conceptIds = second ? [conceptId, second] : [conceptId];
    groups.push({ conceptIds, bridgeIds: [] });
    conceptIds.forEach(id => assigned.add(id));
  }

  if (groups.length === 0) groups.push({ conceptIds: [targets[0]], bridgeIds: [] });

  const contexts = selectTransferContexts(
    master,
    SMA1_GENERATOR_ID,
    packageVersion,
    recentScenarioKeys,
    Math.max(1, groups.length + (master.includedLessonIds.length > 1 ? 1 : 0))
  );
  const blueprints = groups.map((group, index) => makeBlueprint(master, index, group.conceptIds, group.bridgeIds, contexts[index % contexts.length]));
  // La integración de toda la unidad pertenece al examen inicial. En los
  // siguientes exámenes el motor trabaja únicamente sobre los vacíos que aún
  // no fueron demostrados, sin volver a pedir toda la unidad.
  if (!isFollowUp && master.includedLessonIds.length > 1) {
    blueprints.push(makeBlueprint(master, blueprints.length, allTargets, master.bridges
      .filter(bridge => new Set(bridge.lessonIds).size >= 2)
      .map(bridge => bridge.id), contexts[blueprints.length % contexts.length]));
  }
  return blueprints;
}
