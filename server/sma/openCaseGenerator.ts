import { AIProvider, getAIProvider } from "../knowledge/lessonAnalyzer";
import { SmaQuestionBlueprint, SmaRubricCriterion, SmaUnitKnowledgeMaster } from "../../src/smaExamTypes";
import type { SmaSourceBundle } from "./sourceBundle";

export const OPEN_CASE_GENERATOR_ID = "open_case";
export const OPEN_CASE_GENERATOR_VERSION = "3.0.0-lab-copy-controlled-repair";

export interface OpenCaseRawInteraction {
  blueprintId: string;
  position: number;
  scenarioKey: string;
  prompt: string;
  conceptIds: string[];
  rubric: SmaRubricCriterion[];
  referenceAnswerOutline: string[];
}

export interface OpenCaseGenerationResult {
  interactions: OpenCaseRawInteraction[];
}

export interface OpenCaseGenerationOptions {
  provider?: AIProvider;
  signal?: AbortSignal;
  sourceBundle?: SmaSourceBundle;
  /** Una segunda ronda solo puede reparar fichas que quedaron sin pregunta. */
  maxRounds?: 1 | 2;
}

interface OpenCaseRejectedCandidate {
  blueprintId: string;
  candidateIndex: number;
  errors: string[];
  promptLength?: number;
  promptPreview?: string;
}

interface OpenCaseRoundResult {
  accepted: OpenCaseRawInteraction[];
  rejected: OpenCaseRejectedCandidate[];
}

const generationSchema = {
  type: "object",
  properties: {
    interactions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          blueprintId: { type: "string" },
          prompt: { type: "string", minLength: 200, maxLength: 500 },
          // Cobertura, rúbrica y referencia privada las añade el motor. La IA
          // solo debe redactar el caso y la pregunta visible.
        },
        required: ["blueprintId", "prompt"]
      }
    }
  },
  required: ["interactions"]
};

function cleanJson(raw: string): string {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  // Algunos modelos compatibles con NVIDIA anteponen una breve explicación
  // aunque se les pida JSON. El laboratorio ya toleraba ese envoltorio; aquí
  // hacemos lo mismo sin aceptar dos objetos ni inventar contenido.
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  return start >= 0 && end >= start ? cleaned.slice(start, end + 1) : cleaned;
}

function compact(value: unknown): string {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function normalize(value: unknown): string {
  return compact(value).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function sameIds(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every(id => right.includes(id));
}

function scenarioKeyForBlueprint(blueprint: SmaQuestionBlueprint): string {
  return `${blueprint.transferContextKey}:${blueprint.id}`;
}

export function isOpenCaseIntegration(master: SmaUnitKnowledgeMaster, blueprint: SmaQuestionBlueprint): boolean {
  const targetIds = new Set([...master.coverage.requiredConceptIds, ...master.coverage.supportingConceptIds]);
  const blueprintIds = new Set(blueprint.targetConceptIds);
  return targetIds.size > 0
    && blueprintIds.size === targetIds.size
    && [...targetIds].every(id => blueprintIds.has(id))
    && new Set(blueprint.targetConceptIds.flatMap(id => master.concepts.find(concept => concept.id === id)?.lessonIds || [])).size >= 2;
}

function maxVisibleChars(master: SmaUnitKnowledgeMaster, blueprint: SmaQuestionBlueprint): number {
  return isOpenCaseIntegration(master, blueprint) ? 500 : 300;
}

/**
 * NVIDIA puede devolver un caso correcto pero con más adornos de los que
 * admite la interfaz. Conservamos la pregunta final y reducimos únicamente
 * el prefacio del caso en límites de palabra/oración; no inventamos ni
 * reescribimos el contenido pedagógico.
 */
function fitVisiblePrompt(value: unknown, maxChars: number): string {
  const prompt = compact(value);
  if (prompt.length <= maxChars) return prompt;

  const questionStart = prompt.lastIndexOf("¿");
  const questionEnd = prompt.lastIndexOf("?");
  if (questionStart >= 0 && questionEnd > questionStart) {
    const question = prompt.slice(questionStart, questionEnd + 1).trim();
    const caseText = prompt.slice(0, questionStart).trim();
    const caseBudget = Math.max(24, maxChars - question.length - 2);
    const sentences = caseText.match(/[^.!?]+[.!?]+/g)?.map(sentence => sentence.trim()).filter(Boolean) || [];
    let shortened = "";
    for (const sentence of sentences) {
      if (shortened && `${shortened} ${sentence}`.length > caseBudget) break;
      if (!shortened && sentence.length > caseBudget) break;
      shortened = shortened ? `${shortened} ${sentence}` : sentence;
    }
    if (!shortened) {
      shortened = caseText.slice(0, Math.max(1, caseBudget - 1)).replace(/\s+\S*$/, "").trim();
    }
    const wasShortened = shortened.length < caseText.length;
    const prefix = wasShortened ? `${shortened}…` : shortened;
    return `${prefix} ${question}`.trim().slice(0, maxChars);
  }

  return prompt.slice(0, maxChars).replace(/\s+\S*$/, "").trim();
}

function sourceLessonIdsForBlueprints(
  master: SmaUnitKnowledgeMaster,
  blueprints: SmaQuestionBlueprint[],
  sourceBundle: SmaSourceBundle
): string[] {
  const hasIntegration = blueprints.some(blueprint => isOpenCaseIntegration(master, blueprint));
  if (hasIntegration) return [...sourceBundle.lessons.map(lesson => lesson.id)];
  const conceptLessonIds = blueprints.flatMap(blueprint => blueprint.targetConceptIds.flatMap(id =>
    master.concepts.find(concept => concept.id === id)?.lessonIds || []
  ));
  const fragmentLessonIds = blueprints.flatMap(blueprint => blueprint.sourceFragmentIds.flatMap(fragmentId =>
    sourceBundle.fragments.find(fragment => fragment.id === fragmentId)?.lessonId || []
  ));
  return unique([...conceptLessonIds, ...fragmentLessonIds]);
}

function authorizedSourceText(
  master: SmaUnitKnowledgeMaster,
  blueprints: SmaQuestionBlueprint[],
  sourceBundle?: SmaSourceBundle
): string {
  if (!sourceBundle) return "";
  const lessonIds = new Set(sourceLessonIdsForBlueprints(master, blueprints, sourceBundle));
  const lessons = sourceBundle.lessons.filter(lesson => lessonIds.has(lesson.id));
  return lessons.map(lesson => {
    const materialText = sourceBundle.materials
      .filter(material => material.lessonId === lesson.id)
      .map(material => String(material.textContent || "").trim())
      .filter(Boolean)
      .join("\n\n")
      // El Documento Maestro ya contiene el mapa de cobertura. Aquí dejamos
      // el contexto narrativo suficiente para redactar el caso, siguiendo el
      // tamaño compacto usado por la copia del laboratorio.
      .slice(0, 3500);
    const fragmentText = sourceBundle.fragments
      .filter(fragment => fragment.lessonId === lesson.id)
      .map(fragment => String(fragment.text || "").trim())
      .filter(Boolean)
      .join("\n\n")
      .slice(0, 6000);
    return [
      `LECCIÓN ID AUTORIZADO: ${lesson.id}`,
      `LECCIÓN: ${lesson.title}`,
      `MATERIAL TXT ORIGINAL:\n${materialText || fragmentText}`
    ].join("\n");
  }).join("\n\n").slice(0, 18000);
}

function buildModelPayload(
  master: SmaUnitKnowledgeMaster,
  blueprints: SmaQuestionBlueprint[],
  sourceBundle?: SmaSourceBundle
): object {
  return {
    unitId: master.unitId,
    concepts: master.concepts
      .filter(concept => blueprints.some(blueprint => blueprint.targetConceptIds.includes(concept.id)))
      .map(concept => ({
        id: concept.id,
        name: concept.name,
        definition: concept.definition,
        application: concept.application,
        lessonIds: concept.lessonIds
      })),
    bridges: master.bridges
      .filter(bridge => blueprints.some(blueprint => blueprint.targetBridgeIds.includes(bridge.id)))
      .map(bridge => ({
        id: bridge.id,
        conceptAId: bridge.conceptAId,
        conceptBId: bridge.conceptBId,
        description: bridge.description,
        lessonIds: bridge.lessonIds
      })),
    antipatterns: master.antipatterns
      .filter(item => blueprints.some(blueprint => blueprint.targetConceptIds.some(id => item.conceptIds.includes(id))))
      .map(item => ({
        id: item.id,
        erroneousBelief: item.erroneousBelief,
        technicalReality: item.technicalReality,
        conceptIds: item.conceptIds
      })),
    blueprints: blueprints.map(blueprint => ({
      blueprintId: blueprint.id,
      targetConceptIds: blueprint.targetConceptIds,
      targetBridgeIds: blueprint.targetBridgeIds,
      cognitiveTask: blueprint.cognitiveTask,
      transferContextKey: blueprint.transferContextKey,
      decisionBlueprint: blueprint.decisionBlueprint,
      forbiddenPatterns: blueprint.forbiddenPatterns
    })),
    // El Documento Maestro organiza la cobertura; el TXT original conserva
    // los detalles concretos que hacen que el caso sea comprensible y real.
    authorizedSourceText: authorizedSourceText(master, blueprints, sourceBundle)
  };
}

function generationInstruction(
  master: SmaUnitKnowledgeMaster,
  blueprints: SmaQuestionBlueprint[],
  repairContext: OpenCaseRejectedCandidate[] = []
): string {
  const repairInstruction = repairContext.length > 0
    ? `\n\nREPARACIÓN CONTROLADA:\n- Esta es la única ronda de reparación permitida. Crea preguntas nuevas únicamente para las fichas que siguen pendientes.\n- No reutilices la redacción ni la situación de los intentos rechazados.\n- Motivos exactos de rechazo de los intentos anteriores:\n${JSON.stringify(repairContext.map(item => ({
      blueprintId: item.blueprintId,
      promptLength: item.promptLength,
      promptPreview: item.promptPreview,
      errors: item.errors
    })))}\n`
    : "";
  return `Eres el generador de preguntas abiertas del Sistema SMA. Recibes un Documento Maestro y fichas de cobertura ya decididas por el motor.

FUENTE PRINCIPAL:
- El material TXT original autorizado está incluido en la solicitud y es la autoridad del contenido.
- El Documento Maestro sirve para ordenar conceptos y conexiones, pero no reemplaza el texto original.
- El caso debe aprovechar un detalle real del material sin copiar frases, personajes ni ejemplos.

OBJETIVO:
- Crea exactamente una pregunta independiente por cada blueprint.
- La pregunta debe comprobar aplicación, decisión y justificación en una situación nueva.
- Usa únicamente los conceptos y conexiones fijados en el blueprint. No inventes objetivos.

FORMATO VISIBLE:
- prompt es el único texto visible de la pregunta. Debe comenzar con un caso concreto: hechos del material aplicados a una persona, equipo o situación y una dificultad observable, sin adelantar la solución.
- Después del caso, prompt debe terminar con una sola pregunta directa. Debe pedir una decisión concreta y una justificación breve.
- La lectura completa de prompt debe sentirse como un único caso de examen, no como una lista de conceptos ni como varias preguntas mezcladas.
- El texto visible completo es prompt: entre 200 y ${blueprints.map(blueprint => `${blueprint.id}=${maxVisibleChars(master, blueprint)}`).join(", ")} caracteres según el blueprint.
- Las preguntas dirigidas tienen un máximo de 300 caracteres visibles. La pregunta integradora tiene un máximo de 500.
- No generes opciones, letras A/B/C, respuestas predeterminadas ni una respuesta correcta visible.
- No hagas una pregunta que pida tres tareas independientes. La profundidad debe estar en el caso y en una decisión única; una breve justificación forma parte de esa misma decisión.
- En la pregunta integradora, reúne los aprendizajes de toda la unidad dentro de un solo problema narrativo y termina con una pregunta clara sobre la decisión que debe tomar la persona.

CALIDAD:
- El caso debe poder entenderse sin conocimientos externos y debe exigir el material de la unidad, no solo sentido común.
- No copies frases, personajes, ejemplos ni contextos del material fuente.
- No nombres en la parte visible el concepto que se está comprobando ni reveles la respuesta.
- No uses preguntas de memoria como “¿qué es?”, “define”, “recuerda” o “repite”.
- No uses una misma situación, redacción o escenario en dos preguntas.
- No generes rúbrica, referencia privada, conceptIds ni cobertura: el motor los añadirá y los comprobará.
- Respeta exactamente blueprintId del plan. El motor fija la posición, el escenario y toda la cobertura privada.

PLAN DE COBERTURA:
${JSON.stringify(blueprints.map(blueprint => ({
    blueprintId: blueprint.id,
    targetConceptIds: blueprint.targetConceptIds,
    targetBridgeIds: blueprint.targetBridgeIds,
    scenarioKey: blueprint.transferContextKey,
    maxVisibleChars: maxVisibleChars(master, blueprint),
    decisionBlueprint: blueprint.decisionBlueprint
  })))}
${repairInstruction}

  Devuelve únicamente JSON válido con la propiedad interactions.`;
}

function controlledMetadata(raw: unknown, master: SmaUnitKnowledgeMaster, blueprints: SmaQuestionBlueprint[]): unknown {
  if (!raw || typeof raw !== "object" || !Array.isArray((raw as any).interactions)) return raw;
  return {
    ...(raw as object),
    interactions: (raw as any).interactions.map((interaction: any) => {
      const blueprint = blueprints.find(item => item.id === String(interaction?.blueprintId || ""));
      if (!blueprint) return interaction;
      const targetConcepts = blueprint.targetConceptIds
        .map(id => master.concepts.find(concept => concept.id === id))
        .filter(Boolean);
      const privatePrinciple = blueprint.decisionBlueprint?.objective
        || targetConcepts.map(concept => concept?.application).filter(Boolean).join(" ")
        || "Aplicar el conocimiento al caso y justificar la decisión.";
      const rubric = [
        ...blueprint.targetConceptIds.map((id, index) => {
          const concept = master.concepts.find(candidate => candidate.id === id);
          return {
            id: `${blueprint.id}-concepto-${index + 1}`,
            label: `Demuestra: ${concept?.name || id}`,
            description: `Aplica ${concept?.name || "el conocimiento objetivo"} a la decisión del caso y explica qué evidencia lo demuestra.`,
            weight: 1,
            coverageItemIds: [id],
            coverageBridgeIds: []
          };
        }),
        ...blueprint.targetBridgeIds.map((id, index) => {
          const bridge = master.bridges.find(candidate => candidate.id === id);
          return {
            id: `${blueprint.id}-conexion-${index + 1}`,
            label: `Relaciona: ${bridge?.description || id}`,
            description: `Explica cómo la relación entre los conocimientos cambia la decisión y el resultado observable del caso.`,
            weight: 1,
            coverageItemIds: bridge ? [bridge.conceptAId, bridge.conceptBId] : [],
            coverageBridgeIds: [id]
          };
        })
      ];
      return {
        ...interaction,
        prompt: fitVisiblePrompt(interaction?.prompt, maxVisibleChars(master, blueprint)),
        position: blueprints.findIndex(item => item.id === blueprint.id) + 1,
        scenarioKey: scenarioKeyForBlueprint(blueprint),
        conceptIds: [...blueprint.targetConceptIds],
        rubric,
        referenceAnswerOutline: [
          `blueprintId:${blueprint.id}`,
          `coverageBridgeIds:${blueprint.targetBridgeIds.join(",")}`,
          ...blueprint.targetConceptIds.map(id => `conceptId:${id}`),
          `Principio privado: ${privatePrinciple}`
        ]
      };
    })
  };
}

function validateInteraction(
  interaction: any,
  master: SmaUnitKnowledgeMaster,
  blueprint: SmaQuestionBlueprint,
  seenVisible: Set<string>,
  seenScenarios: Set<string>
): string[] {
  const errors: string[] = [];
  const validConceptIds = new Set(master.concepts.map(concept => concept.id));

  const blueprintId = blueprint.id;
  const prompt = compact(interaction?.prompt);
  const visible = normalize(prompt);
  const scenarioKey = String(interaction?.scenarioKey || "");
  const visibleLength = prompt.length;
  if (visibleLength < 200 || visibleLength > maxVisibleChars(master, blueprint)) errors.push(`La pregunta '${blueprintId}' no respeta la longitud visible permitida (${visibleLength}; permitido: 200-${maxVisibleChars(master, blueprint)}).`);
    if (!/[¿?]/.test(prompt) || !prompt.endsWith("?")) errors.push(`La pregunta '${blueprintId}' no formula una pregunta directa.`);
    if (seenVisible.has(visible)) errors.push("Hay preguntas repetidas.");
    if (seenScenarios.has(scenarioKey)) errors.push("Hay situaciones repetidas.");
    if (scenarioKey !== scenarioKeyForBlueprint(blueprint)) errors.push(`La pregunta '${blueprintId}' cambió el contexto fijado.`);
    if (Array.isArray(interaction?.choices) && interaction.choices.length > 0) errors.push(`La pregunta '${blueprintId}' no debe tener opciones.`);
    if (interaction?.correctChoiceId) errors.push(`La pregunta '${blueprintId}' no debe tener una opción correcta privada.`);
    if (/(?:^|¿)\s*(?:que\s+es|define|recuerda|memoriza|copia|repite)\b/i.test(normalize(prompt))) errors.push("Una pregunta pide memoria literal en lugar de aplicación.");
    const ids = Array.isArray(interaction?.conceptIds) ? interaction.conceptIds.map(String) : [];
    if (!sameIds(ids, blueprint.targetConceptIds) || ids.some(id => !validConceptIds.has(id))) errors.push(`La pregunta '${blueprintId}' cambió la cobertura fijada.`);
    const lessons = new Set(ids.flatMap(id => master.concepts.find(concept => concept.id === id)?.lessonIds || []));
    if (blueprint.targetBridgeIds.length > 0 && master.includedLessonIds.length > 1 && lessons.size < 2) errors.push(`La pregunta '${blueprintId}' no conecta lecciones válidas.`);
    if (!Array.isArray(interaction?.rubric) || interaction.rubric.length === 0) errors.push(`La pregunta '${blueprintId}' no tiene rúbrica suficiente.`);
    if ((interaction?.rubric || []).some((criterion: any) => !Number.isFinite(Number(criterion?.weight)) || Number(criterion.weight) <= 0)) errors.push(`La rúbrica de '${blueprintId}' tiene pesos inválidos.`);
    const reference = Array.isArray(interaction?.referenceAnswerOutline) ? interaction.referenceAnswerOutline.map(String).join(" ") : "";
    if (!reference.includes(`blueprintId:${blueprint.id}`) || blueprint.targetConceptIds.some(id => !reference.includes(`conceptId:${id}`))) errors.push(`La referencia privada de '${blueprintId}' no conserva la trazabilidad.`);
  return unique(errors);
}

function rejectedCandidate(
  interaction: any,
  blueprintId: string,
  candidateIndex: number,
  errors: string[]
): OpenCaseRejectedCandidate {
  const prompt = compact(interaction?.prompt);
  return {
    blueprintId,
    candidateIndex,
    errors: unique(errors),
    promptLength: prompt.length,
    promptPreview: prompt.slice(0, 140)
  };
}

function collectRoundCandidates(
  raw: unknown,
  master: SmaUnitKnowledgeMaster,
  pendingBlueprints: SmaQuestionBlueprint[],
  accepted: OpenCaseRawInteraction[]
): OpenCaseRoundResult {
  const interactions = Array.isArray((raw as any)?.interactions) ? (raw as any).interactions : [];
  const pendingIds = new Set(pendingBlueprints.map(blueprint => blueprint.id));
  const seenBlueprints = new Set<string>();
  const seenVisible = new Set(accepted.map(interaction => normalize(interaction.prompt)));
  const seenScenarios = new Set(accepted.map(interaction => String(interaction.scenarioKey || "")));
  const acceptedThisRound: OpenCaseRawInteraction[] = [];
  const rejected: OpenCaseRejectedCandidate[] = [];

  interactions.forEach((interaction: any, index: number) => {
    const blueprintId = String(interaction?.blueprintId || "");
    const blueprint = pendingBlueprints.find(item => item.id === blueprintId);
    const errors: string[] = [];
    if (!blueprint) {
      errors.push(pendingIds.size === 0
        ? "La pregunta pertenece a una ficha ya aceptada o no prevista."
        : "La pregunta usa una ficha inexistente, repetida o no pendiente.");
    } else if (seenBlueprints.has(blueprintId)) {
      errors.push(`La ficha '${blueprintId}' aparece más de una vez en esta ronda.`);
    } else {
      seenBlueprints.add(blueprintId);
      errors.push(...validateInteraction(interaction, master, blueprint, seenVisible, seenScenarios));
    }

    if (errors.length > 0) {
      rejected.push(rejectedCandidate(interaction, blueprintId || "sin-blueprint", index + 1, errors));
      return;
    }

    const normalizedPrompt = normalize(interaction.prompt);
    const scenarioKey = String(interaction.scenarioKey || "");
    seenVisible.add(normalizedPrompt);
    seenScenarios.add(scenarioKey);
    acceptedThisRound.push(interaction as OpenCaseRawInteraction);
  });

  return { accepted: acceptedThisRound, rejected };
}

export async function generateOpenCaseQuestions(
  master: SmaUnitKnowledgeMaster,
  blueprints: SmaQuestionBlueprint[],
  options: OpenCaseGenerationOptions = {}
): Promise<OpenCaseGenerationResult> {
  if (blueprints.length === 0) throw new Error("No hay fichas de cobertura para generar preguntas.");
  const provider = options.provider || getAIProvider();
  const maxRounds = options.maxRounds === 1 ? 1 : 2;
  let pendingBlueprints = [...blueprints];
  let accepted: OpenCaseRawInteraction[] = [];
  const rejected: OpenCaseRejectedCandidate[] = [];

  for (let round = 1; round <= maxRounds; round += 1) {
      const response = await provider.analyze(
      JSON.stringify(buildModelPayload(master, pendingBlueprints, options.sourceBundle)),
      generationInstruction(master, pendingBlueprints, round > 1 ? rejected : []),
      // La copia del laboratorio genera JSON mediante instrucciones explícitas
      // y valida la salida en el motor. El proveedor recibe el contrato para
      // pruebas y trazabilidad, pero responseFormat=false evita imponerlo en
      // la petición real a NVIDIA DeepSeek.
      generationSchema,
      options.signal,
      // Igual que la copia del laboratorio: una sola respuesta compacta para
      // las cinco fichas, con margen suficiente para cerrar el JSON.
      { maxTokens: 2200, temperature: 0.0, responseFormat: false }
    );
    let parsed: unknown;
    try {
      parsed = controlledMetadata(JSON.parse(cleanJson(response)), master, pendingBlueprints);
    } catch {
      const trimmedResponse = String(response || "").trim();
      console.warn("[SMA abierto] Salida no parseable", JSON.stringify({
        round,
        length: trimmedResponse.length,
        firstBrace: trimmedResponse.indexOf("{"),
        lastBrace: trimmedResponse.lastIndexOf("}"),
        hasCodeFence: /^```/i.test(trimmedResponse)
      }));
      throw new Error(`El generador de preguntas abiertas no devolvió JSON válido en la ronda ${round}.`);
    }
    const rawInteractions = Array.isArray((parsed as any)?.interactions) ? (parsed as any).interactions : [];
    if (rawInteractions.length === 0) {
      throw new Error(`El generador de preguntas abiertas no devolvió preguntas en la ronda ${round}.`);
    }

    const roundResult = collectRoundCandidates(parsed, master, pendingBlueprints, accepted);
    rejected.push(...roundResult.rejected);
    accepted = [...accepted, ...roundResult.accepted];
    pendingBlueprints = blueprints.filter(blueprint => !accepted.some(interaction => interaction.blueprintId === blueprint.id));

    if (roundResult.rejected.length > 0) {
      console.warn("[SMA abierto] Candidatas rechazadas", JSON.stringify({
        round,
        rejected: roundResult.rejected.map(item => ({ blueprintId: item.blueprintId, errors: item.errors }))
      }));
    }
    if (pendingBlueprints.length === 0) {
      return {
        interactions: [...accepted].sort((left, right) => left.position - right.position)
      };
    }
    if (round === maxRounds) break;
  }

  const pendingIds = new Set(pendingBlueprints.map(blueprint => blueprint.id));
  const finalReasons = rejected
    .filter(item => pendingIds.has(item.blueprintId))
    .map(item => `${item.blueprintId}: ${item.errors.join(", ")}`);
  const missingReasons = pendingBlueprints
    .filter(blueprint => !finalReasons.some(reason => reason.startsWith(`${blueprint.id}:`)))
    .map(blueprint => `${blueprint.id}: no se recibió una candidata aceptable.`);
  const reasons = [...finalReasons, ...missingReasons];
  throw new Error(`El generador de preguntas abiertas no pudo completar el examen tras ${maxRounds} ronda(s): ${reasons.join(" | ")}`);
}
