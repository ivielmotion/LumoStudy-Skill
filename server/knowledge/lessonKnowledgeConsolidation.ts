import { AIProviderRequestError } from "./aiProviderRuntime";
import type { AIProvider } from "./lessonAnalyzer";
import { Type } from "./aiJsonSchema";
import type { KnowledgeItem } from "../../src/types";

export interface DuplicateGroup {
  canonicalAlias: string;
  duplicateAliases: string[];
}

export interface KnowledgeConsolidationResult {
  duplicateGroups: DuplicateGroup[];
}

export const lessonKnowledgeConsolidationSchema = {
  type: Type.OBJECT,
  properties: {
    duplicateGroups: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          canonicalAlias: { type: Type.STRING },
          duplicateAliases: {
            type: Type.ARRAY,
            items: { type: Type.STRING }
          }
        },
        required: ["canonicalAlias", "duplicateAliases"]
      }
    }
  },
  required: ["duplicateGroups"]
};

export const lessonKnowledgeConsolidationSystemInstruction = `Eres un auditor estricto de duplicados semánticos dentro de una misma lección.

Recibirás KnowledgeItems con aliases K001, K002, etc. Tu única tarea es identificar elementos que expresan exactamente el mismo conocimiento pedagógico, aunque cambien ligeramente las palabras.

REGLAS ABSOLUTAS:
- No resumas, reescribas, corrijas ni añadas conocimientos.
- No marques como duplicados dos conocimientos solamente porque estén relacionados.
- No unas una idea general con un paso, condición, excepción, ejemplo o aplicación específica.
- Puedes unir elementos de tipos diferentes cuando expresen exactamente el mismo conocimiento práctico y la diferencia sea únicamente de clasificación.
- Antes de unir method, process, principle o rule, confirma que no representan respectivamente una secuencia, una regla o un fundamento distinto.
- No unas ejemplos o casos diferentes.
- No unas un example o case_study con un conocimiento teórico.
- Títulos como "Componente del brief: X" y "X" son duplicados si sus explicaciones enseñan el mismo campo.
- Una misma idea repetida en fragmentos diferentes sigue siendo un duplicado; sus referencias deben reunirse.
- Una lista, método o proceso puede tener componentes distintos que deben conservarse por separado.
- Usa como canonicalAlias el alias numéricamente menor del grupo.
- Cada alias duplicado puede aparecer una sola vez.
- Si no existen duplicados reales, devuelve {"duplicateGroups":[]}.
- Devuelve exclusivamente el objeto definido por el esquema.`;

export function buildKnowledgeConsolidationPayload(items: KnowledgeItem[]): {
  payload: string;
  aliasToItemId: Map<string, string>;
} {
  const aliasToItemId = new Map<string, string>();
  const knowledgeItems = items.map((item, index) => {
    const alias = `K${String(index + 1).padStart(3, "0")}`;
    aliasToItemId.set(alias, item.id);
    return {
      alias,
      type: item.type,
      title: item.title,
      explanation: item.explanation,
      scope: item.scope
    };
  });

  return {
    payload: `TAREA: DETECCIÓN EXCLUSIVA DE DUPLICADOS SEMÁNTICOS\n\n${JSON.stringify({ knowledgeItems })}`,
    aliasToItemId
  };
}

export function validateKnowledgeConsolidation(
  result: unknown,
  aliasToItemId: Map<string, string>,
  items: KnowledgeItem[]
): string[] {
  const errors: string[] = [];
  if (!result || typeof result !== "object" || !Array.isArray((result as KnowledgeConsolidationResult).duplicateGroups)) {
    return ["La consolidación no contiene duplicateGroups válidos."];
  }

  const itemById = new Map(items.map(item => [item.id, item]));
  const duplicateAliasesSeen = new Set<string>();

  (result as KnowledgeConsolidationResult).duplicateGroups.forEach((group, groupIndex) => {
    const label = `duplicateGroups[${groupIndex}]`;
    if (!group || typeof group.canonicalAlias !== "string" || !aliasToItemId.has(group.canonicalAlias)) {
      errors.push(`${label}.canonicalAlias es desconocido.`);
      return;
    }
    if (!Array.isArray(group.duplicateAliases) || group.duplicateAliases.length === 0) {
      errors.push(`${label}.duplicateAliases debe contener al menos un alias.`);
      return;
    }

    const canonicalId = aliasToItemId.get(group.canonicalAlias)!;
    const canonical = itemById.get(canonicalId)!;
    for (const alias of group.duplicateAliases) {
      if (typeof alias !== "string" || !aliasToItemId.has(alias)) {
        errors.push(`${label} contiene el alias desconocido '${alias}'.`);
        continue;
      }
      if (alias === group.canonicalAlias) {
        errors.push(`${label} repite el alias canónico como duplicado.`);
      }
      if (duplicateAliasesSeen.has(alias)) {
        errors.push(`El alias '${alias}' aparece como duplicado más de una vez.`);
      }
      duplicateAliasesSeen.add(alias);

      const duplicate = itemById.get(aliasToItemId.get(alias)!)!;
      const supportTypes = new Set(["example", "case_study"]);
      const typesAreCompatible = duplicate.type === canonical.type ||
        (!supportTypes.has(duplicate.type) && !supportTypes.has(canonical.type));
      if (!typesAreCompatible) {
        errors.push(`${label} intenta unir tipos diferentes: '${canonical.type}' y '${duplicate.type}'.`);
      }
      if (alias.localeCompare(group.canonicalAlias, undefined, { numeric: true }) < 0) {
        errors.push(`${label} no eligió el alias numéricamente menor como canónico.`);
      }
    }
  });

  return errors;
}

export function applyKnowledgeConsolidation(
  items: KnowledgeItem[],
  result: KnowledgeConsolidationResult,
  aliasToItemId: Map<string, string>,
  orderedFragmentIds: string[]
): KnowledgeItem[] {
  const importanceRank: Record<KnowledgeItem["importance"], number> = {
    critical: 4,
    high: 3,
    medium: 2,
    low: 1
  };
  const position = new Map(orderedFragmentIds.map((id, index) => [id, index]));
  const itemById = new Map(items.map(item => [item.id, { ...item }]));
  const redirect = new Map<string, string>();

  for (const group of result.duplicateGroups) {
    const canonicalId = aliasToItemId.get(group.canonicalAlias)!;
    const canonical = itemById.get(canonicalId)!;
    for (const alias of group.duplicateAliases) {
      const duplicateId = aliasToItemId.get(alias)!;
      const duplicate = itemById.get(duplicateId)!;
      redirect.set(duplicateId, canonicalId);
      if (importanceRank[duplicate.importance] > importanceRank[canonical.importance]) {
        canonical.importance = duplicate.importance;
        canonical.type = duplicate.type;
      }
      if (duplicate.explanation.length > canonical.explanation.length) {
        canonical.explanation = duplicate.explanation;
      }
      if ((duplicate.sourceQuote?.length || 0) > (canonical.sourceQuote?.length || 0)) {
        canonical.sourceQuote = duplicate.sourceQuote;
      }
      canonical.sourceRefs = Array.from(new Set([
        ...(canonical.sourceRefs || []),
        ...(duplicate.sourceRefs || [])
      ])).sort((a, b) =>
        (position.get(a) ?? Number.MAX_SAFE_INTEGER) - (position.get(b) ?? Number.MAX_SAFE_INTEGER)
      );
      const mergedExampleTargets = Array.from(new Set([
        ...(canonical.exampleOfKnowledgeItemIds || []),
        ...(duplicate.exampleOfKnowledgeItemIds || [])
      ]));
      canonical.exampleOfKnowledgeItemIds = mergedExampleTargets.length > 0
        ? mergedExampleTargets
        : undefined;
      itemById.delete(duplicateId);
    }
  }

  return items
    .filter(item => itemById.has(item.id))
    .map(item => {
      const kept = itemById.get(item.id)!;
      return {
        ...kept,
        exampleOfKnowledgeItemIds: kept.exampleOfKnowledgeItemIds
          ? Array.from(new Set(kept.exampleOfKnowledgeItemIds.map(id => redirect.get(id) || id)))
          : undefined
      };
    });
}

export async function consolidateLessonDuplicates(
  items: KnowledgeItem[],
  provider: AIProvider,
  orderedFragmentIds: string[],
  signal?: AbortSignal
): Promise<KnowledgeItem[]> {
  if (items.length < 2) return items;

  const { payload, aliasToItemId } = buildKnowledgeConsolidationPayload(items);
  const alias = { type: Type.STRING, enum: [...aliasToItemId.keys()] };
  const groupShape = lessonKnowledgeConsolidationSchema.properties.duplicateGroups.items;
  const schema = {
    ...lessonKnowledgeConsolidationSchema,
    properties: {
      duplicateGroups: {
        type: Type.ARRAY,
        maxItems: items.length,
        items: {
          ...groupShape,
          properties: {
            canonicalAlias: alias,
            duplicateAliases: { type: Type.ARRAY, minItems: 1, maxItems: items.length - 1, items: alias }
          }
        }
      }
    }
  };

  for (let attempt = 1; attempt <= 2; attempt++) {
    signal?.throwIfAborted();
    let parsed: unknown;
    try {
      console.info("[LessonAnalyzer] Unión opcional de duplicados", { attempt, items: items.length });
      const raw = await provider.analyze(
        payload, lessonKnowledgeConsolidationSystemInstruction, schema, signal, { maxTokens: 4096 }
      );
      parsed = JSON.parse(raw);
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof SyntaxError || (error instanceof AIProviderRequestError && error.invalidOutput)) continue;
      throw error;
    }
    const errors = validateKnowledgeConsolidation(parsed, aliasToItemId, items);
    if (!errors.length) {
      return applyKnowledgeConsolidation(items, parsed as KnowledgeConsolidationResult, aliasToItemId, orderedFragmentIds);
    }
    console.warn("[LessonAnalyzer] Propuesta de duplicados inválida.", { errors: errors.length });
  }

  // All items already passed source grounding. Keeping them is safer than
  // accepting unverified merges or discarding the completed document.
  console.warn("[LessonAnalyzer] Se conservan por separado los conceptos con respaldo.");
  return items;
}
