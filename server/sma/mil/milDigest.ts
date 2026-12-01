import { SmaQuestionBlueprint, SmaUnitKnowledgeMaster } from "../../../src/smaExamTypes";
import { SmaMilIdeaDigest } from "./milContract";

function fallbackDecisionBlueprint(master: SmaUnitKnowledgeMaster, blueprint: SmaQuestionBlueprint) {
  const bridge = blueprint.targetBridgeIds
    .map(id => master.bridges.find(candidate => candidate.id === id))
    .find(Boolean);
  return blueprint.decisionBlueprint || {
    objective: bridge?.description || "Resolver la situación y comprobar un resultado observable.",
    conditions: [
      "La persona debe actuar hacia un propósito concreto, afrontar una dificultad y comprobar un cambio resultante.",
      "La acción debe repetirse en una situación distinta para demostrar transferencia y consolidación."
    ],
    actionSlots: [
      "orientar la acción hacia el objetivo concreto",
      "afrontar una dificultad durante el proceso",
      "tomar una decisión propia y comprobar el cambio resultante",
      "repetir después la acción en una situación distinta"
    ],
    distractorChanges: [
      { slotIndex: 3, replacement: "seguir una solución recibida sin tomar la decisión propia" },
      { slotIndex: 4, replacement: "repetir la misma situación sin variarla" }
    ]
  };
}

export function buildMilIdeaDigest(master: SmaUnitKnowledgeMaster, blueprint: SmaQuestionBlueprint): SmaMilIdeaDigest {
  const concepts = blueprint.targetConceptIds
    .map(id => master.concepts.find(concept => concept.id === id))
    .filter(Boolean);
  const bridge = blueprint.targetBridgeIds
    .map(id => master.bridges.find(candidate => candidate.id === id))
    .find(Boolean);
  const antipattern = master.antipatterns.find(item => item.conceptIds.some(id => blueprint.targetConceptIds.includes(id)));
  const context = master.transferContexts.find(item => item.key === blueprint.transferContextKey);
  if (!context) throw new Error(`MIL no encontró el contexto de transferencia '${blueprint.transferContextKey}'.`);

  return {
    blueprintId: blueprint.id,
    targetConceptIds: blueprint.targetConceptIds,
    targetBridgeIds: blueprint.targetBridgeIds,
    coreIdea: bridge?.description || concepts.map(concept => concept?.application).filter(Boolean).join(" "),
    commonConfusion: antipattern?.erroneousBelief || "Resolver la situación sin conectar los conocimientos objetivo.",
    correctPrinciple: antipattern?.technicalReality || concepts.map(concept => concept?.application).filter(Boolean).join(" "),
    transferContextKey: context.key,
    transferContextLabel: context.label,
    transferContextDescription: context.description,
    sourceFragmentIds: blueprint.sourceFragmentIds,
    decisionBlueprint: fallbackDecisionBlueprint(master, blueprint)
  };
}
