import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { evaluateSmaNext, planSmaNext, prepareSmaNext } from "../smaNext/engine";
import type { SmaUnitKnowledgeMaster } from "../../src/smaExamTypes";
import type { SmaNextAi } from "../smaNext/engine";
import { answerSmaNext, smaNextView, startSmaNext } from "../smaNext/exam";
import { SmaNextPreviewStore } from "../smaNext/previewStore";
import { generateStructuredJson, AIProviderRequestError } from "../knowledge/aiProviderRuntime";
import { getSmaNextProvider } from "../smaNext/provider";

const material = "La destilación separa líquidos por su punto de ebullición. La condensación recupera el vapor como líquido.";
const master = {
  includedLessonIds: ["lab"],
  coverage: { requiredConceptIds: ["distill", "condense"], supportingConceptIds: [], includedLessonIds: ["lab"] },
  concepts: [
    { id: "distill", name: "Destilación", importance: "critical", definition: "Separación por ebullición", lessonIds: ["lab"], sourceFragmentIds: ["f1"] },
    { id: "condense", name: "Condensación", importance: "high", definition: "Recuperación del vapor", lessonIds: ["lab"], sourceFragmentIds: ["f1"] }
  ],
  bridges: [{ id: "sequence", conceptAId: "distill", conceptBId: "condense", description: "El vapor de la separación se recupera al enfriarse", lessonIds: ["lab"], sourceFragmentIds: ["f1"] }]
} as SmaUnitKnowledgeMaster;

const fragments = new Map([["f1", material]]);
const slots = planSmaNext(master, fragments);
const targets = slots.flatMap(slot => slot.targets);
assert.deepEqual(new Set(targets.map(target => target.id)), new Set(["distill", "condense", "sequence"]));

const candidates = [
  { slotId: slots[0].id, scenarioKey: "columna-laboratorio", prompt: "Una técnica debe separar dos líquidos con distintos puntos de ebullición y recoger el que sale primero. Explica cómo harías la separación y cómo recogerías ese líquido." },
  { slotId: slots[1].id, scenarioKey: "recuperacion-hospital", prompt: "En un hospital se escapa el vapor después de separar dos líquidos. ¿Qué equipo añadirías y cómo comprobarías que recupera el líquido?" }
];
let generations = 0;
const ai: SmaNextAi = {
  provider: "openrouter", model: "fixture",
  generate: async (stage, input) => {
    if (stage === "questions") {
      generations++;
      const ids = (input as { slots: { id: string }[] }).slots.map(slot => slot.id);
      if (generations === 2) assert.deepEqual(ids, [slots[1].id]);
      return JSON.stringify(generations === 1 ? [candidates[0]] : [candidates[1]]);
    }
    const reviewed = (input as { questions: { id: string }[] }).questions;
    return JSON.stringify(reviewed.map(question => ({ slotId: question.id, valid: "yes", reason: "" })));
  }
};
const questions = await prepareSmaNext(slots, [], ai);
assert.equal(generations, 2);
assert.equal(questions.length, 2);
assert.equal(questions[0].prompt, candidates[0].prompt);
const answer = "Separaría al hervir. Recuperaría el vapor al enfriarlo.";
const evaluate = (statuses: string[]) => ({
  ...ai,
  generate: async () => JSON.stringify(questions[0].targets.map((target, index) => ({
    targetId: target.id, status: statuses[index],
    evidenceId: statuses[index] === "missing" ? "" : ["s1", "s2"][index], excerpt: "",
    feedback: "Evidencia revisada.", gap: statuses[index] === "demonstrated" ? "" : "Explica mejor este paso."
  })))
});
const partial = await evaluateSmaNext(questions[0], answer, evaluate(["demonstrated", "partial"]));
assert.equal(partial.verdict, "partial");
assert.equal(partial.score, 75);
assert.equal(partial.demonstrated.length, 1);
const repeatedReference = await evaluateSmaNext(questions[0], answer, { ...ai, generate: async () => JSON.stringify(
  questions[0].targets.map((target, index) => ({
    targetId: target.id, status: "demonstrated", evidenceId: "s" + (index + 1),
    excerpt: "s" + (index + 1), gap: ""
  }))
) });
assert.equal(repeatedReference.score, 100);
assert.ok(repeatedReference.criteria[0].evidence.includes("hervir"));
const wrong = await evaluateSmaNext(questions[0], answer, evaluate(["wrong", "missing"]));
assert.equal(wrong.verdict, "incorrect");
assert.equal(wrong.score, 0);
assert.deepEqual(planSmaNext(master, fragments, partial.demonstrated).flatMap(slot => slot.targets).map(target => target.id),
  targets.filter(target => !partial.demonstrated.includes(target.id)).map(target => target.id));
await assert.rejects(evaluateSmaNext(questions[0], answer, { ...ai, generate: async () => "[]" }), /cada criterio/);
await assert.rejects(evaluateSmaNext(questions[0], answer, { ...ai, generate: async () => JSON.stringify(
  questions[0].targets.map(target => ({ targetId: target.id, status: "demonstrated", evidenceId: "s1", excerpt: "texto inventado", gap: "" }))
) }), /evidencia/);
await assert.rejects(evaluateSmaNext(questions[0], answer, { ...ai, generate: async () => JSON.stringify(
  questions[0].targets.map(target => ({ targetId: target.id, status: "demonstrated", evidenceId: "s1", excerpt: "", gap: "" }))
) }), /evidencia/);
await assert.rejects(prepareSmaNext(slots, [], { ...ai, generate: async stage => JSON.stringify(
  stage === "questions" ? candidates : candidates.map(item => ({ slotId: item.slotId, valid: "no", reason: "El caso no cubre el objetivo." }))
) }), /sin una pregunta válida/);
const recoveredQuestions = await prepareSmaNext(slots.slice(0, 1), [], {
  ...ai,
  async generate(stage, input) {
    if (stage === "questions") {
      const { slots: requested } = input as { slots: typeof slots };
      return JSON.stringify(requested.map(slot => ({
        slotId: slot.id,
        scenarioKey: `caso-${slot.id}`,
        prompt: `¿Cómo aplicarías ${slot.targets[0].label} para resolver un problema práctico en el laboratorio?`
      })));
    }
    const { questions: reviewed } = input as { questions: typeof questions };
    return JSON.stringify(reviewed.map(question => ({
      slotId: question.id, valid: question.targets.length === 1 ? "yes" : "no", reason: "Evalúa por separado."
    })));
  }
});
assert.deepEqual(recoveredQuestions.map(question => question.targets.map(target => target.id)), [["distill"], ["condense"]]);
assert.equal(new Set(recoveredQuestions.map(question => question.id)).size, 2);
const testFolder = await mkdtemp(join(tmpdir(), "lumostudy-sma-next-test-"));
try {
  const store = new SmaNextPreviewStore(testFolder);
  const state = await store.read("c1", "u1");
  const source = { fragments, unitTitle: "Química", sourceFingerprint: "original" };
  let evaluations = 0;
  const simulation: SmaNextAi = {
    ...ai,
    generate: async (stage, input) => {
      if (stage === "questions") {
        const request = input as { slots: { id: string }[]; avoidScenarios: string[] };
        const alternative = request.avoidScenarios.length >= 2;
        return JSON.stringify(request.slots.map((slot, index) => ({
          slotId: slot.id,
          scenarioKey: alternative ? "entrenamiento-" + index : candidates[index].scenarioKey,
          prompt: alternative
            ? "En una planta piloto se dañó el sistema de enfriamiento. ¿Qué cambios harías para recuperar la fracción deseada?"
            : candidates[index].prompt
        })));
      }
      if (stage === "review") {
        return JSON.stringify((input as { questions: { id: string }[] }).questions.map(question => ({
          slotId: question.id, valid: "yes", reason: ""
        })));
      }
      evaluations++;
      const { question } = input as { question: typeof questions[number] };
      return JSON.stringify(question.targets.map(target => ({
        targetId: target.id, status: target.id === "distill" ? "demonstrated" : "missing",
        evidenceId: target.id === "distill" ? "s1" : "", excerpt: "",
        gap: target.id === "distill" ? "" : "Falta explicar este objetivo."
      })));
    }
  };
  const attempt = await startSmaNext(state, source, master, simulation, "initial");
  assert.equal(smaNextView(attempt)?.pending.length, 0);
  assert.equal(smaNextView(attempt)?.questionCount, 2);
  assert.ok(!JSON.stringify(smaNextView(attempt)).includes("Separación por ebullición"));
  await store.save("c1", "u1", state);
  const loaded = await new SmaNextPreviewStore(testFolder).read("c1", "u1");
  assert.equal(loaded.attempts[0].id, attempt.id);
  const opened = loaded.attempts[0];
  const submission = { questionId: opened.questions[0].id, submissionId: "test-submit-1", answer };
  await assert.rejects(answerSmaNext(opened, "changed-source", submission, () => simulation), /material cambió/);
  await assert.rejects(answerSmaNext(opened, "original", submission, () => ({
    ...simulation, generate: async () => { throw new Error("Simulación de fallo del proveedor"); }
  })), /fallo del proveedor/);
  assert.equal(opened.answers.length, 0);
  assert.equal(await answerSmaNext(opened, "original", submission, () => simulation), true);
  await store.save("c1", "u1", loaded);
  const restored = (await store.read("c1", "u1")).attempts[0];
  assert.equal(await answerSmaNext(restored, "original", submission, () => simulation), false);
  assert.equal(evaluations, 1);
  assert.equal(restored.answers.length, 1);
  assert.equal(await answerSmaNext(opened, "original", {
    questionId: opened.questions[1].id, submissionId: "test-submit-2", answer
  }, () => simulation), true);
  assert.deepEqual(smaNextView(opened)?.pending.map(item => item.id), ["condense", "sequence"]);
  await assert.rejects(startSmaNext(loaded, { ...source, sourceFingerprint: "updated" }, master, simulation, "reinforcement", opened.id), /material vigente/);
  const reinforcement = await startSmaNext(loaded, source, master, simulation, "reinforcement", opened.id);
  assert.deepEqual(reinforcement.questions.flatMap(question => question.targets.map(target => target.id)), ["condense", "sequence"]);
  assert.equal((await startSmaNext(loaded, source, master, simulation, "reinforcement", opened.id)).id, reinforcement.id);
  assert.equal(loaded.attempts.length, 2);
} finally {
  await rm(testFolder, { recursive: true, force: true });
}

const originalFetch = globalThis.fetch;
const originalKey = process.env.OPENROUTER_API_KEY;
try {
  process.env.OPENROUTER_API_KEY = "fixture";
  globalThis.fetch = async (url, options) => {
    assert.equal(url, "https://openrouter.ai/api/v1/chat/completions");
    const body = JSON.parse(String(options?.body));
    assert.equal(body.model, "openai/gpt-oss-120b");
    assert.deepEqual(body.provider, { require_parameters: true, max_price: { prompt: 0.06, completion: 0.30 } });
    const schema = body.response_format.json_schema.schema;
    assert.deepEqual(schema.required, ["items"]);
    return Response.json({ choices: [{ message: { content: '{"items":[{"slotId":"slot"}]}' }, finish_reason: "stop" }] });
  };
  assert.deepEqual(JSON.parse(await getSmaNextProvider().ai.generate("questions", {})), [{ slotId: "slot" }]);
  const calls: number[] = [];
  globalThis.fetch = async (_url, options) => {
    const prompt = JSON.parse(JSON.parse(String(options?.body)).messages.at(-1).content);
    const group = prompt.slots ?? prompt.questions;
    calls.push(group.length);
    return Response.json({ choices: [{
      finish_reason: group.length > 2 ? "length" : "stop",
      message: { content: JSON.stringify({ items: group.map((item: { id: string }) => ({ slotId: item.id })) }) }
    }] });
  };
  const group = ["a", "b", "c", "d"].map(id => ({ id }));
  const protectedProvider = getSmaNextProvider().ai;
  for (const stage of ["questions", "review"] as const) {
    const result = await protectedProvider.generate(stage, stage === "questions" ? { slots: group } : { questions: group });
    assert.deepEqual(JSON.parse(result), group.map(item => ({ slotId: item.id })));
  }
  assert.deepEqual(calls, [4, 2, 2, 4, 2, 2]);

  globalThis.fetch = async (_url, options) => {
    assert.equal(JSON.parse(String(options?.body)).max_tokens, 16384);
    return new Response("contenido privado", { status: 402 });
  };
  await assert.rejects(generateStructuredJson({ prompt: "Prueba", maxTokens: 99999 }), error =>
    error instanceof AIProviderRequestError && error.status === 402 && !error.message.includes("contenido privado"));
} finally {
  globalThis.fetch = originalFetch;
  if (originalKey === undefined) delete process.env.OPENROUTER_API_KEY;
  else process.env.OPENROUTER_API_KEY = originalKey;
}
console.log("SMA nuevo: cobertura, reparación dirigida, corrección parcial, evidencia, refuerzo y conexión fija.");
