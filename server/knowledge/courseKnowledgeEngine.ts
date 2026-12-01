import crypto from "crypto";
import { Type } from "./aiJsonSchema";
import type { LessonAnalysisCheckpoint } from "./lessonAnalysisCheckpoint";
import { resolveCourseKnowledgeDecisions } from "./courseKnowledgeDecisionBatches";
import type {
  CourseKnowledge,
  CourseKnowledgeItem,
  CourseKnowledgeRelationType,
  KnowledgeItem,
  KnowledgeRelation
} from "../../src/types";

export interface CourseKnowledgeAIProvider {
  analyze(
    textContent: string,
    systemInstruction: string,
    schema: any,
    signal?: AbortSignal
  ): Promise<string>;
}

export interface CourseKnowledgeRelationDecision {
  targetItemId: string;
  relationType: CourseKnowledgeRelationType;
}

export interface CourseKnowledgeDecision {
  incomingItemId: string;
  action: "new" | "duplicate";
  duplicateOfItemId: string;
  relations: CourseKnowledgeRelationDecision[];
}

export interface CourseKnowledgeConsolidationResult {
  decisions: CourseKnowledgeDecision[];
}

export interface CourseKnowledgeEngineInput {
  courseId: string;
  lessonId: string;
  lessonKnowledgeItems: KnowledgeItem[];
  existingCourseKnowledge?: CourseKnowledge;
  existingRelations?: KnowledgeRelation[];
  validFragmentIds?: string[];
}

export interface CourseKnowledgeEngineOutput {
  courseKnowledge: CourseKnowledge;
  relations: KnowledgeRelation[];
}

const courseRelationTypes: CourseKnowledgeRelationType[] = [
  "continues",
  "extends",
  "complements",
  "compares",
  "contradicts",
  "illustrates"
];

const knowledgeTypes: KnowledgeItem["type"][] = [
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
];

const knowledgeImportances: KnowledgeItem["importance"][] = [
  "critical",
  "high",
  "medium",
  "low"
];

const knowledgeScopes: NonNullable<KnowledgeItem["scope"]>[] = [
  "general",
  "domain_specific",
  "case_specific"
];

export const courseKnowledgeConsolidationSchema = {
  type: Type.OBJECT,
  properties: {
    decisions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          incomingItemId: { type: Type.STRING },
          action: {
            type: Type.STRING,
            enum: ["new", "duplicate"]
          },
          duplicateOfItemId: {
            type: Type.STRING,
            description: "ID del CourseKnowledgeItem duplicado; cadena vacía cuando action es new."
          },
          relations: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                targetItemId: { type: Type.STRING },
                relationType: {
                  type: Type.STRING,
                  enum: courseRelationTypes
                }
              },
              required: ["targetItemId", "relationType"]
            }
          }
        },
        required: ["incomingItemId", "action", "duplicateOfItemId", "relations"]
      }
    }
  },
  required: ["decisions"]
};

export const courseKnowledgeConsolidationSystemInstruction = `Eres un consolidador de conocimiento acumulativo de cursos.

Recibirás CourseKnowledgeItems ya existentes y KnowledgeItems de una nueva lección. Devuelve exactamente una decisión por cada KnowledgeItem entrante.

Tu única responsabilidad es clasificar relaciones semánticas. No redactes, corrijas, resumas, sustituyas ni elimines conocimientos.

ACCIONES:
- new: el conocimiento entrante aporta una idea pedagógica independiente que todavía no existe.
- duplicate: el conocimiento entrante expresa exactamente la misma idea pedagógica que un CourseKnowledgeItem existente, aunque use palabras distintas.

REGLAS ABSOLUTAS:
- Solo los duplicados reales usan action duplicate.
- Dos conocimientos relacionados, cercanos o pertenecientes al mismo tema NO son duplicados.
- Una continuación, ampliación, complementación, comparación o contradicción siempre usa action new y conserva ambos conocimientos independientes.
- duplicate exige el mismo scope en ambos conocimientos.
- Un conocimiento case_specific nunca puede fusionarse con uno general o domain_specific.
- Dos conocimientos case_specific solo son duplicados si describen el mismo caso concreto y la misma afirmación.
- No conviertas ejemplos, marcas, campañas o casos particulares en teoría general.
- No inventes IDs. Usa únicamente incomingItemId y targetItemId recibidos.
- Si action es duplicate, duplicateOfItemId debe contener un ID existente y relations debe ser un arreglo vacío.
- Si action es new, duplicateOfItemId debe ser una cadena vacía.
- Una decisión new puede contener cero, una o varias relaciones reales con CourseKnowledgeItems existentes.
- No existe una cantidad mínima ni máxima de conocimientos o relaciones.

RELACIONES, interpretadas como "el conocimiento entrante ... al conocimiento existente":
- continues: continúa o desarrolla la misma línea pedagógica sin ser idéntico.
- extends: amplía el conocimiento existente con información, alcance o detalle educativo nuevo.
- complements: aporta una perspectiva o pieza distinta que completa al conocimiento existente.
- compares: establece una comparación relevante con el conocimiento existente.
- contradicts: presenta una afirmación incompatible o en tensión explícita con el conocimiento existente.

Responde exclusivamente con el objeto definido por el schema.`;

function normalizeTitle(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, " ");
}

function shortHash(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex").substring(0, 12);
}

function cloneCourseKnowledgeItem(item: CourseKnowledgeItem): CourseKnowledgeItem {
  return {
    ...item,
    evidence: item.evidence.map(entry => ({
      ...entry,
      sourceRefs: [...entry.sourceRefs]
    }))
  };
}

function cloneRelation(relation: KnowledgeRelation): KnowledgeRelation {
  return { ...relation };
}

export function removeLessonContributions(
  courseId: string,
  lessonId: string,
  existingCourseKnowledge?: CourseKnowledge,
  existingRelations: KnowledgeRelation[] = []
): CourseKnowledgeEngineOutput {
  const sourceKnowledge: CourseKnowledge = existingCourseKnowledge
    ? {
        ...existingCourseKnowledge,
        items: existingCourseKnowledge.items.map(cloneCourseKnowledgeItem)
      }
    : {
        courseId,
        items: [],
        updatedAt: new Date(0).toISOString()
      };

  const removedItemIds = new Set<string>();
  const items = sourceKnowledge.items.flatMap(item => {
    const evidence = item.evidence.filter(entry => entry.lessonId !== lessonId);
    if (evidence.length === 0) {
      removedItemIds.add(item.id);
      return [];
    }
    return [{ ...item, evidence }];
  });

  const remainingItemIds = new Set(items.map(item => item.id));
  const relations = existingRelations
    .filter(relation => relation.courseId === courseId)
    .filter(relation => relation.originLessonId !== lessonId)
    .filter(relation => !removedItemIds.has(relation.sourceItemId))
    .filter(relation => !removedItemIds.has(relation.targetItemId))
    .filter(relation => remainingItemIds.has(relation.sourceItemId))
    .filter(relation => remainingItemIds.has(relation.targetItemId))
    .map(cloneRelation);

  return {
    courseKnowledge: {
      ...sourceKnowledge,
      courseId,
      items
    },
    relations
  };
}

export function validateCourseKnowledgeEngineInput(input: CourseKnowledgeEngineInput): string[] {
  const errors: string[] = [];
  const validFragmentIds = input.validFragmentIds
    ? new Set(input.validFragmentIds)
    : null;

  if (!input.courseId || input.courseId.trim() === "") {
    errors.push("courseId es obligatorio.");
  }
  if (!input.lessonId || input.lessonId.trim() === "") {
    errors.push("lessonId es obligatorio.");
  }
  if (!Array.isArray(input.lessonKnowledgeItems) || input.lessonKnowledgeItems.length === 0) {
    errors.push("lessonKnowledgeItems debe ser un arreglo no vacío.");
    return errors;
  }
  if (input.existingCourseKnowledge && input.existingCourseKnowledge.courseId !== input.courseId) {
    errors.push("existingCourseKnowledge pertenece a otro curso.");
  }

  const incomingIds = new Set<string>();
  input.lessonKnowledgeItems.forEach((item, index) => {
    const path = `lessonKnowledgeItems[${index}]`;
    if (!item || typeof item !== "object") {
      errors.push(`${path} no es un objeto válido.`);
      return;
    }
    if (!item.id || typeof item.id !== "string") {
      errors.push(`${path}.id es obligatorio.`);
    } else if (incomingIds.has(item.id)) {
      errors.push(`${path}.id está duplicado: '${item.id}'.`);
    } else {
      incomingIds.add(item.id);
    }
    if (!knowledgeTypes.includes(item.type)) {
      errors.push(`${path}.type es inválido.`);
    }
    if (typeof item.title !== "string" || item.title.trim() === "") {
      errors.push(`${path}.title es obligatorio.`);
    }
    if (typeof item.explanation !== "string" || item.explanation.trim() === "") {
      errors.push(`${path}.explanation es obligatorio.`);
    }
    if (!knowledgeImportances.includes(item.importance)) {
      errors.push(`${path}.importance es inválido.`);
    }
    if (!item.scope || !knowledgeScopes.includes(item.scope)) {
      errors.push(`${path}.scope es obligatorio y debe ser válido.`);
    }
    if (!Array.isArray(item.sourceRefs) || item.sourceRefs.length === 0) {
      errors.push(`${path}.sourceRefs debe ser un arreglo no vacío.`);
    } else {
      const refsSeen = new Set<string>();
      item.sourceRefs.forEach(ref => {
        if (typeof ref !== "string" || ref.trim() === "") {
          errors.push(`${path}.sourceRefs contiene una referencia vacía.`);
          return;
        }
        if (refsSeen.has(ref)) {
          errors.push(`${path}.sourceRefs contiene una referencia duplicada: '${ref}'.`);
        }
        refsSeen.add(ref);
        if (validFragmentIds && !validFragmentIds.has(ref)) {
          errors.push(`${path}.sourceRefs contiene una referencia inexistente: '${ref}'.`);
        }
      });
    }

  });

  // Validar las referencias de apoyo después de registrar todos los IDs,
  // porque el concepto ilustrado puede aparecer antes o después del ejemplo.
  input.lessonKnowledgeItems.forEach((item, index) => {
    const path = `lessonKnowledgeItems[${index}]`;
    if (item.exampleOfKnowledgeItemIds === undefined) return;
    if (!Array.isArray(item.exampleOfKnowledgeItemIds)) {
      errors.push(`${path}.exampleOfKnowledgeItemIds debe ser un arreglo.`);
      return;
    }
    if (!["example", "case_study"].includes(item.type)) {
      errors.push(`${path}.exampleOfKnowledgeItemIds solo se permite para ejemplos y casos de estudio.`);
      return;
    }
    const targetIds = new Set<string>();
    item.exampleOfKnowledgeItemIds.forEach(targetId => {
      if (typeof targetId !== "string" || targetId.trim() === "") {
        errors.push(`${path}.exampleOfKnowledgeItemIds contiene un ID vacío.`);
      } else if (targetIds.has(targetId)) {
        errors.push(`${path}.exampleOfKnowledgeItemIds contiene un ID duplicado: '${targetId}'.`);
      } else if (!incomingIds.has(targetId)) {
        errors.push(`${path}.exampleOfKnowledgeItemIds apunta a un KnowledgeItem inexistente: '${targetId}'.`);
      } else {
        targetIds.add(targetId);
      }
    });
  });

  const existingItemIds = new Set<string>();
  input.existingCourseKnowledge?.items.forEach((item, index) => {
    const path = `existingCourseKnowledge.items[${index}]`;
    if (item.courseId !== input.courseId) {
      errors.push(`${path} pertenece a otro curso.`);
    }
    if (!item.id || existingItemIds.has(item.id)) {
      errors.push(`${path}.id es vacío o está duplicado.`);
    } else {
      existingItemIds.add(item.id);
    }
    if (!knowledgeTypes.includes(item.type)) {
      errors.push(`${path}.type es inválido.`);
    }
    if (!knowledgeImportances.includes(item.importance)) {
      errors.push(`${path}.importance es inválido.`);
    }
    if (!knowledgeScopes.includes(item.scope)) {
      errors.push(`${path}.scope es inválido.`);
    }
    if (!Array.isArray(item.evidence) || item.evidence.length === 0) {
      errors.push(`${path}.evidence debe ser un arreglo no vacío.`);
    } else {
      const evidenceKeys = new Set<string>();
      item.evidence.forEach((entry, evidenceIndex) => {
        const evidencePath = `${path}.evidence[${evidenceIndex}]`;
        const evidenceKey = `${entry.lessonId}|${entry.lessonKnowledgeItemId}`;
        if (!entry.lessonId || !entry.lessonKnowledgeItemId) {
          errors.push(`${evidencePath} debe identificar la lección y el KnowledgeItem original.`);
        }
        if (evidenceKeys.has(evidenceKey)) {
          errors.push(`${evidencePath} está duplicada.`);
        }
        evidenceKeys.add(evidenceKey);
        if (!Array.isArray(entry.sourceRefs) || entry.sourceRefs.length === 0) {
          errors.push(`${evidencePath}.sourceRefs debe ser un arreglo no vacío.`);
        }
      });
    }
  });

  const relationIds = new Set<string>();
  (input.existingRelations || []).forEach((relation, index) => {
    const path = `existingRelations[${index}]`;
    if (relation.courseId !== input.courseId) {
      errors.push(`${path} pertenece a otro curso.`);
    }
    if (!relation.id || relationIds.has(relation.id)) {
      errors.push(`${path}.id es vacío o está duplicado.`);
    } else {
      relationIds.add(relation.id);
    }
    if (!existingItemIds.has(relation.sourceItemId) || !existingItemIds.has(relation.targetItemId)) {
      errors.push(`${path} apunta a un CourseKnowledgeItem inexistente.`);
    }
    if (!courseRelationTypes.includes(relation.relationType as CourseKnowledgeRelationType)) {
      errors.push(`${path}.relationType es inválido.`);
    }
  });

  return errors;
}

export function validateCourseKnowledgeConsolidation(
  result: any,
  lessonKnowledgeItems: KnowledgeItem[],
  existingCourseKnowledge: CourseKnowledge
): string[] {
  const errors: string[] = [];
  if (!result || typeof result !== "object") {
    return ["El resultado de consolidación no es un objeto válido."];
  }
  if (!Array.isArray(result.decisions)) {
    return ["decisions debe ser un arreglo."];
  }

  const incomingById = new Map(lessonKnowledgeItems.map(item => [item.id, item]));
  const existingById = new Map(existingCourseKnowledge.items.map(item => [item.id, item]));
  const decidedIds = new Set<string>();

  result.decisions.forEach((decision: any, index: number) => {
    const path = `decisions[${index}]`;
    if (!decision || typeof decision !== "object") {
      errors.push(`${path} no es un objeto válido.`);
      return;
    }

    const incomingItem = incomingById.get(decision.incomingItemId);
    if (!incomingItem) {
      errors.push(`${path}.incomingItemId no existe en la lección.`);
    } else if (decidedIds.has(decision.incomingItemId)) {
      errors.push(`${path}.incomingItemId está duplicado.`);
    } else {
      decidedIds.add(decision.incomingItemId);
    }

    if (decision.action !== "new" && decision.action !== "duplicate") {
      errors.push(`${path}.action es inválida.`);
      return;
    }
    if (!Array.isArray(decision.relations)) {
      errors.push(`${path}.relations debe ser un arreglo.`);
      return;
    }

    if (decision.action === "duplicate") {
      const duplicateTarget = existingById.get(decision.duplicateOfItemId);
      if (!duplicateTarget) {
        errors.push(`${path}.duplicateOfItemId no existe en CourseKnowledge.`);
      } else if (incomingItem?.scope !== duplicateTarget.scope) {
        errors.push(`${path} intenta fusionar scopes incompatibles.`);
      }
      if (decision.relations.length > 0) {
        errors.push(`${path} no puede incluir relaciones cuando action es duplicate.`);
      }
    } else if (decision.duplicateOfItemId !== "") {
      errors.push(`${path}.duplicateOfItemId debe estar vacío cuando action es new.`);
    }

    const relationKeys = new Set<string>();
    decision.relations.forEach((relation: any, relationIndex: number) => {
      const relationPath = `${path}.relations[${relationIndex}]`;
      if (!relation || typeof relation !== "object") {
        errors.push(`${relationPath} no es un objeto válido.`);
        return;
      }
      if (!existingById.has(relation.targetItemId)) {
        errors.push(`${relationPath}.targetItemId no existe en CourseKnowledge.`);
      }
      if (!courseRelationTypes.includes(relation.relationType)) {
        errors.push(`${relationPath}.relationType es inválido.`);
      }
      const relationKey = `${relation.targetItemId}|${relation.relationType}`;
      if (relationKeys.has(relationKey)) {
        errors.push(`${relationPath} está duplicada.`);
      }
      relationKeys.add(relationKey);
    });
  });

  lessonKnowledgeItems.forEach(item => {
    if (!decidedIds.has(item.id)) {
      errors.push(`Falta una decisión para el KnowledgeItem '${item.id}'.`);
    }
  });
  if (result.decisions.length !== lessonKnowledgeItems.length) {
    errors.push("La cantidad de decisiones debe coincidir con los KnowledgeItems entrantes.");
  }

  return errors;
}

function generateUniqueItemId(
  courseId: string,
  lessonId: string,
  item: KnowledgeItem,
  existingIds: Set<string>
): string {
  const hashInput = `${courseId}|${lessonId}|${item.id}|${item.scope}|${normalizeTitle(item.title)}`;
  const baseId = `course-item-${shortHash(hashInput)}`;
  let id = baseId;
  let suffix = 2;
  while (existingIds.has(id)) {
    id = `${baseId}-${suffix}`;
    suffix++;
  }
  return id;
}

function relationDescription(
  sourceTitle: string,
  targetTitle: string,
  relationType: CourseKnowledgeRelationType
): string {
  const verbs: Record<CourseKnowledgeRelationType, string> = {
    continues: "continúa",
    extends: "amplía",
    complements: "complementa",
    compares: "compara con",
    contradicts: "contradice",
    illustrates: "ilustra"
  };
  return `${sourceTitle} ${verbs[relationType]} ${targetTitle}.`;
}

function generateUniqueRelationId(
  courseId: string,
  lessonId: string,
  incomingItemId: string,
  sourceItemId: string,
  targetItemId: string,
  relationType: CourseKnowledgeRelationType,
  existingIds: Set<string>
): string {
  const hashInput = `${courseId}|${lessonId}|${incomingItemId}|${sourceItemId}|${targetItemId}|${relationType}`;
  const baseId = `course-relation-${shortHash(hashInput)}`;
  let id = baseId;
  let suffix = 2;
  while (existingIds.has(id)) {
    id = `${baseId}-${suffix}`;
    suffix++;
  }
  return id;
}

export function applyCourseKnowledgeConsolidation(
  courseId: string,
  lessonId: string,
  lessonKnowledgeItems: KnowledgeItem[],
  preparedCourseKnowledge: CourseKnowledge,
  preparedRelations: KnowledgeRelation[],
  result: CourseKnowledgeConsolidationResult
): CourseKnowledgeEngineOutput {
  const inputErrors = validateCourseKnowledgeEngineInput({
    courseId,
    lessonId,
    lessonKnowledgeItems,
    existingCourseKnowledge: preparedCourseKnowledge,
    existingRelations: preparedRelations
  });
  const decisionErrors = validateCourseKnowledgeConsolidation(
    result,
    lessonKnowledgeItems,
    preparedCourseKnowledge
  );
  const errors = [...inputErrors, ...decisionErrors];
  if (errors.length > 0) {
    throw new Error(`No se puede aplicar una consolidación inválida:\n${errors.join("\n")}`);
  }

  const items = preparedCourseKnowledge.items.map(cloneCourseKnowledgeItem);
  const relations = preparedRelations.map(cloneRelation);
  const itemById = new Map(items.map(item => [item.id, item]));
  const itemIds = new Set(items.map(item => item.id));
  const relationIds = new Set(relations.map(relation => relation.id));
  const existingRelationKeys = new Set(
    relations.map(relation => `${relation.sourceItemId}|${relation.targetItemId}|${relation.relationType}`)
  );
  const decisionsByIncomingId = new Map(
    result.decisions.map(decision => [decision.incomingItemId, decision])
  );
  const incomingToCanonicalId = new Map<string, string>();

  for (const incomingItem of lessonKnowledgeItems) {
    const decision = decisionsByIncomingId.get(incomingItem.id);
    if (!decision) {
      throw new Error(`Falta una decisión validada para '${incomingItem.id}'.`);
    }

    const evidence = {
      lessonId,
      lessonKnowledgeItemId: incomingItem.id,
      sourceRefs: [...new Set(incomingItem.sourceRefs || [])]
    };

    if (decision.action === "duplicate") {
      const target = itemById.get(decision.duplicateOfItemId);
      if (!target) {
        throw new Error(`CourseKnowledgeItem duplicado inexistente: '${decision.duplicateOfItemId}'.`);
      }
      const evidenceKey = `${lessonId}|${incomingItem.id}`;
      const alreadyExists = target.evidence.some(
        entry => `${entry.lessonId}|${entry.lessonKnowledgeItemId}` === evidenceKey
      );
      if (!alreadyExists) {
        target.evidence.push(evidence);
      }
      incomingToCanonicalId.set(incomingItem.id, target.id);
      continue;
    }

    const newItemId = generateUniqueItemId(courseId, lessonId, incomingItem, itemIds);
    const newItem: CourseKnowledgeItem = {
      id: newItemId,
      courseId,
      type: incomingItem.type,
      title: incomingItem.title,
      explanation: incomingItem.explanation,
      importance: incomingItem.importance,
      scope: incomingItem.scope as CourseKnowledgeItem["scope"],
      evidence: [evidence]
    };
    items.push(newItem);
    itemById.set(newItemId, newItem);
    itemIds.add(newItemId);
    incomingToCanonicalId.set(incomingItem.id, newItemId);

    const sortedRelationDecisions = [...decision.relations].sort((a, b) => {
      const targetComparison = a.targetItemId.localeCompare(b.targetItemId);
      return targetComparison !== 0
        ? targetComparison
        : a.relationType.localeCompare(b.relationType);
    });

    for (const relationDecision of sortedRelationDecisions) {
      const target = itemById.get(relationDecision.targetItemId);
      if (!target) {
        throw new Error(`Destino de relación inexistente: '${relationDecision.targetItemId}'.`);
      }
      const relationKey = `${newItemId}|${target.id}|${relationDecision.relationType}`;
      if (existingRelationKeys.has(relationKey)) {
        continue;
      }

      const relationId = generateUniqueRelationId(
        courseId,
        lessonId,
        incomingItem.id,
        newItemId,
        target.id,
        relationDecision.relationType,
        relationIds
      );
      relations.push({
        id: relationId,
        courseId,
        sourceItemId: newItemId,
        targetItemId: target.id,
        relationType: relationDecision.relationType,
        description: relationDescription(newItem.title, target.title, relationDecision.relationType),
        originLessonId: lessonId,
        originKnowledgeItemId: incomingItem.id
      });
      relationIds.add(relationId);
      existingRelationKeys.add(relationKey);
    }
  }

  // Las relaciones de apoyo se derivan de la extracción de la lección, no de
  // una decisión libre del consolidador. Así el ejemplo conserva su identidad
  // y el sistema sabe qué conocimiento principal explica.
  for (const incomingItem of lessonKnowledgeItems) {
    if (!["example", "case_study"].includes(incomingItem.type)) continue;
    const sourceItemId = incomingToCanonicalId.get(incomingItem.id);
    if (!sourceItemId) continue;

    for (const targetIncomingId of incomingItem.exampleOfKnowledgeItemIds || []) {
      const targetItemId = incomingToCanonicalId.get(targetIncomingId);
      if (!targetItemId || targetItemId === sourceItemId) continue;
      const target = itemById.get(targetItemId);
      if (!target || ["example", "case_study"].includes(target.type)) continue;

      const relationKey = `${sourceItemId}|${targetItemId}|illustrates`;
      if (existingRelationKeys.has(relationKey)) continue;

      const relationId = generateUniqueRelationId(
        courseId,
        lessonId,
        incomingItem.id,
        sourceItemId,
        targetItemId,
        "illustrates",
        relationIds
      );
      relations.push({
        id: relationId,
        courseId,
        sourceItemId,
        targetItemId,
        relationType: "illustrates",
        description: `${incomingItem.title} ilustra ${target.title}.`,
        originLessonId: lessonId,
        originKnowledgeItemId: incomingItem.id
      });
      relationIds.add(relationId);
      existingRelationKeys.add(relationKey);
    }
  }

  return {
    courseKnowledge: {
      courseId,
      items,
      updatedAt: new Date().toISOString()
    },
    relations
  };
}

export async function consolidateLessonKnowledge(
  input: CourseKnowledgeEngineInput,
  provider: CourseKnowledgeAIProvider,
  signal?: AbortSignal,
  checkpoint?: LessonAnalysisCheckpoint
): Promise<CourseKnowledgeEngineOutput> {
  const inputErrors = validateCourseKnowledgeEngineInput(input);
  if (inputErrors.length > 0) {
    throw new Error(`Entrada inválida para CourseKnowledgeEngine:\n${inputErrors.join("\n")}`);
  }

  const prepared = removeLessonContributions(
    input.courseId,
    input.lessonId,
    input.existingCourseKnowledge,
    input.existingRelations || []
  );

  if (prepared.courseKnowledge.items.length === 0) {
    const initialResult: CourseKnowledgeConsolidationResult = {
      decisions: input.lessonKnowledgeItems.map(item => ({
        incomingItemId: item.id,
        action: "new",
        duplicateOfItemId: "",
        relations: []
      }))
    };
    return applyCourseKnowledgeConsolidation(
      input.courseId,
      input.lessonId,
      input.lessonKnowledgeItems,
      prepared.courseKnowledge,
      prepared.relations,
      initialResult
    );
  }

  const decisions = await resolveCourseKnowledgeDecisions(
    input.lessonKnowledgeItems,
    prepared.courseKnowledge.items,
    {
      provider, signal, checkpoint,
      instruction: courseKnowledgeConsolidationSystemInstruction,
      schema: courseKnowledgeConsolidationSchema,
      validate: (batch, result) => validateCourseKnowledgeConsolidation(result, batch, prepared.courseKnowledge)
    }
  );
  return applyCourseKnowledgeConsolidation(
    input.courseId, input.lessonId, input.lessonKnowledgeItems, prepared.courseKnowledge,
    prepared.relations, { decisions }
  );
}
