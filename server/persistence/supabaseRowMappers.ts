import {
  Course,
  CourseUnit,
  Lesson,
  SourceMaterial,
  SourceFragment,
  KnowledgeItem,
  CourseKnowledge,
  CourseKnowledgeItem,
  CourseKnowledgeEvidence,
  KnowledgeRelation,
  StudyPackage,
  StudyGuideEntry,
  StudyActivity,
  StudyPackageCoverage,
  StudyPackageDeliveryState,
  StudySession,
  ReviewPackage,
  ReviewActivity,
  ReviewPackageCoverage,
  ReviewPackageDeliveryState,
  ReviewSession,
  ReviewActivityOutcome
} from "../../src/types";

const KNOWLEDGE_TYPES = new Set([
  "concept",
  "subconcept",
  "definition",
  "principle",
  "rule",
  "method",
  "process",
  "technical_term",
  "example",
  "case_study"
]);

const IMPORTANCES = new Set([
  "critical",
  "high",
  "medium",
  "low"
]);

const SCOPES = new Set([
  "general",
  "domain_specific",
  "case_specific"
]);

const RELATION_TYPES = new Set([
  "prerequisite",
  "extension",
  "related",
  "similar",
  "continues",
  "extends",
  "complements",
  "compares",
  "contradicts",
  "illustrates"
]);

const MATERIAL_STATUSES = new Set([
  "processing",
  "ready",
  "error"
]);

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function record(value: unknown, label: string): UnknownRecord {
  if (!isRecord(value)) throw new Error(`${label} debe ser un objeto.`);
  return value;
}

function requiredString(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${label} debe ser un string no vacio.`);
  }
  return value;
}

function optionalString(value: unknown, label: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  return requiredString(value, label);
}

function optionalActivityText(value: unknown, label: string): string | undefined {
  if (typeof value === "string" && !value.trim()) return undefined;
  return optionalString(value, label);
}

function stringArray(value: unknown, label: string, allowUndefined = false): string[] {
  if (value === undefined || value === null) {
    if (allowUndefined) return [];
    throw new Error(`${label} debe ser un array de strings.`);
  }
  if (!Array.isArray(value) || value.some(item => typeof item !== "string")) {
    throw new Error(`${label} debe ser un array de strings.`);
  }
  return [...value];
}

function numberValue(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${label} debe ser un numero finito.`);
  }
  return value;
}

function integerValue(value: unknown, label: string, minimum = 0): number {
  const number = numberValue(value, label);
  if (!Number.isInteger(number) || number < minimum) {
    throw new Error(`${label} debe ser un entero mayor o igual a ${minimum}.`);
  }
  return number;
}

function booleanValue(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") throw new Error(`${label} debe ser booleano.`);
  return value;
}

function isKnowledgeType(value: unknown): value is KnowledgeItem["type"] {
  return typeof value === "string" && KNOWLEDGE_TYPES.has(value);
}

function isImportance(value: unknown): value is KnowledgeItem["importance"] {
  return typeof value === "string" && IMPORTANCES.has(value);
}

function isScope(value: unknown): value is NonNullable<KnowledgeItem["scope"]> {
  return typeof value === "string" && SCOPES.has(value);
}

function isRelationType(value: unknown): value is KnowledgeRelation["relationType"] {
  return typeof value === "string" && RELATION_TYPES.has(value);
}

function isMaterialStatus(value: unknown): value is NonNullable<SourceMaterial["status"]> {
  return typeof value === "string" && MATERIAL_STATUSES.has(value);
}

function knowledgeType(value: unknown, label: string): KnowledgeItem["type"] {
  if (!isKnowledgeType(value)) {
    throw new Error(`${label} no coincide con los tipos de conocimiento actuales.`);
  }
  return value;
}

function importance(value: unknown, label: string): KnowledgeItem["importance"] {
  if (!isImportance(value)) {
    throw new Error(`${label} no coincide con KnowledgeItem.importance.`);
  }
  return value;
}

function scope(value: unknown, label: string): NonNullable<KnowledgeItem["scope"]> {
  if (!isScope(value)) {
    throw new Error(`${label} no coincide con KnowledgeItem.scope.`);
  }
  return value;
}

function relationType(value: unknown, label: string): KnowledgeRelation["relationType"] {
  if (!isRelationType(value)) {
    throw new Error(`${label} no coincide con KnowledgeRelation.relationType.`);
  }
  return value;
}

function numericMap(value: unknown, label: string): Record<string, number> {
  if (!isRecord(value)) throw new Error(`${label} debe ser un mapa de numeros.`);
  const result: Record<string, number> = {};
  for (const [key, entry] of Object.entries(value)) {
    result[key] = integerValue(entry, `${label}.${key}`);
  }
  return result;
}

function materialStatus(value: unknown, label: string): SourceMaterial["status"] {
  if (value === undefined || value === null) return undefined;
  if (!isMaterialStatus(value)) {
    throw new Error(`${label} no coincide con el estado de material actual.`);
  }
  return value;
}

function persistedDate(value: unknown, label: string): string {
  const raw = requiredString(value, label);
  if (Number.isNaN(Date.parse(raw))) {
    throw new Error(`${label} debe ser una fecha ISO valida.`);
  }
  return raw;
}

function optionalPersistedDate(value: unknown, label: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  return persistedDate(value, label);
}

function mapActivity(value: unknown, index: number): StudyActivity {
  const row = record(value, `Actividad ${index}`);
  const id = requiredString(row.id, `Actividad ${index}.id`);
  const kind = requiredString(row.kind, `Actividad ${id}.kind`);
  const knowledgeItemIds = stringArray(row.knowledgeItemIds, `Actividad ${id}.knowledgeItemIds`);
  const difficulty = row.difficulty;

  if (difficulty !== "easy" && difficulty !== "medium" && difficulty !== "hard") {
    throw new Error(`Actividad ${id}.difficulty no es valido.`);
  }

  if (kind === "flashcard") {
    if (row.tool !== "flashcards") throw new Error(`Actividad ${id} combina kind/tool incompatibles.`);
    return {
      id,
      kind: "flashcard",
      tool: "flashcards",
      knowledgeItemIds,
      difficulty,
      front: requiredString(row.front, `Actividad ${id}.front`),
      back: requiredString(row.back, `Actividad ${id}.back`),
      hint: optionalActivityText(row.hint, `Actividad ${id}.hint`),
      mnemonic: optionalActivityText(row.mnemonic, `Actividad ${id}.mnemonic`)
    };
  }

  if (kind === "quiz") {
    if (row.tool !== "quiz") throw new Error(`Actividad ${id} combina kind/tool incompatibles.`);
    const options = stringArray(row.options, `Actividad ${id}.options`);
    const correctIndex = integerValue(row.correctIndex, `Actividad ${id}.correctIndex`);
    if (correctIndex >= options.length) throw new Error(`Actividad ${id}.correctIndex esta fuera de options.`);
    return {
      id,
      kind: "quiz",
      tool: "quiz",
      knowledgeItemIds,
      difficulty,
      question: requiredString(row.question, `Actividad ${id}.question`),
      options,
      correctIndex,
      explanation: requiredString(row.explanation, `Actividad ${id}.explanation`),
      topic: requiredString(row.topic, `Actividad ${id}.topic`)
    };
  }

  if (kind === "match") {
    if (row.tool !== "arcade") throw new Error(`Actividad ${id} combina kind/tool incompatibles.`);
    return {
      id,
      kind: "match",
      tool: "arcade",
      knowledgeItemIds,
      difficulty,
      term: requiredString(row.term, `Actividad ${id}.term`),
      definition: requiredString(row.definition, `Actividad ${id}.definition`)
    };
  }

  if (kind === "speed") {
    if (row.tool !== "arcade") throw new Error(`Actividad ${id} combina kind/tool incompatibles.`);
    return {
      id,
      kind: "speed",
      tool: "arcade",
      knowledgeItemIds,
      difficulty,
      statement: requiredString(row.statement, `Actividad ${id}.statement`),
      isTrue: booleanValue(row.isTrue, `Actividad ${id}.isTrue`),
      explanation: requiredString(row.explanation, `Actividad ${id}.explanation`)
    };
  }

  if (kind === "cloze") {
    if (row.tool !== "arcade") throw new Error(`Actividad ${id} combina kind/tool incompatibles.`);
    return {
      id,
      kind: "cloze",
      tool: "arcade",
      knowledgeItemIds,
      difficulty,
      sentenceWithBlank: requiredString(row.sentenceWithBlank, `Actividad ${id}.sentenceWithBlank`),
      targetWord: requiredString(row.targetWord, `Actividad ${id}.targetWord`),
      distractors: stringArray(row.distractors, `Actividad ${id}.distractors`),
      fullSentence: requiredString(row.fullSentence, `Actividad ${id}.fullSentence`)
    };
  }

  throw new Error(`Actividad ${id}.kind no coincide con StudyActivity.`);
}

function mapGuideEntry(value: unknown, index: number): StudyGuideEntry {
  const row = record(value, `GuideEntry ${index}`);
  const supportTargetKnowledgeItemIds = row.supportTargetKnowledgeItemIds === undefined
    ? undefined
    : stringArray(row.supportTargetKnowledgeItemIds, `GuideEntry ${index}.supportTargetKnowledgeItemIds`, true);
  const learningRole = row.learningRole === undefined
    ? undefined
    : row.learningRole === "essential" || row.learningRole === "component" || row.learningRole === "support"
    ? row.learningRole
    : (() => { throw new Error(`GuideEntry ${index}.learningRole no es válido.`); })();
  const masteryTargetKnowledgeItemIds = row.masteryTargetKnowledgeItemIds === undefined
    ? undefined
    : stringArray(row.masteryTargetKnowledgeItemIds, `GuideEntry ${index}.masteryTargetKnowledgeItemIds`, true);
  const learningGroupOrder = row.learningGroupOrder === undefined
    ? undefined
    : integerValue(row.learningGroupOrder, `GuideEntry ${index}.learningGroupOrder`);
  return {
    knowledgeItemId: requiredString(row.knowledgeItemId, `GuideEntry ${index}.knowledgeItemId`),
    title: requiredString(row.title, `GuideEntry ${index}.title`),
    explanation: requiredString(row.explanation, `GuideEntry ${index}.explanation`),
    type: knowledgeType(row.type, `GuideEntry ${index}.type`),
    importance: importance(row.importance, `GuideEntry ${index}.importance`),
    scope: scope(row.scope, `GuideEntry ${index}.scope`),
    sourceRefs: stringArray(row.sourceRefs, `GuideEntry ${index}.sourceRefs`),
    isSupport: row.isSupport === true,
    supportTargetKnowledgeItemIds,
    learningRole,
    masteryTargetKnowledgeItemIds,
    learningGroupId: optionalString(row.learningGroupId, `GuideEntry ${index}.learningGroupId`),
    learningGroupTitle: optionalString(row.learningGroupTitle, `GuideEntry ${index}.learningGroupTitle`),
    learningGroupSummary: optionalString(row.learningGroupSummary, `GuideEntry ${index}.learningGroupSummary`),
    learningGroupOrder
  };
}

function mapCoverage(value: unknown, packageId: string): StudyPackageCoverage {
  const row = record(value, `Cobertura del paquete ${packageId}`);
  const totalKnowledgeItemIds = stringArray(row.totalKnowledgeItemIds, "Cobertura.totalKnowledgeItemIds");
  const guideCoveredKnowledgeItemIds = stringArray(row.guideCoveredKnowledgeItemIds, "Cobertura.guideCoveredKnowledgeItemIds");
  const practiceCoveredKnowledgeItemIds = stringArray(row.practiceCoveredKnowledgeItemIds, "Cobertura.practiceCoveredKnowledgeItemIds");
  const practiceUncoveredKnowledgeItemIds = stringArray(row.practiceUncoveredKnowledgeItemIds, "Cobertura.practiceUncoveredKnowledgeItemIds");
  const importantUncoveredKnowledgeItemIds = stringArray(row.importantUncoveredKnowledgeItemIds, "Cobertura.importantUncoveredKnowledgeItemIds");

  const byKnowledgeItemRow = record(row.byKnowledgeItem, "Cobertura.byKnowledgeItem");
  const byKnowledgeItem: StudyPackageCoverage["byKnowledgeItem"] = {};
  for (const [knowledgeItemId, rawItem] of Object.entries(byKnowledgeItemRow)) {
    const item = record(rawItem, `Cobertura.byKnowledgeItem.${knowledgeItemId}`);
    byKnowledgeItem[knowledgeItemId] = {
      importance: importance(item.importance, `Cobertura.byKnowledgeItem.${knowledgeItemId}.importance`),
      recommendedTools: stringArray(item.recommendedTools, `Cobertura.byKnowledgeItem.${knowledgeItemId}.recommendedTools`),
      activityIds: stringArray(item.activityIds, `Cobertura.byKnowledgeItem.${knowledgeItemId}.activityIds`),
      tools: stringArray(item.tools, `Cobertura.byKnowledgeItem.${knowledgeItemId}.tools`),
      practiceCount: integerValue(item.practiceCount, `Cobertura.byKnowledgeItem.${knowledgeItemId}.practiceCount`),
      guideOnly: booleanValue(item.guideOnly, `Cobertura.byKnowledgeItem.${knowledgeItemId}.guideOnly`)
    };
  }

  const toolRow = record(row.byTool, "Cobertura.byTool");
  const byTool = {
    flashcards: stringArray(toolRow.flashcards, "Cobertura.byTool.flashcards"),
    quiz: stringArray(toolRow.quiz, "Cobertura.byTool.quiz"),
    arcadeMatch: stringArray(toolRow.arcadeMatch, "Cobertura.byTool.arcadeMatch"),
    arcadeSpeed: stringArray(toolRow.arcadeSpeed, "Cobertura.byTool.arcadeSpeed"),
    arcadeCloze: stringArray(toolRow.arcadeCloze, "Cobertura.byTool.arcadeCloze")
  };

  return {
    totalKnowledgeItemIds,
    guideCoveredKnowledgeItemIds,
    practiceCoveredKnowledgeItemIds,
    practiceUncoveredKnowledgeItemIds,
    importantUncoveredKnowledgeItemIds,
    byKnowledgeItem,
    byTool
  };
}

// --- Mapeos de Cursos ---
export function mapCourseRow(value: unknown): Course {
  const row = record(value, "Curso");
  return {
    id: requiredString(row.id, "Curso.id"),
    title: requiredString(row.title, "Curso.title"),
    description: typeof row.description === "string" ? row.description : "",
    createdAt: persistedDate(row.created_at, "Curso.created_at")
  };
}

// --- Mapeos de Unidades ---
export function mapUnitRow(value: unknown): CourseUnit {
  const row = record(value, "Unidad");
  return {
    id: requiredString(row.id, "Unidad.id"),
    courseId: requiredString(row.course_id, "Unidad.course_id"),
    title: requiredString(row.title, "Unidad.title"),
    order: integerValue(row.order, "Unidad.order")
  };
}

// --- Mapeos de Lecciones ---
export function mapLessonRow(value: unknown, knowledgeItems: KnowledgeItem[] = []): Lesson {
  const row = record(value, "Leccion");
  if (!Array.isArray(knowledgeItems)) throw new Error("Leccion.knowledgeItems debe ser un array.");
  return {
    id: requiredString(row.id, "Leccion.id"),
    unitId: requiredString(row.unit_id, "Leccion.unit_id"),
    title: requiredString(row.title, "Leccion.title"),
    order: integerValue(row.order, "Leccion.order"),
    summary: typeof row.summary === "string" ? row.summary : "",
    knowledgeItems
  };
}

// --- Mapeos de Materiales ---
export function mapMaterialRow(value: unknown): SourceMaterial {
  const row = record(value, "Material");
  return {
    id: requiredString(row.id, "Material.id"),
    lessonId: requiredString(row.lesson_id, "Material.lesson_id"),
    title: requiredString(row.title, "Material.title"),
    fileName: requiredString(row.file_name, "Material.file_name"),
    fileType: requiredString(row.file_type, "Material.file_type"),
    textContent: typeof row.text_content === "string" ? row.text_content : "",
    uploadedAt: persistedDate(row.uploaded_at, "Material.uploaded_at"),
    status: materialStatus(row.status, "Material.status"),
    contentHash: optionalString(row.content_hash, "Material.content_hash")
  };
}

// --- Mapeos de Fragmentos ---
export function mapFragmentRow(value: unknown): SourceFragment {
  const row = record(value, "Fragmento");
  return {
    id: requiredString(row.id, "Fragmento.id"),
    materialId: requiredString(row.material_id, "Fragmento.material_id"),
    lessonId: requiredString(row.lesson_id, "Fragmento.lesson_id"),
    text: requiredString(row.text, "Fragmento.text"),
    order: integerValue(row.order, "Fragmento.order")
  };
}

// --- Mapeos de Conceptos Locales ---
export function mapLessonKnowledgeItemRow(value: unknown): KnowledgeItem {
  const row = record(value, "LessonKnowledgeItem");
  return {
    id: requiredString(row.id, "LessonKnowledgeItem.id"),
    type: knowledgeType(row.type, "LessonKnowledgeItem.type"),
    title: requiredString(row.title, "LessonKnowledgeItem.title"),
    explanation: requiredString(row.explanation, "LessonKnowledgeItem.explanation"),
    importance: importance(row.importance, "LessonKnowledgeItem.importance"),
    sourceQuote: optionalString(row.source_quote, "LessonKnowledgeItem.source_quote"),
    sourceRefs: stringArray(row.source_refs, "LessonKnowledgeItem.source_refs", true),
    scope: row.scope === undefined || row.scope === null ? undefined : scope(row.scope, "LessonKnowledgeItem.scope")
  };
}

// --- Mapeos de Conceptos de Curso ---
export function mapCourseKnowledgeItemRow(value: unknown, evidence: CourseKnowledgeEvidence[] = []): CourseKnowledgeItem {
  const row = record(value, "CourseKnowledgeItem");
  if (!Array.isArray(evidence)) throw new Error("CourseKnowledgeItem.evidence debe ser un array.");
  return {
    id: requiredString(row.id, "CourseKnowledgeItem.id"),
    courseId: requiredString(row.course_id, "CourseKnowledgeItem.course_id"),
    type: knowledgeType(row.type, "CourseKnowledgeItem.type"),
    title: requiredString(row.title, "CourseKnowledgeItem.title"),
    explanation: requiredString(row.explanation, "CourseKnowledgeItem.explanation"),
    importance: importance(row.importance, "CourseKnowledgeItem.importance"),
    scope: scope(row.scope, "CourseKnowledgeItem.scope"),
    evidence
  };
}

// --- Mapeos de Evidencias ---
export function mapEvidenceRow(value: unknown): CourseKnowledgeEvidence {
  const row = record(value, "Evidence");
  return {
    lessonId: requiredString(row.lesson_id, "Evidence.lesson_id"),
    lessonKnowledgeItemId: requiredString(row.lesson_knowledge_item_id, "Evidence.lesson_knowledge_item_id"),
    sourceRefs: stringArray(row.source_refs, "Evidence.source_refs")
  };
}

// --- Mapeos de Relaciones ---
export function mapRelationRow(value: unknown): KnowledgeRelation {
  const row = record(value, "KnowledgeRelation");
  const originLessonId = optionalString(row.origin_lesson_id, "KnowledgeRelation.origin_lesson_id");
  const originKnowledgeItemId = optionalString(row.origin_knowledge_item_id, "KnowledgeRelation.origin_knowledge_item_id");
  if ((originLessonId === undefined) !== (originKnowledgeItemId === undefined)) {
    throw new Error("KnowledgeRelation requiere ambos campos de origen o ninguno.");
  }
  return {
    id: requiredString(row.id, "KnowledgeRelation.id"),
    courseId: requiredString(row.course_id, "KnowledgeRelation.course_id"),
    sourceItemId: requiredString(row.source_item_id, "KnowledgeRelation.source_item_id"),
    targetItemId: requiredString(row.target_item_id, "KnowledgeRelation.target_item_id"),
    relationType: relationType(row.relation_type, "KnowledgeRelation.relation_type"),
    description: requiredString(row.description, "KnowledgeRelation.description"),
    originLessonId,
    originKnowledgeItemId
  };
}

// --- Mapeos de Paquetes ---
export function mapPackageRow(value: unknown): StudyPackage {
  const row = record(value, "StudyPackage");
  const rawActivities = row.activities;
  if (!Array.isArray(rawActivities)) throw new Error(`StudyPackage ${String(row.id ?? "unknown")} requiere activities.`);
  const guideEntriesRaw = row.guide_entries;
  if (!Array.isArray(guideEntriesRaw)) throw new Error(`StudyPackage ${String(row.id ?? "unknown")} requiere guide_entries.`);

  return {
    id: requiredString(row.id, "StudyPackage.id"),
    courseId: requiredString(row.course_id, "StudyPackage.course_id"),
    lessonId: requiredString(row.lesson_id, "StudyPackage.lesson_id"),
    generatorVersion: requiredString(row.generator_version, "StudyPackage.generator_version"),
    provider: requiredString(row.provider, "StudyPackage.provider"),
    model: requiredString(row.model, "StudyPackage.model"),
    sourceKnowledgeFingerprint: requiredString(row.source_knowledge_fingerprint, "StudyPackage.source_knowledge_fingerprint"),
    status: row.status === "ready" || row.status === "stale" || row.status === "error"
      ? row.status
      : (() => { throw new Error("StudyPackage.status no soportado."); })(),
    guideEntries: guideEntriesRaw.map(mapGuideEntry),
    activities: rawActivities.map(mapActivity),
    coverage: mapCoverage(row.coverage, String(row.id ?? "unknown")),
    generatedAt: persistedDate(row.generated_at, "StudyPackage.generated_at"),
    updatedAt: persistedDate(row.updated_at, "StudyPackage.updated_at"),
    errorMessage: optionalString(row.error_message, "StudyPackage.error_message")
  };
}

// --- Mapeos de Delivery States ---
export function mapDeliveryStateRow(value: unknown): StudyPackageDeliveryState {
  const row = record(value, "StudyPackageDeliveryState");
  return {
    packageId: requiredString(row.package_id, "Delivery.package_id"),
    lessonId: requiredString(row.lesson_id, "Delivery.lesson_id"),
    sequence: integerValue(row.sequence, "Delivery.sequence"),
    deliveredActivityIds: stringArray(row.delivered_activity_ids, "Delivery.delivered_activity_ids", true),
    activityExposureCount: numericMap(row.activity_exposure_count ?? {}, "Delivery.activityExposureCount"),
    knowledgeExposureCount: numericMap(row.knowledge_exposure_count ?? {}, "Delivery.knowledgeExposureCount"),
    lastSessionAt: optionalPersistedDate(row.last_session_at, "Delivery.last_session_at"),
    updatedAt: persistedDate(row.updated_at, "Delivery.updated_at")
  };
}

// --- Mapeos de Sesiones ---
export function mapStudySessionRow(value: unknown): StudySession {
  const row = record(value, "StudySession");
  return {
    id: requiredString(row.id, "StudySession.id"),
    packageId: requiredString(row.package_id, "StudySession.package_id"),
    sequence: integerValue(row.sequence, "StudySession.sequence"),
    activityIds: stringArray(row.activity_ids, "StudySession.activity_ids", true),
    selectedKnowledgeItemIds: stringArray(row.selected_knowledge_item_ids, "StudySession.selected_knowledge_item_ids", true),
    uncoveredKnowledgeItemIds: stringArray(row.uncovered_knowledge_item_ids, "StudySession.uncovered_knowledge_item_ids", true),
    createdAt: persistedDate(row.created_at, "StudySession.created_at")
  };
}

export function getPersistedUpdatedAt(value: unknown, label: string): string {
  return persistedDate(value, label);
}

export function mapCourseKnowledgeUpdatedAt(values: unknown[], label: string): string {
  if (values.length === 0) throw new Error(`${label} no contiene items.`);
  const timestamps = values.map(value => Date.parse(getPersistedUpdatedAt(value, `${label}.updated_at`)));
  return new Date(Math.max(...timestamps)).toISOString();
}

// --- Mapeos del Dominio de Repaso (Fase 9) ---

function mapReviewActivity(value: unknown): ReviewActivity {
  const row = record(value, "ReviewActivity");
  const kind = requiredString(row.kind, "ReviewActivity.kind");
  const evalLevel = requiredString(row.evalLevel ?? row.eval_level, "ReviewActivity.evalLevel");
  if (!["recall", "connection", "application"].includes(evalLevel)) {
    throw new Error(`ReviewActivity.evalLevel inválido: ${evalLevel}`);
  }

  const base = {
    id: requiredString(row.id, "ReviewActivity.id"),
    packageId: requiredString(row.packageId ?? row.package_id, "ReviewActivity.packageId"),
    scope: (row.scope === "unit" || row.scope === "course" ? row.scope : "unit") as "unit" | "course",
    unitId: optionalString(row.unitId ?? row.unit_id, "ReviewActivity.unitId"),
    evalLevel: evalLevel as "recall" | "connection" | "application",
    courseKnowledgeItemIds: stringArray(row.courseKnowledgeItemIds ?? row.course_knowledge_item_ids, "ReviewActivity.courseKnowledgeItemIds", true),
    lessonIds: stringArray(row.lessonIds ?? row.lesson_ids, "ReviewActivity.lessonIds", true),
    relationIds: stringArray(row.relationIds ?? row.relation_ids, "ReviewActivity.relationIds", true),
    difficulty: (row.difficulty === "easy" || row.difficulty === "medium" || row.difficulty === "hard" ? row.difficulty : "medium") as "easy" | "medium" | "hard"
  };

  switch (kind) {
    case "flashcard":
      return {
        ...base,
        kind: "flashcard",
        tool: "flashcards",
        front: requiredString(row.front, "ReviewActivity.front"),
        back: requiredString(row.back, "ReviewActivity.back"),
        hint: optionalActivityText(row.hint, "ReviewActivity.hint"),
        mnemonic: optionalActivityText(row.mnemonic, "ReviewActivity.mnemonic")
      };
    case "quiz":
      return {
        ...base,
        kind: "quiz",
        tool: "quiz",
        question: requiredString(row.question, "ReviewActivity.question"),
        options: stringArray(row.options, "ReviewActivity.options"),
        correctIndex: integerValue(row.correctIndex ?? row.correct_index, "ReviewActivity.correctIndex"),
        explanation: requiredString(row.explanation, "ReviewActivity.explanation"),
        topic: requiredString(row.topic, "ReviewActivity.topic"),
        scenario: optionalString(row.scenario, "ReviewActivity.scenario")
      };
    case "match":
      return {
        ...base,
        kind: "match",
        tool: "arcade",
        term: requiredString(row.term, "ReviewActivity.term"),
        definition: requiredString(row.definition, "ReviewActivity.definition")
      };
    case "speed":
      return {
        ...base,
        kind: "speed",
        tool: "arcade",
        statement: requiredString(row.statement, "ReviewActivity.statement"),
        isTrue: typeof row.isTrue === "boolean" ? row.isTrue : Boolean(row.is_true),
        explanation: requiredString(row.explanation, "ReviewActivity.explanation")
      };
    case "cloze":
      return {
        ...base,
        kind: "cloze",
        tool: "arcade",
        sentenceWithBlank: requiredString(row.sentenceWithBlank ?? row.sentence_with_blank, "ReviewActivity.sentenceWithBlank"),
        targetWord: requiredString(row.targetWord ?? row.target_word, "ReviewActivity.targetWord"),
        distractors: stringArray(row.distractors, "ReviewActivity.distractors"),
        fullSentence: requiredString(row.fullSentence ?? row.full_sentence, "ReviewActivity.fullSentence")
      };
    default:
      throw new Error(`Tipo de actividad de repaso desconocido: ${kind}`);
  }
}

export function mapReviewPackageRow(value: unknown): ReviewPackage {
  const row = record(value, "ReviewPackage");
  const rawActivities = row.activities;
  if (!Array.isArray(rawActivities)) throw new Error(`ReviewPackage ${String(row.id ?? "unknown")} requiere activities.`);

  const coverageRaw = row.coverage ? record(row.coverage, "ReviewPackage.coverage") : {};
  const byEvalRaw = (coverageRaw.byEvalLevel ?? coverageRaw.by_eval_level) ? record(coverageRaw.byEvalLevel ?? coverageRaw.by_eval_level, "coverage.byEvalLevel") : {};

  return {
    id: requiredString(row.id, "ReviewPackage.id"),
    courseId: requiredString(row.course_id ?? row.courseId, "ReviewPackage.course_id"),
    scope: (row.scope === "unit" || row.scope === "course" ? row.scope : "unit") as "unit" | "course",
    unitId: optionalString(row.unit_id ?? row.unitId, "ReviewPackage.unit_id"),
    generatorVersion: requiredString(row.generator_version ?? row.generatorVersion, "ReviewPackage.generator_version"),
    provider: requiredString(row.provider, "ReviewPackage.provider"),
    model: requiredString(row.model, "ReviewPackage.model"),
    sourceKnowledgeFingerprint: requiredString(row.source_knowledge_fingerprint ?? row.sourceKnowledgeFingerprint, "ReviewPackage.source_knowledge_fingerprint"),
    status: row.status === "ready" || row.status === "stale" || row.status === "error" ? row.status : "error",
    includedLessonIds: stringArray(row.included_lesson_ids ?? row.includedLessonIds, "ReviewPackage.included_lesson_ids", true),
    activities: rawActivities.map(mapReviewActivity),
    coverage: {
      totalCourseKnowledgeItemIds: stringArray(coverageRaw.totalCourseKnowledgeItemIds ?? coverageRaw.total_course_knowledge_item_ids, "coverage.totalCourseKnowledgeItemIds", true),
      criticalCourseKnowledgeItemIds: stringArray(coverageRaw.criticalCourseKnowledgeItemIds ?? coverageRaw.critical_course_knowledge_item_ids, "coverage.criticalCourseKnowledgeItemIds", true),
      highCourseKnowledgeItemIds: stringArray(coverageRaw.highCourseKnowledgeItemIds ?? coverageRaw.high_course_knowledge_item_ids, "coverage.highCourseKnowledgeItemIds", true),
      coveredCourseKnowledgeItemIds: stringArray(coverageRaw.coveredCourseKnowledgeItemIds ?? coverageRaw.covered_course_knowledge_item_ids, "coverage.coveredCourseKnowledgeItemIds", true),
      uncoveredCourseKnowledgeItemIds: stringArray(coverageRaw.uncoveredCourseKnowledgeItemIds ?? coverageRaw.uncovered_course_knowledge_item_ids, "coverage.uncoveredCourseKnowledgeItemIds", true),
      byEvalLevel: {
        recall: stringArray(byEvalRaw.recall, "coverage.byEvalLevel.recall", true),
        connection: stringArray(byEvalRaw.connection, "coverage.byEvalLevel.connection", true),
        application: stringArray(byEvalRaw.application, "coverage.byEvalLevel.application", true)
      },
      byLesson: (coverageRaw.byLesson ?? coverageRaw.by_lesson ?? {}) as Record<string, string[]>
    },
    generatedAt: persistedDate(row.generated_at ?? row.generatedAt, "ReviewPackage.generated_at"),
    updatedAt: persistedDate(row.updated_at ?? row.updatedAt, "ReviewPackage.updated_at"),
    errorMessage: optionalString(row.error_message ?? row.errorMessage, "ReviewPackage.error_message")
  };
}

export function mapReviewDeliveryStateRow(value: unknown): ReviewPackageDeliveryState {
  const row = record(value, "ReviewPackageDeliveryState");
  return {
    packageId: requiredString(row.package_id ?? row.packageId, "ReviewDelivery.package_id"),
    courseId: requiredString(row.course_id ?? row.courseId, "ReviewDelivery.course_id"),
    scope: (row.scope === "unit" || row.scope === "course" ? row.scope : "unit") as "unit" | "course",
    unitId: optionalString(row.unit_id ?? row.unitId, "ReviewDelivery.unit_id"),
    sequence: integerValue(row.sequence, "ReviewDelivery.sequence"),
    deliveredActivityIds: stringArray(row.delivered_activity_ids ?? row.deliveredActivityIds, "ReviewDelivery.delivered_activity_ids", true),
    activityExposureCount: numericMap(row.activity_exposure_count ?? row.activityExposureCount ?? {}, "ReviewDelivery.activityExposureCount"),
    knowledgeExposureCount: numericMap(row.knowledge_exposure_count ?? row.knowledgeExposureCount ?? {}, "ReviewDelivery.knowledgeExposureCount"),
    lastSessionAt: optionalPersistedDate(row.last_session_at ?? row.lastSessionAt, "ReviewDelivery.last_session_at"),
    updatedAt: persistedDate(row.updated_at ?? row.updatedAt, "ReviewDelivery.updated_at")
  };
}

export function mapReviewSessionRow(value: unknown): ReviewSession {
  const row = record(value, "ReviewSession");
  return {
    id: requiredString(row.id, "ReviewSession.id"),
    courseId: requiredString(row.course_id ?? row.courseId, "ReviewSession.course_id"),
    scope: (row.scope === "unit" || row.scope === "course" ? row.scope : "unit") as "unit" | "course",
    unitId: optionalString(row.unit_id ?? row.unitId, "ReviewSession.unit_id"),
    packageId: requiredString(row.package_id ?? row.packageId, "ReviewSession.package_id"),
    sequence: integerValue(row.sequence, "ReviewSession.sequence"),
    activityIds: stringArray(row.activity_ids ?? row.activityIds, "ReviewSession.activity_ids", true),
    selectedCourseKnowledgeItemIds: stringArray(row.selected_course_knowledge_item_ids ?? row.selectedCourseKnowledgeItemIds, "ReviewSession.selected_course_knowledge_item_ids", true),
    uncoveredCourseKnowledgeItemIds: stringArray(row.uncovered_course_knowledge_item_ids ?? row.uncoveredCourseKnowledgeItemIds, "ReviewSession.uncovered_course_knowledge_item_ids", true),
    createdAt: persistedDate(row.created_at ?? row.createdAt, "ReviewSession.created_at")
  };
}

export function mapReviewActivityOutcomeRow(value: unknown): ReviewActivityOutcome {
  const row = record(value, "ReviewActivityOutcome");
  return {
    idempotencyKey: requiredString(row.idempotency_key ?? row.idempotencyKey, "ReviewOutcome.idempotency_key"),
    courseId: requiredString(row.course_id ?? row.courseId, "ReviewOutcome.course_id"),
    scope: (row.scope === "unit" || row.scope === "course" ? row.scope : "unit") as "unit" | "course",
    unitId: optionalString(row.unit_id ?? row.unitId, "ReviewOutcome.unit_id"),
    packageId: requiredString(row.package_id ?? row.packageId, "ReviewOutcome.package_id"),
    sessionId: requiredString(row.session_id ?? row.sessionId, "ReviewOutcome.session_id"),
    activityId: requiredString(row.activity_id ?? row.activityId, "ReviewOutcome.activity_id"),
    kind: requiredString(row.kind, "ReviewOutcome.kind") as any,
    evalLevel: requiredString(row.eval_level ?? row.evalLevel, "ReviewOutcome.eval_level") as any,
    courseKnowledgeItemIds: stringArray(row.course_knowledge_item_ids ?? row.courseKnowledgeItemIds, "ReviewOutcome.course_knowledge_item_ids", true),
    lessonIds: stringArray(row.lesson_ids ?? row.lessonIds, "ReviewOutcome.lesson_ids", true),
    relationIds: stringArray(row.relation_ids ?? row.relationIds, "ReviewOutcome.relation_ids", true),
    score: numberValue(row.score, "ReviewOutcome.score"),
    status: (row.status === "completed" || row.status === "abandoned" ? row.status : "completed") as any,
    occurredAt: persistedDate(row.occurred_at ?? row.occurredAt, "ReviewOutcome.occurred_at")
  };
}
