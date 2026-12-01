import assert from "node:assert/strict";
import { KnowledgeItem, StudyActivity } from "../../src/types";
import { addDeterministicArcadeModeRepairs } from "../study/studyPackageGenerator";

const items: KnowledgeItem[] = [
  {
    id: "item-principle",
    type: "principle",
    title: "Promesa narrativa",
    explanation: "Toda historia crea una expectativa que debe ser satisfecha.",
    importance: "critical",
    scope: "general",
    sourceRefs: ["fragment-1"]
  },
  {
    id: "item-definition",
    type: "definition",
    title: "Trama",
    explanation: "Es la secuencia de acontecimientos de un relato.",
    importance: "high",
    scope: "general",
    sourceRefs: ["fragment-2"]
  },
  {
    id: "item-process",
    type: "process",
    title: "Estructura tripartita",
    explanation: "Organiza el relato en introducción, nudo y desenlace.",
    importance: "medium",
    scope: "general",
    sourceRefs: ["fragment-3"]
  }
];

const existing: StudyActivity[] = [
  {
    id: "quiz-existing",
    kind: "quiz",
    tool: "quiz",
    knowledgeItemIds: ["item-principle"],
    difficulty: "medium",
    question: "¿Qué es una promesa narrativa?",
    options: ["Una expectativa", "Un color", "Un sonido", "Un número"],
    correctIndex: 0,
    explanation: "La historia genera una expectativa.",
    topic: "Narrativa"
  },
  {
    id: "speed-existing",
    kind: "speed",
    tool: "arcade",
    knowledgeItemIds: ["item-definition"],
    difficulty: "easy",
    statement: "La trama organiza acontecimientos.",
    isTrue: true,
    explanation: "La trama es la secuencia de acontecimientos."
  }
];

const repaired = addDeterministicArcadeModeRepairs(existing, items);
const matches = repaired.filter(activity => activity.kind === "match");
const clozes = repaired.filter(activity => activity.kind === "cloze");

assert.ok(matches.length >= 3, "crea una ronda mínima de Match cuando falta contenido");
assert.ok(clozes.length >= 3, "crea una ronda mínima de Cloze cuando falta contenido");
assert.ok(repaired.filter(activity => activity.kind === "speed").length >= 3, "completa una ronda mínima de Speed cuando falta contenido");
assert.equal(matches[0].tool, "arcade", "Match queda dentro de LumoArcade");
assert.equal(clozes[0].tool, "arcade", "Cloze queda dentro de LumoArcade");
assert.equal(matches[0].knowledgeItemIds.length, 1, "Match conserva trazabilidad a un concepto");
assert.equal(clozes[0].knowledgeItemIds.length, 1, "Cloze conserva trazabilidad a un concepto");
assert.match((clozes[0] as any).sentenceWithBlank, /\[BLANK\]/, "Cloze conserva el espacio de respuesta");
assert.ok((clozes[0] as any).distractors.length > 0, "Cloze tiene opciones alternativas");
assert.equal(repaired.filter(activity => activity.kind === "quiz").length, 1, "no duplica el Quiz existente");
assert.ok(repaired.filter(activity => activity.kind === "speed").length >= 3, "mantiene una ronda mínima de Velocidad");

console.log("[OK] Cobertura mínima de las tres modalidades de LumoArcade verificada.");
