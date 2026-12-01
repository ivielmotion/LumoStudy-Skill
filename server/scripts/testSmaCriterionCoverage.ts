import assert from "node:assert/strict";
import { questionContract } from "../sma/adaptiveEvaluationAdapter";
import type { SmaExamInteraction, SmaUnitKnowledgeMaster } from "../../src/smaExamTypes";

const master = {
  unitId: "storytelling-unit",
  concepts: [
    { id: "story-datos-relato", name: "Datos y relato", definition: "", application: "", importance: "high", lessonIds: ["l1"], sourceFragmentIds: [] },
    { id: "story-estructura-transformacion", name: "Estructura", definition: "", application: "", importance: "high", lessonIds: ["l2"], sourceFragmentIds: [] },
    { id: "story-promesa-experiencia", name: "Promesa", definition: "", application: "", importance: "high", lessonIds: ["l2"], sourceFragmentIds: [] }
  ],
  bridges: [
    { id: "story-datos-a-historia", conceptAId: "story-datos-relato", conceptBId: "story-estructura-transformacion", description: "", lessonIds: ["l1", "l2"] }
  ],
  antipatterns: [],
  rubric: [],
  coverage: { requiredConceptIds: [], supportingConceptIds: [] },
  includedLessonIds: ["l1", "l2"],
  transferContexts: [],
  sourceFingerprint: "test",
  courseId: "course",
  id: "master",
  version: 1
} as unknown as SmaUnitKnowledgeMaster;

const interaction = {
  id: "q5",
  packageId: "package",
  position: 5,
  interactionType: "chat",
  prompt: "Una situación de prueba suficientemente clara para comprobar la decisión y terminar con una pregunta directa?",
  coverageItemIds: ["story-datos-relato", "story-estructura-transformacion", "story-promesa-experiencia"],
  coverageBridgeIds: ["story-datos-a-historia"],
  requiredLessonIds: ["l1", "l2"],
  sourceFragmentIds: [],
  referenceAnswerOutline: [],
  rubric: [
    {
      id: "story-q5-1",
      label: "Relato",
      description: "Comprueba datos y estructura.",
      weight: 0.5,
      coverageItemIds: ["story-datos-relato", "story-estructura-transformacion"],
      coverageBridgeIds: ["story-datos-a-historia"]
    },
    {
      id: "story-q5-2",
      label: "Experiencia",
      description: "Comprueba la promesa.",
      weight: 0.5,
      coverageItemIds: ["story-promesa-experiencia"],
      coverageBridgeIds: []
    }
  ]
} as SmaExamInteraction;

const contract = questionContract(master, interaction);
assert.deepEqual(contract.criteria[0]?.coverageItemIds, ["story-datos-relato", "story-estructura-transformacion"]);
assert.deepEqual(contract.criteria[0]?.coverageBridgeIds, ["story-datos-a-historia"]);
assert.deepEqual(contract.criteria[1]?.coverageItemIds, ["story-promesa-experiencia"]);
assert.deepEqual(contract.criteria[1]?.coverageBridgeIds, []);

console.log("OK: cada criterio recibe solo sus conceptos y conexiones; no se mezcla la cobertura de la pregunta completa.");
