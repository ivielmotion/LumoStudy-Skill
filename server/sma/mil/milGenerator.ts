import { AIProvider, getAIProvider } from "../../knowledge/lessonAnalyzer";
import { SmaQuestionBlueprint, SmaUnitKnowledgeMaster } from "../../../src/smaExamTypes";
import { buildMilIdeaDigest } from "./milDigest";
import { SmaMilGenerationInput, SmaMilGenerationOptions, SmaMilGenerationResult } from "./milContract";
import { validateMilGeneration } from "./milQualityRules";

export const MIL_GENERATOR_ID = "mil";
export const MIL_GENERATOR_VERSION = "3.2.0-concise-neutral-scenarios";

const generationSchema = {
  type: "object",
  properties: {
    interactions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          blueprintId: { type: "string" },
          position: { type: "integer" },
          title: { type: "string" },
          stimulus: { type: "string", minLength: 160, maxLength: 210 },
          scenarioKey: { type: "string" },
          choices: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                label: { type: "string" },
                text: { type: "string" }
              },
              required: ["id", "label", "text"]
            }
          },
          choiceActions: {
            type: "array",
            minItems: 3,
            maxItems: 3,
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                actions: { type: "array", minItems: 1, maxItems: 1, items: { type: "string", minLength: 80, maxLength: 105 } }
              },
              required: ["id", "actions"]
            }
          },
          correctChoiceId: { type: "string" },
          prompt: { type: "string", minLength: 45, maxLength: 90 },
          conceptIds: { type: "array", items: { type: "string" } },
          rubric: {
            type: "array",
            minItems: 2,
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                label: { type: "string" },
                description: { type: "string" },
                weight: { type: "number" }
              },
              required: ["id", "label", "description", "weight"]
            }
          },
          referenceAnswerOutline: { type: "array", items: { type: "string" } }
        },
        required: ["blueprintId", "position", "title", "stimulus", "scenarioKey", "choiceActions", "correctChoiceId", "prompt", "conceptIds", "rubric", "referenceAnswerOutline"]
      }
    }
  },
  required: ["interactions"]
};

const SAFE_ACTIVITY_CONTEXTS = [
  "una aplicación de hábitos donde una persona toma una decisión durante una interacción concreta",
  "un taller de reparación de bicicletas donde alguien debe ajustar una actividad observable",
  "una cocina comunitaria donde el equipo debe resolver una dificultad durante el servicio",
  "un huerto vecinal donde una persona decide cómo mejorar una tarea y comprobar el resultado",
  "un club deportivo amateur donde alguien debe cambiar una acción durante una práctica",
  "un museo local donde una persona diseña una experiencia breve para un visitante",
  "un servicio de préstamo de objetos donde alguien debe corregir un punto del recorrido del usuario",
  "un pequeño negocio artesanal donde una persona debe ajustar la experiencia de entrega",
  "una actividad escolar práctica donde un estudiante debe elegir cómo completar una tarea",
  "un juego cooperativo donde una persona debe modificar una decisión para alcanzar una meta visible"
] as const;

function contextInstructionFor(input: SmaMilGenerationInput, blueprintId: string, index: number): string {
  const digest = input.digests.find(item => item.blueprintId === blueprintId);
  const rawContext = `${digest?.transferContextLabel || ""} ${digest?.transferContextDescription || ""}`.trim();
  const unsafe = /\b(?:presenta(?:r|cion)|exposicion|comite|inversores?|donantes?|campana|convencer|persuadir|metricas|cifras|tablas?|recaudacion|liderazgo|gestion\s+de\s+equipos)\b/i.test(rawContext);
  const activity = !unsafe && rawContext
    ? rawContext
    : SAFE_ACTIVITY_CONTEXTS[index % SAFE_ACTIVITY_CONTEXTS.length];
  return `Ambienta la pregunta en esta familia de actividad: ${activity}. Debe ser una situación concreta y no puede convertirse en una presentación, campaña ni intento de persuasión.`;
}

function cleanJson(raw: string): string {
  return raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
}

function formatChoiceActions(actions: string[]): string {
  return actions
    .map(action => action.replace(/\s+/g, " ").trim().replace(/[.!?]+$/, ""))
    .filter(Boolean)
    .join(" ") + ".";
}

function neutralizeDistractorCue(value: string): string {
  return value
    .replace(/\bno hacer nada\b/gi, "mantener el enfoque actual")
    .replace(/\bal azar\b/gi, "según la primera impresión")
    .replace(/\bimprovisar\b/gi, "decidir con la información disponible")
    .replace(/\bdistraer\b/gi, "priorizar elementos secundarios")
    .replace(/únicamente/gi, "principalmente")
    .replace(/\b(?:unicamente|solo)\b/gi, "principalmente")
    .replace(/\bsiempre\b/gi, "por norma general")
    .replace(/\bnunca\b/gi, "rara vez")
    .replace(/\bsin revisar\b/gi, "con una revisión posterior")
    .replace(/\bsin comprobar\b/gi, "con una comprobación posterior")
    .replace(/\bsin cambios\b/gi, "manteniendo el enfoque actual")
    .replace(/\bsin mensajes\b/gi, "con mensajes generales");
}

function normalizeChoiceActions(raw: any, blueprints: SmaQuestionBlueprint[]): any {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.interactions)) return raw;
  return {
    ...raw,
    interactions: raw.interactions.map((interaction: any) => {
      const blueprint = blueprints.find(item => item.id === interaction.blueprintId);
      if (!Array.isArray(interaction.choiceActions) || interaction.choiceActions.length === 0) {
        return blueprint
          ? { ...interaction, scenarioKey: blueprint.transferContextKey }
          : interaction;
      }
      const correctChoiceId = String(interaction.correctChoiceId || "").toUpperCase();
      const actionChoices = interaction.choiceActions.map((choice: any) => {
        const id = String(choice.id || "").toUpperCase();
        return {
          id,
          actions: Array.isArray(choice.actions)
            ? choice.actions.map((action: unknown) => {
              const value = String(action).trim();
              return id === correctChoiceId ? value : neutralizeDistractorCue(value);
            })
            : []
        };
      });
      const choices = actionChoices.map(choice => ({
        id: choice.id,
        label: `Opción ${choice.id}`,
        text: formatChoiceActions(choice.actions)
      }));
      return {
        ...interaction,
        scenarioKey: blueprint?.transferContextKey || interaction.scenarioKey,
        choices
      };
    })
  };
}

function applyControlledMetadata(raw: any, input: SmaMilGenerationInput): any {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.interactions)) return raw;
  return {
    ...raw,
    interactions: raw.interactions.map((interaction: any) => {
      const blueprint = input.blueprints.find(item => item.id === interaction.blueprintId);
      if (!blueprint) return interaction;
      const position = input.blueprints.findIndex(item => item.id === blueprint.id) + 1;
      const digest = input.digests.find(item => item.blueprintId === blueprint.id);
      return {
        ...interaction,
        position,
        scenarioKey: blueprint.transferContextKey,
        conceptIds: [...blueprint.targetConceptIds],
        referenceAnswerOutline: [
          blueprint.id,
          ...blueprint.targetConceptIds,
          `Principio privado: ${digest?.correctPrinciple || "aplicar los conocimientos objetivo de forma conectada"}`,
          `Confusión privada: ${digest?.commonConfusion || "resolver el caso sin conectar los conocimientos objetivo"}`
        ]
      };
    })
  };
}

function buildInput(master: SmaUnitKnowledgeMaster, blueprints: SmaQuestionBlueprint[]): SmaMilGenerationInput {
  const targetIds = new Set(blueprints.flatMap(blueprint => blueprint.targetConceptIds));
  const bridgeIds = new Set(blueprints.flatMap(blueprint => blueprint.targetBridgeIds));
  const concepts = master.concepts.filter(concept => targetIds.has(concept.id));
  const bridges = master.bridges.filter(bridge => bridgeIds.has(bridge.id));
  const antipatterns = master.antipatterns.filter(item => item.conceptIds.some(id => targetIds.has(id)));
  const digests = blueprints.map(blueprint => buildMilIdeaDigest(master, blueprint));
  return {
    master: { unitId: master.unitId, rubric: master.rubric, concepts, bridges, antipatterns },
    blueprints,
    digests
  };
}

function buildModelPayload(input: SmaMilGenerationInput): object {
  return {
    master: {
      unitId: input.master.unitId,
      rubric: input.master.rubric,
      concepts: input.master.concepts.map(concept => ({
        id: concept.id,
        name: concept.name,
        definition: concept.definition,
        lessonIds: concept.lessonIds
      })),
      bridges: input.master.bridges.map(bridge => ({
        id: bridge.id,
        conceptAId: bridge.conceptAId,
        conceptBId: bridge.conceptBId,
        description: bridge.description,
        lessonIds: bridge.lessonIds
      })),
      antipatterns: input.master.antipatterns.map(item => ({
        id: item.id,
        erroneousBelief: item.erroneousBelief,
        technicalReality: item.technicalReality,
        conceptIds: item.conceptIds
      }))
    },
    blueprints: input.blueprints.map((blueprint, index) => ({
      blueprintId: blueprint.id,
      targetConceptIds: blueprint.targetConceptIds,
      targetBridgeIds: blueprint.targetBridgeIds,
      cognitiveTask: blueprint.cognitiveTask,
      forbiddenPatterns: blueprint.forbiddenPatterns,
      decisionBlueprint: blueprint.decisionBlueprint,
      contextInstruction: contextInstructionFor(input, blueprint.id, index)
    })),
    digests: input.digests.map(digest => ({
      blueprintId: digest.blueprintId,
      targetConceptIds: digest.targetConceptIds,
      targetBridgeIds: digest.targetBridgeIds,
      coreIdea: digest.coreIdea,
      commonConfusion: digest.commonConfusion,
      correctPrinciple: digest.correctPrinciple,
      sourceFragmentIds: digest.sourceFragmentIds,
      decisionBlueprint: digest.decisionBlueprint
    }))
  };
}

function generationInstruction(input: SmaMilGenerationInput): string {
  const correctChoiceSchedule = input.blueprints
    .map((blueprint, index) => `posición ${index + 1}=${["A", "B", "C"][index % 3]}`)
    .join(", ");
  return `Eres MIL, el Motor de Ideas Limpias de SMA 1. Recibes fichas pedagógicas y una digestión estructurada del Documento Maestro. No recibes los TXT originales.

OBJETIVO:
- Crear exactamente una pregunta independiente por cada blueprint.
- Cada pregunta conserva el blueprintId correspondiente; el motor fijará internamente su posición, contexto y conocimientos.
- Cada pregunta debe comprobar si el estudiante puede reconocer una relación entre conocimientos, tomar una decisión y justificarla en una situación nueva.
- La pregunta debe necesitar el conocimiento de la unidad; no debe resolverse bien solo con sentido común.

REGLAS DE ESTRUCTURA:
- Cada blueprint produce su propio title, stimulus, prompt, choices, correctChoiceId y referencia privada.
- No crees un caseTitle ni un caseNarrative común. No conectes una pregunta con la historia de otra.
- Cada pregunta debe tener una sola decisión central y exactamente tres opciones: A, B y C.
- stimulus debe tener entre 160 y 210 caracteres con espacios. Describe solo el problema, los hechos y la restricción necesaria; no cuentes una solución ya probada ni una conclusión del personaje.
- prompt debe tener entre 45 y 90 caracteres con espacios. La suma de stimulus y prompt no puede superar 300 caracteres.
- Las tres opciones deben ser plausibles, profesionales, seguras y de extensión, tono, nivel de detalle y forma gramatical semejantes. Las tres deben proponer acciones defendibles; no escribas dos acciones serias junto a una alternativa absurda, extrema o claramente inferior.
- Una opción debe satisfacer la relación completa; cada distractor debe cometer un único error conceptual sutil.
- La ficha privada contiene condiciones y diferencias de distractor. Úsala para decidir qué relación debe conservar la opción correcta y qué único error conceptual tendrá cada distractor. No copies ni enumeres esas condiciones en la opción visible.
- Las tres opciones deben ser decisiones independientes y comprensibles por sí mismas. Deben diferir en un único punto conceptual, sin convertirse en una lista de pasos ni en un esqueleto repetido.
- No redactes el texto completo de las opciones. Devuelve choiceActions: exactamente tres elementos A, B y C, cada uno con exactamente una action breve. La aplicación usará esa action como toda la opción visible.
- La opción correcta debe integrar las condiciones privadas en una sola decisión observable. Cada distractor debe cometer un único error conceptual sutil. No copies cuatro pasos ni enumeres elementos de la teoría.
  - La action debe tener entre 80 y 105 caracteres con espacios, aproximadamente 10 a 18 palabras, expresar un verbo y un resultado o propósito concreto, y ocupar una sola oración. Las tres actions deben diferir entre sí por no más de 20 caracteres. No uses punto y coma, listas, dos puntos ni explicaciones causales.
  - El nombre del personaje ya aparece en la situación y en el prompt: no lo repitas en la opción salvo que sea imprescindible. No escribas frases como "comprendiendo que...". Nunca copies literalmente expresiones como "orientar la acción", "afrontar una dificultad", "tomar una decisión propia", "repetir después", "situación distinta" o cualquier etiqueta del ticket. No empieces con un infinitivo abstracto como "orientar", "afrontar", "tomar" o "repetir".
  - Las tres opciones deben ser comprensibles por separado, de 35 a 240 caracteres y sin diferencia de longitud que delate la respuesta. Pueden compartir una idea general, pero no repitas tres pasos completos en las tres.
  - Los distractores deben ser plausibles y discretos: no uses en ninguna opción "obviamente", "claramente", "siempre", "nunca", "solo", "únicamente", "sin revisar", "sin comprobar", "ignorar", "al azar" ni negaciones que delaten el error. La diferencia debe estar en la elección concreta, no en anunciar que una alternativa es mala.
- La respuesta correcta debe seguir exactamente este calendario privado: ${correctChoiceSchedule}. No lo cambies.
- prompt debe ser una pregunta breve, directa y natural, de una sola decisión: preferentemente "¿Qué debería hacer [personaje] para [objetivo observable]?". Debe pedir elegir una opción y justificarla con una evidencia de la situación; no uses metas vagas como "resolver de manera integral", "asegurar la continuidad", "recuperar la coherencia" o "impulsar la conexión". No debe pedir tres tareas distintas, no debe exigir un "fundamento técnico" genérico y no debe nombrar el conocimiento que se evalúa.

REGLAS DE CALIDAD:
  - Respeta exactamente blueprintId, position y conceptIds de cada ficha. scenarioKey es una cadena interna opaca: no intentes deducirla del contenido ni uses una clave de contexto visible.
  - Crea una situación autosuficiente y nueva. No copies ejemplos, frases, aplicaciones, personajes ni contextos del Documento Maestro.
  - La situación debe ser concreta y cotidiana, con una persona, objeto o actividad claramente observables. No la conviertas en una reunión, presentación, exposición, capacitación, inducción, comité, campaña, consulta clínica, operación portuaria, plataforma digital ni servicio corporativo. Tampoco pidas convencer, persuadir o presentar un mensaje: la decisión debe ocurrir dentro de una actividad concreta.
- Genera internamente varias situaciones candidatas y elige una actividad sustancialmente distinta de las fuentes y de las preguntas recientes.
- No uses ni reformules la plantilla “presentar datos, cifras, tablas o métricas frente a contar una historia para convencer a alguien”. Esa estructura está prohibida aunque cambies el sector, el personaje o el nombre. Tampoco uses variantes con informes, reportes, comités, clientes, campañas, presentaciones o exposiciones como pretexto para repetirla.
  - No conviertas automáticamente toda pregunta en una campaña, exposición, comité, crisis corporativa, presentación de diapositivas o problema de persuasión.
- Evita en la parte visible el vocabulario del ejemplo de prueba: datos, cifras, métricas, tablas, hojas de cálculo, Excel, informe técnico, reporte a clientes, comité, campaña, presentación, convencer, persuadir, storytelling, historia o relato. El escenario debe demostrar la relación conceptual mediante una decisión, no anunciarla con esas palabras.
- El escenario no puede adelantar la solución ni decir qué enfoque es insuficiente, correcto, humano, emocional, auténtico o mejor.
- El personaje no puede "notar", "saber", "recordar" ni "descubrir" el principio correcto. Tampoco describas que ya aplicó una acción y obtuvo un buen resultado: eso revelaría la respuesta.
- El escenario, el título y el prompt no pueden copiar ni mencionar las condiciones, ranuras o cambios privados. Solo deben describir la situación y su objetivo observable; la diferencia pedagógica debe descubrirse comparando las opciones.
- Trata "decisionBlueprint" y "DIGESTIONES PRIVADAS" como instrucciones de control, no como texto para copiar. Nunca repitas literalmente sus frases en title, stimulus, prompt ni actions; tradúcelas a hechos y acciones concretas del escenario. Evita expresiones internas como "aplicación conjunta", "resultado observable del caso", "ranura", "criterio" o "condición" en la parte visible.
- No pongas en el escenario la repetición, la variación, la autonomía, la transformación, la maestría ni las restricciones pedagógicas; esas diferencias pertenecen únicamente a las opciones y a la información privada.
  - El prompt debe ser una pregunta completa, contener los signos de apertura y cierre "¿" y "?", y terminar con "?". Si falta cualquiera de los dos signos, la salida es inválida. No uses en el título, escenario ni prompt: aprendizaje, entrenar, entrenamiento, autonomía, repetir, repetición, variación, transferencia, transformación, maestría, situación distinta, misma situación, condición pedagógica o restricción pedagógica.
- La rúbrica privada debe tener al menos dos criterios: elección de la opción y calidad de la justificación.
- No nombres conceptos, ideas limpias, confusiones, rúbricas, códigos ni respuestas esperadas en la parte visible.
- No uses definiciones, memoria literal, “qué es”, “define”, “recuerda”, “memoriza”, “copia” o “repite”.
- No uses información externa necesaria para escoger la opción. Si el escenario necesita datos, inclúyelos de forma neutral.
- No reveles la respuesta en title, stimulus, prompt ni choices. correctChoiceId, rubric y referenceAnswerOutline son privados.
- Incluye el blueprintId y los conceptIds dentro de referenceAnswerOutline para conservar la trazabilidad privada.
- Devuelve únicamente JSON válido.

FICHAS DE EVALUACIÓN:
${JSON.stringify(input.blueprints.map(blueprint => ({
  blueprintId: blueprint.id,
  targetConceptIds: blueprint.targetConceptIds,
  targetBridgeIds: blueprint.targetBridgeIds,
  cognitiveTask: blueprint.cognitiveTask,
  contextInstruction: contextInstructionFor(input, blueprint.id, input.blueprints.findIndex(item => item.id === blueprint.id)),
  forbiddenPatterns: blueprint.forbiddenPatterns,
  decisionBlueprint: blueprint.decisionBlueprint
})))}

DIGESTIONES PRIVADAS:
${JSON.stringify(input.digests.map(digest => ({
  blueprintId: digest.blueprintId,
  targetConceptIds: digest.targetConceptIds,
  targetBridgeIds: digest.targetBridgeIds,
  coreIdea: digest.coreIdea,
  commonConfusion: digest.commonConfusion,
  correctPrinciple: digest.correctPrinciple,
  contextInstruction: contextInstructionFor(input, digest.blueprintId, input.digests.findIndex(item => item.blueprintId === digest.blueprintId)),
  sourceFragmentIds: digest.sourceFragmentIds,
  decisionBlueprint: {
    objective: digest.decisionBlueprint.objective,
    conditions: digest.decisionBlueprint.conditions,
    actionSlots: digest.decisionBlueprint.actionSlots,
    distractorChanges: digest.decisionBlueprint.distractorChanges
  }
})))}
`;
}

function selectValidCandidateCombination(
  raw: any,
  master: SmaUnitKnowledgeMaster,
  blueprints: SmaQuestionBlueprint[]
): SmaMilGenerationResult {
  const interactions = Array.isArray(raw?.interactions) ? raw.interactions : [];
  const validByBlueprint = blueprints.map(blueprint => interactions
    .filter((interaction: any) => String(interaction?.blueprintId || "") === blueprint.id)
    .filter((interaction: any) => validateMilGeneration({ interactions: [interaction] }, master, [blueprint]).length === 0)
    .slice(0, 2));
  const missingIndex = validByBlueprint.findIndex(candidates => candidates.length === 0);
  if (missingIndex >= 0) {
    const blueprint = blueprints[missingIndex];
    const rejected = interactions.filter((interaction: any) => String(interaction?.blueprintId || "") === blueprint.id);
    const reasons = rejected.flatMap((interaction: any) => validateMilGeneration({ interactions: [interaction] }, master, [blueprint]));
    console.warn("[SMA MIL] Pregunta visible rechazada", JSON.stringify({
      blueprintId: blueprint.id,
      candidates: rejected.map((interaction: any) => ({
        title: String(interaction?.title || ""),
        stimulus: String(interaction?.stimulus || ""),
        prompt: String(interaction?.prompt || ""),
        choices: Array.isArray(interaction?.choices)
          ? interaction.choices.map((choice: any) => ({ id: String(choice?.id || ""), text: String(choice?.text || "") }))
          : []
      })),
      reasons: [...new Set(reasons)].slice(0, 8)
    }));
    throw new Error(`MIL rechazó la generación: ${[...new Set(reasons)].slice(0, 8).join(" | ") || `Falta una candidata válida para '${blueprint.id}'.`}`);
  }

  const combinations: any[][] = [[]];
  for (const candidates of validByBlueprint) {
    const current = combinations.splice(0, combinations.length);
    for (const combination of current) for (const candidate of candidates) combinations.push([...combination, candidate]);
  }
  for (const interactionsCandidate of combinations.slice(0, 64)) {
    const result = { interactions: interactionsCandidate } as SmaMilGenerationResult;
    if (validateMilGeneration(result, master, blueprints).length === 0) return result;
  }
  const fallback = { interactions: validByBlueprint.map(candidates => candidates[0]) } as SmaMilGenerationResult;
  const errors = validateMilGeneration(fallback, master, blueprints);
  throw new Error(`MIL rechazó la generación: ${errors.slice(0, 8).join(" | ")}`);
}

export async function generateMilQuestions(
  master: SmaUnitKnowledgeMaster,
  blueprints: SmaQuestionBlueprint[],
  options: SmaMilGenerationOptions = {}
): Promise<SmaMilGenerationResult> {
  const provider: AIProvider = options.provider || getAIProvider();
  const input = buildInput(master, blueprints);
  const response = await provider.analyze(
    JSON.stringify(buildModelPayload(input)),
    generationInstruction(input),
    generationSchema,
    options.signal
  );
  let parsed: unknown;
  try {
    parsed = applyControlledMetadata(normalizeChoiceActions(JSON.parse(cleanJson(response)), blueprints), input);
  } catch {
    throw new Error("MIL no pudo interpretar la respuesta estructurada de la IA.");
  }
  return selectValidCandidateCombination(parsed, master, blueprints);
}

/** Alias temporal para scripts antiguos; la responsabilidad nueva es generar preguntas independientes. */
export const generateMilCase = generateMilQuestions;
