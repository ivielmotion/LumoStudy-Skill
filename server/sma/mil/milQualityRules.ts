import { SmaQuestionBlueprint, SmaUnitKnowledgeMaster } from "../../../src/smaExamTypes";
import { countSharedHashes, buildWordNgramHashes } from "../textFingerprint";
import { buildMilIdeaDigest } from "./milDigest";
import { SmaMilGenerationResult } from "./milContract";

function normalize(value: string): string {
  return value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();
}

function targetSet(blueprint: SmaQuestionBlueprint): Set<string> {
  return new Set(blueprint.targetConceptIds);
}

function hasSameValues(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every(value => right.includes(value));
}

function visibleLeak(text: string): boolean {
  return /\b(?:idea\s+pura|confusion\s+comun|respuesta\s+correcta|referenceansweroutline|conceptids|rubrica\s+privada|segun\s+el\s+documento\s+maestro|condicion\s+pedagogica|ranura\s+de\s+accion|transferencia\s+y\s+consolidacion)\b/i.test(normalize(text));
}

function decisionBlueprintLeak(text: string, blueprint: SmaQuestionBlueprint): boolean {
  const privateBlueprint = blueprint.decisionBlueprint;
  if (!privateBlueprint) return false;
  const normalized = normalize(text);
  return [privateBlueprint.objective, ...privateBlueprint.conditions]
    .some(value => value.trim().length >= 28 && normalized.includes(normalize(value)));
}

function publicFrameworkLeak(text: string): boolean {
  return /\b(?:secuencia\s+de\s+entrenamiento|situacion\s+distinta|misma\s+situacion|restriccion(?:es)?\s+pedagogica(?:s)?|condiciones?\s+de\s+la\s+ficha|ranuras?)\b/i.test(normalize(text));
}

function directConceptLeak(text: string, master: SmaUnitKnowledgeMaster): boolean {
  const normalized = normalize(text);
  return master.concepts
    .map(concept => normalize(concept.name))
    .filter(name => name.length >= 8)
    .some(name => normalized.includes(name));
}

function privateIdeaLeak(text: string, master: SmaUnitKnowledgeMaster, blueprint: SmaQuestionBlueprint): boolean {
  const digest = buildMilIdeaDigest(master, blueprint);
  const normalized = normalize(text);
  return [digest.correctPrinciple, digest.commonConfusion]
    .map(normalize)
    .filter(value => value.length >= 24)
    .some(value => normalized.includes(value));
}

function copiedSource(text: string, blueprint: SmaQuestionBlueprint, master: SmaUnitKnowledgeMaster): boolean {
  const generatedHashes = buildWordNgramHashes(text);
  if (generatedHashes.length === 0 || !master.sourceFragmentOverlapHashes) return false;
  return blueprint.sourceFragmentIds.some(fragmentId => {
    const sourceHashes = master.sourceFragmentOverlapHashes?.[fragmentId] || [];
    return countSharedHashes(generatedHashes, sourceHashes) >= 2;
  });
}

function repeatsDataAgainstStory(text: string): boolean {
  const normalized = normalize(text);
  const dataTerms = /\b(?:datos|cifras|metricas|estadisticas|indicadores|numeros|tablas?|hojas?\s+de\s+calculo|excel|informe\s+tecnico)\b/;
  const storyTerms = /\b(?:historia|historias|relato|relatos|narrativa|narrativas|testimonio|emocion|emocional|storytelling)\b/;
  const persuasionTerms = /\b(?:presentar|presentacion|exponer|convencer|persuadir|comite|inversionistas?|donantes?|campana|clientes?)\b/;
  return dataTerms.test(normalized) && storyTerms.test(normalized) && persuasionTerms.test(normalized);
}

function hasObviousChoiceCue(text: string): boolean {
  return /\b(?:obviamente|claramente|siempre|nunca|unicamente|solo|no\s+hacer\s+nada|al\s+azar|improvisar|distraer|sin\s+(?:cambios|mensajes|comprobar|revisar))\b/i.test(normalize(text));
}

function scenarioRevealsAnswer(text: string): boolean {
  const normalized = normalize(text);
  return /\b(?:sabe|recuerda|descubre|comprende)\s+que\b/.test(normalized)
    || /\bal\s+(?:explicar|aplicar|usar|cambiar|mostrar)\b.{0,140}\b(?:nota|observa|logra|consigue|mejora|aumenta)\b/.test(normalized);
}

function hasOverloadedPrompt(text: string): boolean {
  const matches = normalize(text).match(/\b(?:diagnostica|diagnostique|identifica|identifique|analiza|analice|determina|determine|propone|proponga|justifica|justifique)\b/g) || [];
  return matches.length > 2;
}

function hasVaguePrompt(text: string): boolean {
  return /\b(?:de\s+manera\s+integral|plan\s+de\s+accion|asegurar\s+la\s+continuidad|recuperar\s+la\s+coherencia|impulsar\s+la\s+conexion|resolver\s+el\s+problema)\b/i.test(normalize(text));
}

function balancedChoices(choices: Array<{ text?: unknown }>): boolean {
  const lengths = choices.map(choice => String(choice.text || "").trim().length);
  if (lengths.some(length => length < 45 || length > 240)) return false;
  const shortest = Math.max(1, Math.min(...lengths));
  const longest = Math.max(...lengths);
  return longest / shortest <= 1.35 && longest - shortest <= Math.max(35, longest * 0.2);
}

function oneDecisionPerChoice(choices: Array<{ text?: unknown }>): boolean {
  return choices.every(choice => {
    const text = String(choice.text || "").trim();
    const sentenceMarks = text.match(/[.!?]/g) || [];
    return sentenceMarks.length <= 1 && !/[;:]/.test(text);
  });
}

function hasRepeatedNamedSubject(text: string): boolean {
  const ignored = new Set(["La", "El", "Los", "Las", "Una", "Un", "Se", "Al", "En", "Con", "Para", "Luego", "Después", "Antes", "Así", "Esto", "Ese", "Esa", "Cada"]);
  const names = text.match(/\b[A-ZÁÉÍÓÚÑ][a-záéíóúñ]{2,}\b/g) || [];
  const counts = new Map<string, number>();
  for (const name of names) {
    if (ignored.has(name)) continue;
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  return [...counts.values()].some(count => count >= 3);
}

function compactChoiceActions(choiceActions: unknown): boolean {
  if (!Array.isArray(choiceActions) || choiceActions.length !== 3) return false;
  return choiceActions.every((choice: any) => {
    if (!Array.isArray(choice?.actions) || choice.actions.length !== 1) return false;
    return choice.actions.every((action: unknown) => {
      const value = String(action || "").trim();
      const words = value.split(/\s+/).filter(Boolean);
      return value.length >= 25 && value.length <= 220 && words.length >= 6 && words.length <= 30;
    });
  });
}

export function validateMilGeneration(
  raw: unknown,
  master: SmaUnitKnowledgeMaster,
  blueprints: SmaQuestionBlueprint[]
): string[] {
  const errors: string[] = [];
  if (!raw || typeof raw !== "object") return ["MIL no devolvió un objeto."];
  const candidate = raw as Partial<SmaMilGenerationResult> & { caseTitle?: unknown; caseNarrative?: unknown };
  if ("caseTitle" in candidate || "caseNarrative" in candidate) errors.push("MIL creó un caso global; cada pregunta debe tener su propio escenario.");

  const interactions = Array.isArray(candidate.interactions) ? candidate.interactions : [];
  if (interactions.length !== blueprints.length) errors.push("MIL no creó exactamente una pregunta por ficha de evaluación.");

  const validConceptIds = new Set(master.concepts.map(concept => concept.id));
  const seenBlueprints = new Set<string>();
  const seenPositions = new Set<number>();
  const seenVisibleTexts = new Set<string>();
  const correctChoiceIds: string[] = [];
  const covered = new Set<string>();

  for (const interaction of interactions) {
    const blueprintId = String(interaction?.blueprintId || "");
    const blueprint = blueprints.find(item => item.id === blueprintId);
    if (!blueprint || seenBlueprints.has(blueprintId)) {
      errors.push("MIL devolvió una ficha inexistente o repetida.");
      continue;
    }
    seenBlueprints.add(blueprintId);

    const position = Number(interaction?.position);
    if (!Number.isInteger(position) || position < 1 || seenPositions.has(position)) errors.push("MIL devolvió posiciones inválidas o repetidas.");
    seenPositions.add(position);

    const title = String(interaction?.title || "").trim();
    const stimulus = String(interaction?.stimulus || "").trim();
    const prompt = String(interaction?.prompt || "").trim();
    const choices = Array.isArray(interaction?.choices) ? interaction.choices : [];
    const publicFrame = `${title} ${stimulus} ${prompt}`;
    const visibleText = `${publicFrame} ${choices.map((choice: any) => String(choice?.text || "")).join(" ")}`;
    const visibleKey = normalize(`${title} ${stimulus} ${prompt}`);

    if (title.length < 5 || stimulus.length < 160 || prompt.length < 45 || !/[?¿]/.test(prompt)) errors.push("Una pregunta no tiene un escenario o decisión clara.");
    if (stimulus.length > 210 || prompt.length > 90 || stimulus.length + prompt.length > 300) errors.push("La pregunta supera la longitud permitida.");
    if (seenVisibleTexts.has(visibleKey)) errors.push("MIL repitió el escenario o la estructura visible.");
    seenVisibleTexts.add(visibleKey);
    if (visibleLeak(visibleText)) errors.push("La pregunta revela información interna de MIL.");
    if (visibleLeak(publicFrame) || publicFrameworkLeak(publicFrame) || decisionBlueprintLeak(publicFrame, blueprint)) errors.push(`El marco visible revela condiciones privadas de la ficha (${blueprintId}).`);
    if (directConceptLeak(visibleText, master)) errors.push("La pregunta revela directamente un concepto del Documento Maestro.");
    if (privateIdeaLeak(visibleText, master, blueprint)) errors.push("La pregunta revela la respuesta o la confusión privada de la ficha.");
    if (/\b(?:que\s+es|define|memoriza|recuerda|copia|repite)\b/i.test(normalize(prompt))) errors.push("La pregunta pide memoria literal en lugar de aplicación.");
    if (hasOverloadedPrompt(prompt)) errors.push("La pregunta mezcla demasiadas tareas; debe tener una decisión central.");
    if (hasVaguePrompt(prompt)) errors.push("La pregunta usa un objetivo abstracto; debe pedir una acción observable.");
    if (scenarioRevealsAnswer(stimulus)) errors.push("El escenario adelanta la respuesta correcta.");
    if (repeatsDataAgainstStory(visibleText)) errors.push("La pregunta repite la plantilla de datos contra historia/persuasión.");
    if (copiedSource(visibleText, blueprint, master)) errors.push("La pregunta contiene una coincidencia excesiva con la fuente original.");

    if (choices.length !== 3) errors.push("Cada pregunta MIL debe tener exactamente tres opciones.");
    const choiceActions = (interaction as any)?.choiceActions;
    if (!Array.isArray(choiceActions) || choiceActions.length !== 3) errors.push("MIL no devolvió las tres acciones alternativas estructuradas.");
    if (!compactChoiceActions(choiceActions)) errors.push("Las opciones deben ser tres decisiones breves y directas.");
    const choiceIds = new Set(choices.map((choice: any) => String(choice?.id || "").toUpperCase()));
    const correctChoiceId = String(interaction?.correctChoiceId || "").toUpperCase();
    correctChoiceIds.push(correctChoiceId);
    if (choiceIds.size !== 3 || !choiceIds.has("A") || !choiceIds.has("B") || !choiceIds.has("C") || !choiceIds.has(correctChoiceId)) errors.push("Las opciones o la respuesta privada son inválidas.");
    if (choices.some((choice: any) => !String(choice?.label || "").trim() || !String(choice?.text || "").trim())) errors.push("Una opción está incompleta.");
    if (new Set(choices.map((choice: any) => normalize(String(choice?.text || "")))).size !== choices.length) errors.push("MIL repitió una o más opciones; las alternativas deben ser distintas.");
    if (!balancedChoices(choices)) errors.push("Las opciones no tienen equilibrio suficiente de extensión.");
    if (choices.some((choice: any) => hasRepeatedNamedSubject(String(choice?.text || "")))) errors.push("Una opción repite innecesariamente el nombre del personaje.");
    if (!oneDecisionPerChoice(choices)) errors.push("Una opción contiene varias acciones o una lista; debe expresar una sola decisión.");
    if (choices.some((choice: any) => String(choice?.id || "").toUpperCase() !== correctChoiceId && hasObviousChoiceCue(String(choice?.text || "")))) {
      errors.push(`Una opción contiene una pista que delata que es incorrecta (${blueprintId}).`);
    }

    if (String(interaction?.scenarioKey || "") !== blueprint.transferContextKey) errors.push("La pregunta cambió el contexto fijado por el Planificador.");
    const ids = Array.isArray(interaction?.conceptIds) ? interaction.conceptIds.map(String) : [];
    if (!hasSameValues(ids, blueprint.targetConceptIds)) errors.push("La pregunta cambió los conocimientos fijados por el Planificador.");
    if (ids.length === 0 || ids.some(id => !validConceptIds.has(id))) errors.push("La pregunta referencia conocimientos inexistentes.");
    ids.forEach(id => covered.add(id));

    const lessons = new Set(ids.flatMap(id => master.concepts.find(concept => concept.id === id)?.lessonIds || []));
    if (master.includedLessonIds.length > 1 && lessons.size < 2) errors.push("La pregunta no integra conocimientos de lecciones diferentes.");
    if (!Array.isArray(interaction?.rubric) || interaction.rubric.length < 2) errors.push("La pregunta no tiene una rúbrica privada suficiente.");
    const weights = (interaction.rubric || []).map(item => Number(item?.weight));
    if (weights.some(weight => !Number.isFinite(weight) || weight <= 0) || weights.reduce((sum, weight) => sum + weight, 0) <= 0) errors.push("La rúbrica privada tiene pesos inválidos.");
    const reference = Array.isArray(interaction?.referenceAnswerOutline) ? interaction.referenceAnswerOutline.map(String).join(" ") : "";
    if (!reference || !reference.includes(blueprint.id) || ids.some(id => !reference.includes(id))) errors.push("La referencia privada no conserva la ficha y sus conocimientos.");
    if (!targetSet(blueprint).size) errors.push("La ficha no tiene conocimientos objetivo.");
  }

  for (const blueprint of blueprints) if (!seenBlueprints.has(blueprint.id)) errors.push(`Falta la pregunta de la ficha '${blueprint.id}'.`);
  for (const id of [...new Set(blueprints.flatMap(blueprint => blueprint.targetConceptIds))]) if (!covered.has(id)) errors.push(`El conocimiento '${id}' no está cubierto.`);

  if (interactions.length > 2) {
    const counts = ["A", "B", "C"].map(id => correctChoiceIds.filter(choiceId => choiceId === id).length);
    if (counts.some(count => count === 0) || Math.max(...counts) - Math.min(...counts) > 1) errors.push("Las respuestas correctas no están distribuidas entre A, B y C.");
  }
  return [...new Set(errors)];
}
