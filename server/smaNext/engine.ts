import type { SmaMasterConcept, SmaUnitKnowledgeMaster } from "../../src/smaExamTypes";
import type { SmaNextResult } from "../../src/smaNextTypes";

export interface SmaNextAi {
  provider: "openrouter";
  model: string;
  generate(stage: "questions" | "review" | "answer", input: unknown): Promise<string>;
}

interface Target {
  id: string;
  label: string;
  expectation: string;
  evidence: string[];
}

interface Slot {
  id: string;
  targets: Target[];
}

export interface SmaNextQuestion extends Slot {
  scenarioKey: string;
  prompt: string;
}

export class SmaNextInvalidOutput extends Error {}

const EXPECTED = new Set(["demonstrated", "partial", "wrong", "missing"]);

function normalized(text: string): string {
  return text.normalize("NFD").toLowerCase().replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function evidenceFor(ids: string[], fragments: ReadonlyMap<string, string>): string[] {
  return [...new Set(ids)].flatMap(id => {
    const text = fragments.get(id)?.trim();
    return text ? [text.slice(0, 1800)] : [];
  }).slice(0, 2);
}

function conceptTarget(concept: SmaMasterConcept, fragments: ReadonlyMap<string, string>): Target {
  return {
    id: concept.id, label: concept.name, expectation: [concept.definition, concept.application].filter(Boolean).join(". "),
    evidence: evidenceFor(concept.sourceFragmentIds, fragments)
  };
}

export function planSmaNext(master: SmaUnitKnowledgeMaster, fragments: ReadonlyMap<string, string>, demonstrated: string[] = []): Slot[] {
  const covered = new Set(demonstrated);
  const objectiveIds = new Set(master.coverage.requiredConceptIds.length
    ? master.coverage.requiredConceptIds : master.coverage.supportingConceptIds);
  const included = master.concepts.filter(concept => objectiveIds.has(concept.id));
  const names = new Map(included.map(concept => [concept.id, concept.name]));
  const concepts = included.map(concept => conceptTarget(concept, fragments));
  const bridges = master.bridges
    .filter(bridge => objectiveIds.has(bridge.conceptAId) && objectiveIds.has(bridge.conceptBId))
    .map(bridge => ({
      id: bridge.id,
      label: names.get(bridge.conceptAId) + " y " + names.get(bridge.conceptBId),
      expectation: bridge.description,
      evidence: evidenceFor(bridge.sourceFragmentIds, fragments)
    }));
  if (concepts.length === 0 || concepts.length !== objectiveIds.size) {
    throw new Error("El Documento Maestro no contiene todos los objetivos evaluables.");
  }
  const goals = [...concepts, ...bridges].filter(target => !covered.has(target.id));
  if (goals.some(target => target.evidence.length === 0)) {
    throw new Error("Hay objetivos del Documento Maestro sin respaldo en las lecciones originales.");
  }
  const slots: Slot[] = [];
  for (let index = 0; index < goals.length; index += 2) {
    slots.push({ id: "q" + (slots.length + 1), targets: goals.slice(index, index + 2) });
  }
  return slots;
}

function parseRows(raw: string): Record<string, unknown>[] {
  try {
    const clean = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    const parsed: unknown = JSON.parse(clean);
    if (Array.isArray(parsed) && parsed.every(item => item && typeof item === "object" && !Array.isArray(item))) {
      return parsed;
    }
  } catch {
    // The provider error returned to the student must never include the raw answer.
  }
  throw new SmaNextInvalidOutput("El proveedor no entregó una lista JSON válida.");
}

function copiedFromMaterial(prompt: string, targets: Target[]): boolean {
  const words = normalized(prompt).split(" ");
  if (words.length < 12) return false;
  const sources = targets.flatMap(target => target.evidence).map(normalized);
  return words.slice(0, words.length - 11).some((_, index) => {
    const segment = words.slice(index, index + 12).join(" ");
    return sources.some(source => (" " + source + " ").includes(" " + segment + " "));
  });
}

export async function prepareSmaNext(
  slots: Slot[], recent: Array<Pick<SmaNextQuestion, "scenarioKey" | "prompt">>, ai: SmaNextAi
): Promise<SmaNextQuestion[]> {
  const accepted = new Map<string, SmaNextQuestion>();
  const scenarios = new Set(recent.map(question => normalized(question.scenarioKey)));
  const prompts = new Set(recent.map(question => normalized(question.prompt)));
  async function draft(batch: Slot[], rounds: number, rejected: Record<string, string> = {}) {
    let pending = batch;
    for (let round = 0; round < rounds && pending.length; round++) {
      const byId = new Map(pending.map(slot => [slot.id, slot]));
      const raw = await ai.generate("questions", {
        slots: pending, avoidScenarios: [...scenarios].slice(-35), rejected
      });
      let rows: Record<string, unknown>[];
      try {
        rows = parseRows(raw);
      } catch (error) {
        if (!(error instanceof SmaNextInvalidOutput)) throw error;
        rows = [];
      }
      const submitted = new Set<string>();
      const provisional: SmaNextQuestion[] = [];
      const localScenarios = new Set<string>();
      const localPrompts = new Set<string>();
      for (const row of rows) {
        const id = typeof row.slotId === "string" ? row.slotId : "";
        const slot = byId.get(id);
        if (!slot || submitted.has(id)) continue;
        submitted.add(id);
        const prompt = typeof row.prompt === "string" ? row.prompt.trim() : "";
        const scenarioKey = typeof row.scenarioKey === "string" ? row.scenarioKey.trim() : "";
        const scenario = normalized(scenarioKey);
        const wording = normalized(prompt);
        if (prompt.length < 55 || prompt.length > 500 || !scenario || scenarioKey.length > 100 ||
            scenarios.has(scenario) || prompts.has(wording) || localScenarios.has(scenario) ||
            localPrompts.has(wording) || copiedFromMaterial(prompt, slot.targets)) {
          rejected[id] = "Escenario o pregunta repetida, copiada o fuera de longitud. Redacta una situación distinta.";
          continue;
        }
        localScenarios.add(scenario);
        localPrompts.add(wording);
        provisional.push({ ...slot, scenarioKey, prompt });
      }
      if (provisional.length) {
        const rawReview = await ai.generate("review", { questions: provisional });
        let reviews: Record<string, unknown>[];
        try { reviews = parseRows(rawReview); }
        catch (error) {
          if (!(error instanceof SmaNextInvalidOutput)) throw error;
          reviews = [];
        }
        for (const question of provisional) {
          const matches = reviews.filter(review => review.slotId === question.id);
          const review = matches[0];
          if (matches.length !== 1 || review?.valid !== "yes") {
            rejected[question.id] = typeof review?.reason === "string"
              ? review.reason.slice(0, 180) : "La revisión no confirmó que se evaluaran todos los objetivos.";
            continue;
          }
          scenarios.add(normalized(question.scenarioKey));
          prompts.add(normalized(question.prompt));
          accepted.set(question.id, question);
        }
      }
      pending = pending.filter(slot => !accepted.has(slot.id));
      for (const slot of pending) rejected[slot.id] ||= "Faltó una pregunta válida para este objetivo.";
    }
    return { pending, rejected };
  }

  const replacements = new Map<string, Slot[]>();
  const fallbackReasons: Record<string, string> = {};
  for (let index = 0; index < slots.length; index += 4) {
    const { pending, rejected } = await draft(slots.slice(index, index + 4), 2);
    if (!pending.length) continue;
    const fallback = pending.flatMap(slot => {
      const singleTargets = slot.targets.length === 1 ? [slot] : slot.targets.map((target, index) => ({
        id: `${slot.id}-${index + 1}`, targets: [target]
      }));
      replacements.set(slot.id, singleTargets);
      for (const single of singleTargets) {
        fallbackReasons[single.id] = `Evalúa solo su objetivo con una situación sencilla y una acción explícita. ${rejected[slot.id]}`;
      }
      return singleTargets;
    });
    console.info("[SMA prueba] Reparación por objetivo", { rejected: pending.length, objectives: fallback.length });
    for (let index = 0; index < fallback.length; index += 4) {
      const { pending: unresolved } = await draft(fallback.slice(index, index + 4), 3, fallbackReasons);
      if (unresolved.length) throw new SmaNextInvalidOutput("Quedaron objetivos sin una pregunta válida. No se guardó un examen incompleto.");
    }
  }
  return slots.flatMap(slot => (replacements.get(slot.id) ?? [slot]).map(resolved => accepted.get(resolved.id)!));
}

export async function evaluateSmaNext(question: SmaNextQuestion, answer: string, ai: SmaNextAi): Promise<
  SmaNextResult & { demonstrated: string[]; criteria: { targetId: string; status: string; evidence: string; gap: string }[] }
> {
  const segments = answer.trim().split(/(?<=[.!?])\s+|[;\r\n]+/u).map(text => text.trim()).filter(Boolean);
  const studentText = segments.map((text, index) => ({ id: "s" + (index + 1), text }));
  const evidenceById = new Map(studentText.map(segment => [segment.id, segment.text]));
  const rows = parseRows(await ai.generate("answer", {
    question: { prompt: question.prompt, targets: question.targets.map(({ id, expectation }) => ({ id, expectation })) },
    studentText
  }));
  const expectedIds = new Set(question.targets.map(target => target.id));
  if (rows.length !== expectedIds.size ||
      new Set(rows.map(row => row.targetId)).size !== expectedIds.size ||
      rows.some(row => typeof row.targetId !== "string" || !expectedIds.has(row.targetId) ||
        typeof row.status !== "string" || !EXPECTED.has(row.status) ||
        typeof row.evidenceId !== "string" || typeof row.excerpt !== "string" ||
        typeof row.gap !== "string" || (row.status === "demonstrated" ? !!row.gap.trim() : !row.gap.trim()))) {
    throw new SmaNextInvalidOutput("La corrección debe incluir exactamente un resultado válido por cada criterio.");
  }
  const cited = new Set<string>();
  const evidenceByTarget = new Map<string, string>();
  for (const row of rows) {
    if (row.status === "missing") continue;
    const segment = evidenceById.get(String(row.evidenceId));
    const reference = String(row.evidenceId);
    const submittedExcerpt = String(row.excerpt).trim();
    const excerpt = submittedExcerpt === reference ? "" : submittedExcerpt;
    const normalizedExcerpt = normalized(excerpt);
    const evidence = excerpt || segment;
    const key = normalized(evidence || "");
    if (!segment || !key || cited.has(key) ||
        (excerpt && (!normalizedExcerpt || !(" " + normalized(segment) + " ").includes(" " + normalizedExcerpt + " ")))) {
      throw new SmaNextInvalidOutput("La corrección no señaló evidencia válida y específica en la respuesta.");
    }
    cited.add(key);
    evidenceByTarget.set(String(row.targetId), evidence!);
  }
  const demonstrated = rows.filter(row => row.status === "demonstrated").map(row => String(row.targetId));
  const points = demonstrated.length + rows.filter(row => row.status === "partial").length * 0.5;
  return {
    score: Math.round(100 * points / expectedIds.size),
    verdict: demonstrated.length === expectedIds.size ? "complete" : points > 0 ? "partial" : "incorrect",
    demonstrated,
    criteria: rows.map(row => ({
      targetId: String(row.targetId), status: String(row.status),
      evidence: evidenceByTarget.get(String(row.targetId)) || "", gap: String(row.gap).trim().slice(0, 320)
    })),
    feedback: question.targets.map(target => {
      const row = rows.find(result => result.targetId === target.id)!;
      const detail = row.status === "demonstrated"
        ? "Evidencia en tu respuesta: «" + evidenceByTarget.get(target.id) + "»"
        : String(row.gap).trim();
      return target.label + " — " + detail.slice(0, 320);
    })
  };
}
