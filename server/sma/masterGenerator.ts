import crypto from "crypto";
import { AIProvider, getAIProvider } from "../knowledge/lessonAnalyzer";
import { getActiveModel, getActiveProvider } from "../knowledge/modelConfig";
import {
  SmaMasterAntipattern,
  SmaMasterBridge,
  SmaMasterConcept,
  SmaMasterRubric,
  SmaTransferContext,
  SmaUnitKnowledgeMaster
} from "../../src/smaExamTypes";
import { SmaSourceBundle } from "./sourceBundle";
import { normalizeSmaMasterTraceability } from "./masterTraceability";
import { generateStagedMasterRaw } from "./stagedMasterGeneration";
import { buildWordNgramHashes } from "./textFingerprint";

export const SMA_MASTER_GENERATOR_VERSION = "2.0.0-staged-unit-master-mil";

function idForAlias(map: Map<string, string>, alias: string): string | undefined {
  for (const [id, value] of map.entries()) if (value === alias) return id;
  return undefined;
}

function validateMaster(raw: any, source: SmaSourceBundle): string[] {
  const errors: string[] = [];
  if (!raw || typeof raw !== "object") return ["La salida no es un objeto JSON."];
  const concepts = Array.isArray(raw.concepts) ? raw.concepts : [];
  if (concepts.length === 0) errors.push("El inventario de conocimiento está vacío.");
  const lessonAliases = new Set(source.lessonAliases.values());
  const fragmentAliases = new Set(source.fragmentAliases.values());
  const conceptIds = new Set<string>();
  const representedLessons = new Set<string>();
  for (const concept of concepts) {
    const id = String(concept?.id || "").trim();
    if (!id || conceptIds.has(id)) errors.push("Hay conceptos con ID vacío o duplicado.");
    conceptIds.add(id);
    if (!String(concept?.name || "").trim() || !String(concept?.definition || "").trim() || !String(concept?.application || "").trim()) errors.push(`El concepto '${id || "?"}' está incompleto.`);
    if (!["critical", "high", "medium"].includes(concept?.importance)) errors.push(`Importancia inválida en '${id || "?"}'.`);
    if (!Array.isArray(concept?.lessonAliases) || concept.lessonAliases.length === 0 || concept.lessonAliases.some((alias: string) => !lessonAliases.has(alias))) errors.push(`Lección inválida en '${id || "?"}'.`);
    concept.lessonAliases?.forEach((alias: string) => representedLessons.add(alias));
    if (!Array.isArray(concept?.sourceFragmentAliases) || concept.sourceFragmentAliases.length === 0 || concept.sourceFragmentAliases.some((alias: string) => !fragmentAliases.has(alias))) errors.push(`Trazabilidad inválida en '${id || "?"}'.`);
  }
  for (const alias of lessonAliases) if (!representedLessons.has(alias)) errors.push(`La lección ${alias} no está representada en el inventario.`);

  const bridges = Array.isArray(raw.bridges) ? raw.bridges : [];
  if (source.lessons.length > 1 && bridges.length === 0) errors.push("Faltan puentes entre lecciones.");
  const bridgeIds = new Set<string>();
  for (const bridge of bridges) {
    const id = String(bridge?.id || "").trim();
    if (!id || bridgeIds.has(id)) errors.push("Hay puentes con ID vacío o duplicado.");
    bridgeIds.add(id);
    if (!conceptIds.has(bridge?.conceptAId) || !conceptIds.has(bridge?.conceptBId) || bridge?.conceptAId === bridge?.conceptBId) errors.push(`El puente '${id || "?"}' conecta conceptos inválidos.`);
    if (!String(bridge?.description || "").trim()) errors.push(`El puente '${id || "?"}' no tiene explicación.`);
    if (!Array.isArray(bridge?.lessonAliases) || bridge.lessonAliases.length < (source.lessons.length > 1 ? 2 : 1) || bridge.lessonAliases.some((alias: string) => !lessonAliases.has(alias))) errors.push(`El puente '${id || "?"}' no integra lecciones válidas.`);
    if (!Array.isArray(bridge?.sourceFragmentAliases) || bridge.sourceFragmentAliases.length === 0 || bridge.sourceFragmentAliases.some((alias: string) => !fragmentAliases.has(alias))) errors.push(`El puente '${id || "?"}' no tiene trazabilidad válida.`);
  }

  const antipatterns = Array.isArray(raw.antipatterns) ? raw.antipatterns : [];
  if (antipatterns.length === 0) errors.push("El catálogo de antipatrones está vacío.");
  for (const antipattern of antipatterns) {
    if (!String(antipattern?.id || "").trim() || !String(antipattern?.name || "").trim() || !String(antipattern?.erroneousBelief || "").trim() || !String(antipattern?.technicalReality || "").trim() || !String(antipattern?.evaluationUse || "").trim()) errors.push("Hay un antipatrón incompleto.");
    if (!Array.isArray(antipattern?.conceptIds) || antipattern.conceptIds.length === 0 || antipattern.conceptIds.some((id: string) => !conceptIds.has(id))) errors.push(`El antipatrón '${antipattern?.id || "?"}' referencia conceptos inválidos.`);
    if (!Array.isArray(antipattern?.sourceFragmentAliases) || antipattern.sourceFragmentAliases.length === 0 || antipattern.sourceFragmentAliases.some((alias: string) => !fragmentAliases.has(alias))) errors.push(`El antipatrón '${antipattern?.id || "?"}' no tiene trazabilidad válida.`);
  }

  for (const level of ["expert", "competent", "insufficient"]) {
    const value = raw.rubric?.[level];
    const minimumScore = Number(value?.minimumScore);
    if (!value || !String(value.label || "").trim() || !String(value.description || "").trim() || !Number.isFinite(minimumScore) || minimumScore < 0 || minimumScore > 100) errors.push(`La rúbrica '${level}' está incompleta o fuera de la escala 0 a 100.`);
  }
  const expertScore = Number(raw.rubric?.expert?.minimumScore);
  const competentScore = Number(raw.rubric?.competent?.minimumScore);
  const insufficientScore = Number(raw.rubric?.insufficient?.minimumScore);
  if (Number.isFinite(expertScore) && Number.isFinite(competentScore) && Number.isFinite(insufficientScore) && !(expertScore > competentScore && competentScore > insufficientScore)) errors.push("Los niveles de la rúbrica no están ordenados de experto a insuficiente.");
  const contexts = Array.isArray(raw.transferContexts) ? raw.transferContexts : [];
  if (contexts.length < 3) errors.push("Se necesitan al menos tres contextos de transferencia para evitar escenarios repetitivos.");
  const contextKeys = new Set<string>();
  for (const context of contexts) {
    const key = String(context?.key || "").trim();
    if (!key || contextKeys.has(key) || !String(context?.label || "").trim() || !String(context?.description || "").trim() || !String(context?.suitabilityReason || "").trim()) errors.push("Hay contextos de transferencia vacíos o duplicados.");
    contextKeys.add(key);
  }

  const required = new Set(Array.isArray(raw.coverage?.requiredConceptIds) ? raw.coverage.requiredConceptIds : []);
  const supporting = new Set(Array.isArray(raw.coverage?.supportingConceptIds) ? raw.coverage.supportingConceptIds : []);
  const expectedRequired = concepts.filter((concept: any) => concept.importance === "critical" || concept.importance === "high").map((concept: any) => concept.id);
  const expectedSupporting = concepts.filter((concept: any) => concept.importance === "medium").map((concept: any) => concept.id);
  if (expectedRequired.some((id: string) => !required.has(id)) || [...required].some(id => !expectedRequired.includes(String(id)))) errors.push("La cobertura obligatoria no coincide con los conceptos críticos y altos.");
  if (expectedSupporting.some((id: string) => !supporting.has(id)) || [...supporting].some(id => !expectedSupporting.includes(String(id)))) errors.push("La cobertura de apoyo no coincide con los conceptos medios.");
  return [...new Set(errors)];
}

function toMaster(raw: any, source: SmaSourceBundle, version: number): SmaUnitKnowledgeMaster {
  const concepts: SmaMasterConcept[] = raw.concepts.map((concept: any) => ({
    id: String(concept.id),
    name: String(concept.name).trim(),
    importance: concept.importance,
    definition: String(concept.definition).trim(),
    application: String(concept.application).trim(),
    lessonIds: concept.lessonAliases.map((alias: string) => idForAlias(source.lessonAliases, alias)).filter(Boolean),
    sourceFragmentIds: concept.sourceFragmentAliases.map((alias: string) => idForAlias(source.fragmentAliases, alias)).filter(Boolean)
  }));
  const bridges: SmaMasterBridge[] = raw.bridges.map((bridge: any) => ({
    id: String(bridge.id),
    conceptAId: String(bridge.conceptAId),
    conceptBId: String(bridge.conceptBId),
    description: String(bridge.description).trim(),
    lessonIds: bridge.lessonAliases.map((alias: string) => idForAlias(source.lessonAliases, alias)).filter(Boolean),
    sourceFragmentIds: bridge.sourceFragmentAliases.map((alias: string) => idForAlias(source.fragmentAliases, alias)).filter(Boolean)
  }));
  const antipatterns: SmaMasterAntipattern[] = raw.antipatterns.map((antipattern: any) => ({
    id: String(antipattern.id),
    name: String(antipattern.name).trim(),
    erroneousBelief: String(antipattern.erroneousBelief).trim(),
    technicalReality: String(antipattern.technicalReality).trim(),
    evaluationUse: String(antipattern.evaluationUse).trim(),
    conceptIds: antipattern.conceptIds.map(String),
    sourceFragmentIds: antipattern.sourceFragmentAliases.map((alias: string) => idForAlias(source.fragmentAliases, alias)).filter(Boolean)
  }));
  const mapLevel = (level: any) => ({ label: String(level.label).trim(), description: String(level.description).trim(), minimumScore: Number(level.minimumScore) });
  const rubric: SmaMasterRubric = { expert: mapLevel(raw.rubric.expert), competent: mapLevel(raw.rubric.competent), insufficient: mapLevel(raw.rubric.insufficient) };
  const transferContexts: SmaTransferContext[] = raw.transferContexts.map((context: any) => ({
    key: String(context.key).trim(),
    label: String(context.label).trim(),
    description: String(context.description).trim(),
    suitabilityReason: String(context.suitabilityReason).trim()
  }));
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    courseId: source.course.id,
    unitId: source.unit.id,
    version,
    generatorVersion: SMA_MASTER_GENERATOR_VERSION,
    provider: getActiveProvider(),
    model: getActiveModel(),
    sourceFingerprint: source.sourceFingerprint,
    status: "ready",
    generatedAt: now,
    updatedAt: now,
    includedLessonIds: source.lessons.map(lesson => lesson.id),
    concepts,
    bridges,
    antipatterns,
    rubric,
    transferContexts,
    coverage: {
      requiredConceptIds: raw.coverage.requiredConceptIds.map(String),
      supportingConceptIds: raw.coverage.supportingConceptIds.map(String),
      includedLessonIds: source.lessons.map(lesson => lesson.id)
    },
    sourceFragmentOverlapHashes: Object.fromEntries(
      source.fragments.map(fragment => [fragment.id, buildWordNgramHashes(fragment.text)])
    ),
    isCurrent: false
  };
}

export async function generateSmaUnitKnowledgeMaster(
  source: SmaSourceBundle,
  version: number,
  options: { provider?: AIProvider; signal?: AbortSignal } = {}
): Promise<SmaUnitKnowledgeMaster> {
  const provider = options.provider || getAIProvider();
  const parsed = await generateStagedMasterRaw(source, provider, options.signal);
  const normalized = normalizeSmaMasterTraceability(parsed, source);
  const errors = validateMaster(normalized, source);
  if (errors.length === 0) return toMaster(normalized, source, version);
  throw new Error(`No se pudo crear un Documento Maestro válido: ${errors.slice(0, 8).join(" | ")}`);
}
