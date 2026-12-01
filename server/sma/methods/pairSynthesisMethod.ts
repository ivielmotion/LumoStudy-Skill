import crypto from "crypto";
import { AIProvider, getAIProvider } from "../../knowledge/lessonAnalyzer";
import { SmaExamEvaluation, SmaExamInteraction, SmaUnitKnowledgeMaster } from "../../../src/smaExamTypes";
import { SmaEligibility, SmaMethodContext, SmaPedagogicalMethod, SmaPreparedMethodResult } from "../methodContract";
import { selectTransferContexts } from "../scenarioSelector";
import { evaluateInteractionWithAdaptiveCoverage } from "../adaptiveEvaluationAdapter";

const METHOD_ID = "pair_synthesis";
const METHOD_VERSION = "1.1.1";

interface PairPlanItem {
  position: number;
  conceptIds: string[];
  scenarioKey: string;
}

export interface PairSynthesisMethodOptions {
  provider?: AIProvider;
}

const generationSchema = {
  type: "object",
  properties: {
    interactions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          position: { type: "integer" },
          title: { type: "string" },
          stimulus: { type: "string" },
          scenarioKey: { type: "string" },
          choices: {
            type: "array",
            items: { type: "object", properties: { id: { type: "string" }, label: { type: "string" }, text: { type: "string" } }, required: ["id", "label", "text"] }
          },
          correctChoiceId: { type: "string" },
          prompt: { type: "string" },
          conceptIds: { type: "array", items: { type: "string" } },
          rubric: {
            type: "array",
            items: {
              type: "object",
              properties: { id: { type: "string" }, label: { type: "string" }, description: { type: "string" }, weight: { type: "number" } },
              required: ["id", "label", "description", "weight"]
            }
          },
          referenceAnswerOutline: { type: "array", items: { type: "string" } }
        },
        required: ["position", "title", "stimulus", "scenarioKey", "choices", "correctChoiceId", "prompt", "conceptIds", "rubric", "referenceAnswerOutline"]
      }
    }
  },
  required: ["interactions"]
};

function cleanJson(raw: string): string {
  return raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
}

function targetConceptIds(master: SmaUnitKnowledgeMaster): string[] {
  return [...new Set([...master.coverage.requiredConceptIds, ...master.coverage.supportingConceptIds])];
}

function lessonCountFor(master: SmaUnitKnowledgeMaster, conceptIds: string[]): number {
  return new Set(conceptIds.flatMap(id => master.concepts.find(concept => concept.id === id)?.lessonIds || [])).size;
}

function buildConceptGroups(master: SmaUnitKnowledgeMaster): string[][] {
  const targets = targetConceptIds(master);
  const desiredGroupCount = Math.max(1, Math.ceil(targets.length / 4));
  const targetSet = new Set(targets);
  const groups: string[][] = [];
  for (const bridge of master.bridges) {
    if (groups.length >= desiredGroupCount) break;
    const pair = [bridge.conceptAId, bridge.conceptBId].filter(id => targetSet.has(id));
    if (new Set(pair).size === 2 && lessonCountFor(master, pair) >= 2 && !groups.some(group => group.join("|") === pair.join("|"))) groups.push(pair);
  }
  for (let left = 0; groups.length < desiredGroupCount && left < targets.length; left += 1) {
    for (let right = left + 1; groups.length < desiredGroupCount && right < targets.length; right += 1) {
      const pair = [targets[left], targets[right]];
      if (lessonCountFor(master, pair) >= 2 && !groups.some(group => group.includes(pair[0]) && group.includes(pair[1]))) groups.push(pair);
    }
  }
  if (groups.length === 0) groups.push([...targets]);
  const assigned = new Set(groups.flat());
  for (const id of targets) {
    if (assigned.has(id)) continue;
    const destination = groups.reduce((best, group) => group.length < best.length ? group : best, groups[0]);
    destination.push(id);
    assigned.add(id);
  }
  return groups;
}

function masterPayload(master: SmaUnitKnowledgeMaster): string {
  return JSON.stringify({ concepts: master.concepts, bridges: master.bridges, antipatterns: master.antipatterns, rubric: master.rubric, coverage: master.coverage });
}

function generationInstruction(contexts: Array<{ key: string; label: string; description: string }>, plan: PairPlanItem[]): string {
  return `Eres el método "Síntesis de Parejas" del Sistema SMA. Recibes solo el Documento Maestro reutilizable.

CONTEXTOS DISPONIBLES PARA VARIAR ESCENARIOS:
${contexts.map(context => `- ${context.key}: ${context.label}. ${context.description}`).join("\n")}

PLAN OBLIGATORIO DE COBERTURA Y ESCENARIOS:
${plan.map(item => `- Pregunta ${item.position}: conceptIds=${item.conceptIds.join(",")}; scenarioKey=${item.scenarioKey}`).join("\n")}

REGLAS:
- Crea solo los dilemas necesarios para cubrir todos los conceptos obligatorios y de apoyo del Documento Maestro. No fijes una cantidad.
- Cada dilema debe cruzar al menos dos conceptos de lecciones distintas y presentar una situación concreta, breve y diferente.
- Cada dilema debe tener exactamente dos opciones: una técnicamente correcta y otra plausible pero errónea, basada en un antipatrón real del Documento Maestro.
- No hagas que la opción correcta sea obvia por longitud, tono, absolutos o sentido común.
- Usa identificadores A y B. Distribuye las respuestas correctas de forma equilibrada entre A y B; nunca pongas todas en la misma posición.
- Los textos de ambas opciones deben sonar profesionales y defendibles a primera vista. Evita palabras que delaten la incorrecta, como "obviamente", "siempre", "nunca", "exclusivamente", "por sí solo" o una etiqueta despectiva.
- La pregunta final debe pedir elegir una opción y justificar por qué la otra falla según lo estudiado.
- Cada pregunta debe referirse a la decisión concreta de su escenario y variar su redacción; no repitas una plantilla idéntica entre dilemas.
- Incluye en conceptIds únicamente conocimientos que cambien materialmente cuál opción es correcta; no declares cobertura por una relación incidental.
- referenceAnswerOutline debe explicar por separado cómo se comprueba cada conceptId y escribir explícitamente su ID.
- No reveles cuál opción es correcta en el texto visible. correctChoiceId y referenceAnswerOutline son privados.
- Alterna los scenarioKey disponibles y evita repetir el mismo entorno cuando haya alternativas.
- Respeta exactamente conceptIds y scenarioKey del plan para cada posición; no añadas, elimines ni cambies IDs.
- Devuelve únicamente JSON válido.`;
}

function validateGenerated(raw: any, master: SmaUnitKnowledgeMaster, plan: PairPlanItem[]): string[] {
  const errors: string[] = [];
  const interactions = Array.isArray(raw?.interactions) ? raw.interactions : [];
  if (interactions.length === 0) return ["No se generaron dilemas."];
  const validConceptIds = new Set(master.concepts.map(concept => concept.id));
  const scenarioKeys = new Set(plan.map(item => item.scenarioKey));
  const covered = new Set<string>();
  const positions = new Set<number>();
  const prompts = new Set<string>();
  const correctChoiceIds: string[] = [];
  for (const interaction of interactions) {
    const position = Number(interaction?.position);
    if (!Number.isInteger(position) || position < 1 || positions.has(position)) errors.push("Hay posiciones inválidas o duplicadas.");
    positions.add(position);
    const promptKey = String(interaction?.prompt || "").trim().toLowerCase().replace(/\s+/g, " ");
    if (String(interaction?.title || "").trim().length < 5 || String(interaction?.stimulus || "").trim().length < 80 || promptKey.length < 25 || prompts.has(promptKey)) errors.push("Hay un dilema incompleto o una pregunta repetida.");
    prompts.add(promptKey);
    if (!scenarioKeys.has(String(interaction?.scenarioKey || ""))) errors.push("Un dilema usa un contexto no permitido.");
    const choices = Array.isArray(interaction?.choices) ? interaction.choices : [];
    if (choices.length !== 2) errors.push("Cada dilema debe tener exactamente dos opciones.");
    const choiceIds = new Set(choices.map((choice: any) => String(choice?.id || "").toUpperCase()));
    const correctChoiceId = String(interaction?.correctChoiceId || "").toUpperCase();
    correctChoiceIds.push(correctChoiceId);
    if (choiceIds.size !== 2 || !choiceIds.has("A") || !choiceIds.has("B") || !choiceIds.has(correctChoiceId)) errors.push("Las opciones o la respuesta privada son inválidas.");
    if (choices.some((choice: any) => !String(choice?.label || "").trim() || String(choice?.text || "").trim().length < 30)) errors.push("Una opción está incompleta.");
    const revealingCue = /\b(?:obviamente|siempre|nunca|exclusivamente|unicamente|por\s+si\s+sol[oa]|asumiendo\s+que)\b/i;
    if (choices.some((choice: any) => revealingCue.test(String(choice?.text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")))) errors.push("Una opción contiene una pista lingüística que delata su debilidad.");
    const lengths = choices.map((choice: any) => String(choice.text).trim().length);
    if (Math.max(...lengths) / Math.max(1, Math.min(...lengths)) > 1.65) errors.push("Las opciones tienen longitudes que delatan la respuesta.");
    const ids = Array.isArray(interaction?.conceptIds) ? interaction.conceptIds.map(String) : [];
    if (ids.length < 2 || ids.some((id: string) => !validConceptIds.has(id))) errors.push("Un dilema no cruza conceptos válidos.");
    ids.forEach((id: string) => covered.add(id));
    const lessons = new Set(ids.flatMap((id: string) => master.concepts.find(concept => concept.id === id)?.lessonIds || []));
    if (master.includedLessonIds.length > 1 && lessons.size < 2) errors.push("Un dilema no cruza lecciones diferentes.");
    const expected = plan.find(item => item.position === position);
    if (!expected || expected.scenarioKey !== String(interaction?.scenarioKey || "") || expected.conceptIds.length !== new Set(ids).size || expected.conceptIds.some(id => !ids.includes(id))) errors.push("Un dilema no respeta el plan determinista de cobertura.");
    if (!Array.isArray(interaction?.rubric) || interaction.rubric.length < 2) errors.push("Un dilema no tiene rúbrica suficiente.");
    if ((interaction.rubric || []).some((criterion: any) => !Number.isFinite(Number(criterion?.weight)) || Number(criterion.weight) <= 0)) errors.push("Una rúbrica contiene pesos inválidos.");
    if (!Array.isArray(interaction?.referenceAnswerOutline) || interaction.referenceAnswerOutline.length === 0) errors.push("Un dilema no tiene referencia privada.");
    const referenceText = (interaction.referenceAnswerOutline || []).map(String).join(" ");
    if (ids.some((id: string) => !referenceText.includes(id))) errors.push("Un dilema declara cobertura que no aparece en su referencia privada.");
  }
  if (interactions.length > 1) {
    const aCount = correctChoiceIds.filter(id => id === "A").length;
    const bCount = correctChoiceIds.filter(id => id === "B").length;
    if (aCount === 0 || bCount === 0 || Math.abs(aCount - bCount) > 1) errors.push("Las respuestas correctas no están equilibradas entre A y B.");
  }
  for (const id of targetConceptIds(master)) if (!covered.has(id)) errors.push(`El concepto '${id}' no está cubierto.`);
  return [...new Set(errors)];
}

function toPrepared(raw: any, master: SmaUnitKnowledgeMaster): SmaPreparedMethodResult {
  const interactions = raw.interactions
    .sort((a: any, b: any) => Number(a.position) - Number(b.position))
    .map((interaction: any, index: number) => {
      const ids = [...new Set<string>(interaction.conceptIds.map(String))];
      const concepts = ids.map(id => master.concepts.find(concept => concept.id === id)).filter(Boolean);
      const rubricWeightTotal = interaction.rubric.reduce((sum: number, criterion: any) => sum + Number(criterion.weight), 0);
      return {
        id: crypto.randomUUID(),
        position: index + 1,
        interactionType: "chat" as const,
        title: String(interaction.title).trim(),
        stimulus: String(interaction.stimulus).trim(),
        choices: interaction.choices.map((choice: any) => ({ id: String(choice.id).toUpperCase(), label: `Opción ${String(choice.id).toUpperCase()}`, text: String(choice.text).trim() })),
        correctChoiceId: String(interaction.correctChoiceId).toUpperCase(),
        prompt: String(interaction.prompt).trim(),
        responseInstruction: "Elige una opción y justifica por qué la otra falla según lo estudiado.",
        scenarioKey: String(interaction.scenarioKey),
        coverageItemIds: ids,
        requiredLessonIds: [...new Set(concepts.flatMap(concept => concept?.lessonIds || []))],
        sourceFragmentIds: [...new Set(concepts.flatMap(concept => concept?.sourceFragmentIds || []))],
        rubric: interaction.rubric.map((criterion: any) => ({ id: String(criterion.id), label: String(criterion.label).trim(), description: String(criterion.description).trim(), weight: Number(criterion.weight) / rubricWeightTotal })),
        referenceAnswerOutline: [`correctChoiceId:${String(interaction.correctChoiceId).toUpperCase()}`, ...interaction.referenceAnswerOutline.map((value: unknown) => String(value).trim()).filter(Boolean)]
      };
    });
  const coveredItemIds: string[] = [...new Set<string>(interactions.flatMap((interaction: any) => interaction.coverageItemIds as string[]))];
  return {
    caseTitle: "",
    caseNarrative: "",
    scenarioKeys: [...new Set<string>(interactions.map((interaction: any) => String(interaction.scenarioKey)))],
    coverage: {
      items: master.concepts.map(concept => ({ id: concept.id, label: concept.name, importance: concept.importance, lessonIds: concept.lessonIds, sourceFragmentIds: concept.sourceFragmentIds })),
      coveredItemIds,
      uncoveredItemIds: master.concepts.map(concept => concept.id).filter(id => !coveredItemIds.includes(id)),
      includedLessonIds: master.includedLessonIds
    },
    interactions
  };
}

export function createPairSynthesisMethod(options: PairSynthesisMethodOptions = {}): SmaPedagogicalMethod {
  const getProvider = () => options.provider || getAIProvider();
  return {
    manifest: {
      id: METHOD_ID,
      name: "Síntesis de Parejas",
      version: METHOD_VERSION,
      supportedInteractionTypes: ["chat"],
      cognitiveSkills: ["discriminar", "relacionar", "detectar errores", "justificar"],
      supportsAdaptiveDifficulty: true,
      requiresRubric: true
    },

    getEligibility(context: SmaMethodContext): SmaEligibility {
      const compatible = context.master.bridges.length > 0 && context.master.antipatterns.length > 0 && context.master.includedLessonIds.length > 1;
      const repeated = context.recentMethodIds?.[0] === METHOD_ID;
      return {
        eligible: compatible,
        score: 95 - (repeated ? 25 : 0),
        reasons: ["El Documento Maestro contiene puentes y errores comunes para crear dilemas finos.", repeated ? "Se reduce la puntuación para no repetir el método reciente." : "El método no fue el último utilizado."]
      };
    },

    async prepare(context: SmaMethodContext, signal?: AbortSignal): Promise<SmaPreparedMethodResult> {
      const conceptGroups = buildConceptGroups(context.master);
      const contexts = selectTransferContexts(context.master, METHOD_ID, context.packageVersion, context.recentScenarioKeys, Math.min(conceptGroups.length, context.master.transferContexts.length));
      const plan: PairPlanItem[] = conceptGroups.map((conceptIds, index) => ({ position: index + 1, conceptIds, scenarioKey: contexts[index % contexts.length].key }));
      const response = await getProvider().analyze(masterPayload(context.master), generationInstruction(contexts, plan), generationSchema, signal);
      let parsed: any;
      try {
        parsed = JSON.parse(cleanJson(response));
      } catch {
        throw new Error("Síntesis de Parejas no pudo preparar un examen válido: la IA no devolvió JSON válido.");
      }
      const errors = validateGenerated(parsed, context.master, plan);
      if (errors.length === 0) return toPrepared(parsed, context.master);
      throw new Error(`Síntesis de Parejas no pudo preparar un examen válido: ${errors.slice(0, 6).join(" | ")}`);
    },

    async evaluate(context: SmaMethodContext, interaction: SmaExamInteraction, responseText: string, signal?: AbortSignal): Promise<SmaExamEvaluation> {
      const instruction = `Evalúa el dilema de Síntesis de Parejas. Comprueba que el estudiante eligió la opción correcta y justificó con precisión por qué la otra falla, sin premiar una letra aislada ni una explicación genérica. Evalúa por separado cada criterio y señala la evidencia concreta que lo demuestra o el vacío que queda. Usa solo el Documento Maestro y la referencia privada.`;
      return evaluateInteractionWithAdaptiveCoverage({
        master: context.master,
        interaction,
        responseText,
        provider: getProvider(),
        methodName: "Síntesis de Parejas",
        evaluatorInstruction: instruction,
        signal
      });
    }
  };
}
