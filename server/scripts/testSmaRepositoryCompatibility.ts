import assert from "node:assert/strict";
import { SmaExamInteraction, SmaExamPackage } from "../../src/smaExamTypes";
import { SmaExamRepository } from "../sma/repository";
import { SMA_ASR_TABLES } from "../sma/asrTables";

const interaction: SmaExamInteraction = {
  id: "interaction-compatibility",
  packageId: "package-compatibility",
  position: 1,
  interactionType: "chat",
  title: "Una decisión concreta",
  stimulus: "Una situación concreta que permite evaluar la decisión.",
  choices: [
    { id: "A", label: "Opción A", text: "Elegir la primera alternativa." },
    { id: "B", label: "Opción B", text: "Elegir la segunda alternativa." },
    { id: "C", label: "Opción C", text: "Elegir la tercera alternativa." }
  ],
  correctChoiceId: "B",
  prompt: "¿Qué alternativa corresponde?",
  responseInstruction: "Elige y justifica.",
  scenarioKey: "compatibility",
  methodId: "integrated_case",
  methodVersion: "4.6.0-mil-single-decision-choices",
  coverageItemIds: ["C1"],
  requiredLessonIds: ["L1"],
  sourceFragmentIds: ["F1"],
  rubric: [{ id: "choice", label: "Elección", description: "Elige.", weight: 1 }],
  referenceAnswerOutline: ["correctChoiceId:B", "C1: evidencia privada."]
};

const examPackage = {
  id: "package-compatibility",
  courseId: "course-compatibility",
  unitId: "unit-compatibility",
  masterId: "master-compatibility",
  masterVersion: 1,
  methodId: "integrated_case",
  methodVersion: "4.6.0-mil-single-decision-choices",
  methodIds: ["integrated_case"],
  plan: { plannerId: "planner", plannerVersion: "1", blocks: [] },
  generatorVersion: "4.6.0-sma1-single-decision-choices",
  evaluatorVersion: "2.2.0-private-correct-choice",
  provider: "openrouter",
  model: "test",
  sourceFingerprint: "fingerprint",
  status: "ready",
  generatedAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString(),
  includedLessonIds: ["L1"],
  caseTitle: "",
  caseNarrative: "",
  selectionReason: "",
  scenarioKeys: ["compatibility"],
  coverage: { items: [], coveredItemIds: ["C1"], uncoveredItemIds: [], includedLessonIds: ["L1"] },
  interactions: [interaction],
  version: 1,
  isCurrent: false
} satisfies SmaExamPackage;

let interactionInsertAttempts = 0;
const interactionRows: Array<Record<string, unknown>> = [];

function queryResult(result: { data?: unknown; error?: { message?: string } | null }): any {
  const chain: any = {
    select: () => chain,
    update: () => chain,
    delete: () => chain,
    eq: () => chain,
    neq: () => chain,
    order: () => chain,
    maybeSingle: () => Promise.resolve(result),
    then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve(result).then(resolve, reject)
  };
  return chain;
}

const client = {
  from(table: string): any {
    if (table === SMA_ASR_TABLES.packages) {
      return {
        select: () => queryResult({ data: null, error: null }),
        insert: () => Promise.resolve({ error: null }),
        update: () => queryResult({ error: null }),
        delete: () => queryResult({ error: null })
      };
    }
    if (table === SMA_ASR_TABLES.interactions) {
      return {
        insert: (rows: Array<Record<string, unknown>>) => {
          interactionInsertAttempts += 1;
          interactionRows.push(...rows);
          return Promise.resolve(interactionInsertAttempts === 1
            ? { error: { message: `Could not find the 'correct_choice_id' column of '${SMA_ASR_TABLES.interactions}' in the schema cache` } }
            : { error: null });
        }
      };
    }
    if (table === SMA_ASR_TABLES.attempts) {
      return { update: () => queryResult({ error: null }) };
    }
    throw new Error(`Tabla inesperada: ${table}`);
  }
};

const saved = await new SmaExamRepository(client as any).savePackage(examPackage);
assert.equal(saved.isCurrent, true);
assert.equal(interactionInsertAttempts, 2);
assert.equal(interactionRows[0].correct_choice_id, "B");
assert.equal("correct_choice_id" in interactionRows[1], false);

console.log("OK: SMA guarda con la columna nueva y continúa con el esquema actual cuando Supabase aún no la conoce.");
