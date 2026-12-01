import crypto from "crypto";
import dotenv from "dotenv";
import { createSmaAsrClient } from "../sma/asrClient";
import { SMA_ASR_TABLES } from "../sma/asrTables";
import { SmaMasterRepository } from "../sma/masterRepository";
import { SmaExamRepository } from "../sma/repository";
import type { SmaExamEvaluation, SmaExamPackage, SmaUnitKnowledgeMaster } from "../../src/smaExamTypes";

dotenv.config({ path: ".env.local", quiet: true });

const courseId = `asr-persistence-test-course-${crypto.randomUUID()}`;
const unitId = `asr-persistence-test-unit-${crypto.randomUUID()}`;
const masterId = `asr-persistence-test-master-${crypto.randomUUID()}`;
const packageId = `asr-persistence-test-package-${crypto.randomUUID()}`;
const interactionId = `asr-persistence-test-interaction-${crypto.randomUUID()}`;

const now = new Date().toISOString();
const conceptId = "asr-persistence-test-concept";
const coverageItemId = "asr-persistence-test-coverage";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function buildMaster(): SmaUnitKnowledgeMaster {
  return {
    id: masterId,
    courseId,
    unitId,
    version: 1,
    generatorVersion: "asr-persistence-test-generator",
    provider: "test",
    model: "test-model",
    sourceFingerprint: "asr-persistence-test-fingerprint",
    status: "ready",
    generatedAt: now,
    updatedAt: now,
    includedLessonIds: ["asr-persistence-test-lesson"],
    concepts: [{
      id: conceptId,
      name: "Concepto de prueba",
      importance: "high",
      definition: "Definición de prueba.",
      application: "Aplicación de prueba.",
      lessonIds: ["asr-persistence-test-lesson"],
      sourceFragmentIds: ["asr-persistence-test-fragment"]
    }],
    bridges: [],
    antipatterns: [],
    rubric: {
      expert: { label: "Experto", description: "Demuestra el concepto.", minimumScore: 0.8 },
      competent: { label: "Competente", description: "Aplica el concepto.", minimumScore: 0.6 },
      insufficient: { label: "Insuficiente", description: "No demuestra el concepto.", minimumScore: 0 }
    },
    transferContexts: [],
    coverage: {
      requiredConceptIds: [conceptId],
      supportingConceptIds: [],
      includedLessonIds: ["asr-persistence-test-lesson"]
    },
    sourceFragmentOverlapHashes: {},
    isCurrent: true
  };
}

function buildPackage(): SmaExamPackage {
  return {
    id: packageId,
    courseId,
    unitId,
    masterId,
    masterVersion: 1,
    methodId: "asr-persistence-test-method",
    methodVersion: "1",
    methodIds: ["asr-persistence-test-method"],
    plan: {
      plannerId: "asr-persistence-test-planner",
      plannerVersion: "1",
      blocks: [{
        order: 1,
        methodId: "asr-persistence-test-method",
        methodVersion: "1",
        methodName: "Prueba de persistencia",
        reason: "Verificar el recorrido completo de guardado."
      }]
    },
    generatorVersion: "asr-persistence-test-generator",
    evaluatorVersion: "asr-persistence-test-evaluator",
    provider: "test",
    model: "test-model",
    sourceFingerprint: "asr-persistence-test-fingerprint",
    status: "ready",
    generatedAt: now,
    updatedAt: now,
    includedLessonIds: ["asr-persistence-test-lesson"],
    caseTitle: "Caso de persistencia",
    caseNarrative: "Caso controlado para verificar el recorrido del SMA.",
    selectionReason: "Prueba técnica aislada.",
    scenarioKeys: ["asr-persistence-test-scenario"],
    coverage: {
      items: [{
        id: coverageItemId,
        label: "Cobertura de prueba",
        importance: "high",
        lessonIds: ["asr-persistence-test-lesson"],
        sourceFragmentIds: ["asr-persistence-test-fragment"]
      }],
      coveredItemIds: [],
      uncoveredItemIds: [coverageItemId],
      includedLessonIds: ["asr-persistence-test-lesson"]
    },
    interactions: [{
      id: interactionId,
      packageId,
      position: 1,
      interactionType: "chat",
      prompt: "¿Qué decisión tomarías en este caso?",
      title: "Decisión",
      stimulus: "Situación de prueba.",
      choices: [],
      responseInstruction: "Responde brevemente.",
      scenarioKey: "asr-persistence-test-scenario",
      methodId: "asr-persistence-test-method",
      methodVersion: "1",
      coverageItemIds: [coverageItemId],
      requiredLessonIds: ["asr-persistence-test-lesson"],
      sourceFragmentIds: ["asr-persistence-test-fragment"],
      rubric: [{ id: "criterion-1", label: "Aplicación", description: "Aplica el concepto.", weight: 1 }],
      referenceAnswerOutline: ["Debe demostrar la aplicación del concepto."]
    }],
    version: 1,
    isCurrent: true
  };
}

const evaluation: SmaExamEvaluation = {
  verdict: "complete",
  score: 1,
  strengths: "Demuestra el concepto.",
  gaps: "",
  feedback: "Respuesta correcta en la prueba controlada.",
  evaluatedCoverageItemIds: [coverageItemId],
  evaluatorVersion: "asr-persistence-test-evaluator",
  model: "test-model",
  sourceFragmentIds: ["asr-persistence-test-fragment"],
  evaluatedAt: now
};

async function cleanup(client: ReturnType<typeof createSmaAsrClient>): Promise<void> {
  await client.from(SMA_ASR_TABLES.packages).delete().eq("id", packageId);
  await client.from(SMA_ASR_TABLES.masters).delete().eq("id", masterId);
}

async function main(): Promise<void> {
  const client = createSmaAsrClient();
  const masterRepository = new SmaMasterRepository(client);
  const examRepository = new SmaExamRepository(client);
  try {
    const savedMaster = await masterRepository.save(buildMaster());
    assert(savedMaster.isCurrent, "El Documento Maestro de ASR no quedó vigente.");

    const savedPackage = await examRepository.savePackage(buildPackage());
    assert(savedPackage.isCurrent, "El paquete oficial de ASR no quedó vigente.");
    assert((await examRepository.getCurrentPackage(courseId, unitId))?.id === packageId, "El paquete no se pudo leer después de guardarlo.");

    const attempt = await examRepository.createAttempt(courseId, unitId, savedPackage, "asr-persistence-test-profile");
    const saved = await examRepository.saveAnswerAndEvaluation(
      attempt,
      savedPackage.interactions[0],
      "Respuesta controlada de prueba.",
      "asr-persistence-test-submission",
      evaluation
    );
    assert(saved.answer.evaluation?.verdict === "complete", "La evaluación no se guardó o no se pudo leer.");
    assert(saved.attempt.status === "completed", "El intento no se cerró después de evaluar su única interacción.");

    const replay = await examRepository.saveAnswerAndEvaluation(
      saved.attempt,
      savedPackage.interactions[0],
      "Respuesta controlada de prueba.",
      "asr-persistence-test-submission",
      evaluation
    );
    assert(replay.answer.id === saved.answer.id, "La repetición no respetó la misma respuesta.");
    assert(replay.attempt.status === "completed", "La repetición alteró el estado del intento.");

    console.log(JSON.stringify({
      ok: true,
      verified: ["master", "package", "attempt", "answer", "evaluation", "atomic_replay"],
      cleaned: false
    }));
  } finally {
    await cleanup(client);
    console.log(JSON.stringify({ cleaned: true }));
  }
}

main().catch(error => {
  console.error(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : "error desconocido" }));
  process.exitCode = 1;
});
