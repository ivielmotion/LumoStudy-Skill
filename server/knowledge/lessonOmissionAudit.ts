import crypto from "crypto";
import { Type } from "./aiJsonSchema";
import type { KnowledgeItem, SourceFragment } from "../../src/types";

// -------------------------------------------------------------
// Interfaces y Tipos
// -------------------------------------------------------------

export interface SourceMaterialAuditMetadata {
  materialId: string;
  fileName: string;
}

export interface OmissionCandidate {
  type:
    | "concept"
    | "subconcept"
    | "definition"
    | "principle"
    | "rule"
    | "method"
    | "process"
    | "technical_term"
    | "example"
    | "case_study";
  title: string;
  explanation: string;
  importance: "critical" | "high" | "medium" | "low";
  sourceRefs: string[];
  scope: "general" | "domain_specific" | "case_specific";
}

export interface OmissionAuditResult {
  omissions: OmissionCandidate[];
  supportedKnowledgeItemIds: string[];
  unsupportedKnowledgeItemIds: string[];
}

// -------------------------------------------------------------
// Esquema del Auditor de Omisiones
// -------------------------------------------------------------

export const lessonOmissionAuditSchema = {
  type: Type.OBJECT,
  properties: {
    omissions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          type: {
            type: Type.STRING,
            enum: [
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
            ]
          },
          title: { type: Type.STRING },
          explanation: {
            type: Type.STRING,
            description: "Una afirmación atómica, directa y breve, de aproximadamente 15–20 palabras."
          },
          importance: {
            type: Type.STRING,
            enum: ["critical", "high", "medium", "low"]
          },
          sourceRefs: {
            type: Type.ARRAY,
            items: { type: Type.STRING }
          },
          scope: {
            type: Type.STRING,
            enum: ["general", "domain_specific", "case_specific"]
          }
        },
        required: ["type", "title", "explanation", "importance", "sourceRefs", "scope"]
      }
    },
    supportedKnowledgeItemIds: {
      type: Type.ARRAY,
      items: { type: Type.STRING }
    },
    unsupportedKnowledgeItemIds: {
      type: Type.ARRAY,
      items: { type: Type.STRING }
    }
  },
  required: ["omissions", "supportedKnowledgeItemIds", "unsupportedKnowledgeItemIds"]
};

// -------------------------------------------------------------
// Prompt / System Instruction
// -------------------------------------------------------------

export const lessonOmissionAuditSystemInstruction = `Eres un auditor independiente de cobertura pedagógica.

Tu función es comparar los SourceFragments originales contra los KnowledgeItems ya extraídos, encontrar conocimientos pedagógicamente importantes todavía ausentes y verificar el respaldo de los elementos indicados en knowledgeItemsToGround.

Una omisión existe solamente cuando:
1. El material enseña explícitamente una idea con valor educativo propio.
2. Esa idea puede comprenderse, recordarse o aplicarse de forma independiente.
3. Ningún KnowledgeItem existente representa ya esa idea, aunque utilice palabras distintas.

REGLAS ABSOLUTAS:
- Devuelve únicamente omisiones reales.
- Si no existe ninguna omisión, devuelve "omissions":[].
- No corrijas, critiques, sustituyas, elimines ni reformules KnowledgeItems existentes.
- Una versión alternativa o supuestamente mejor de un KnowledgeItem existente NO es una omisión.
- No dupliques conocimientos existentes ni omisiones entre sí.
- No generes un KnowledgeItem por cada fragmento.
- No existe una cantidad mínima ni máxima fija de omisiones.
- La cantidad depende exclusivamente del conocimiento importante realmente ausente.
- Separa conocimientos distintos cuando cada uno tenga valor educativo independiente.
- No separes sinónimos, repeticiones, muletillas, detalles triviales ni atributos inseparables del mismo conocimiento.
- Diferencia teoría transferible de ejemplos y casos particulares.
- No inventes ni generalices más allá del material.
- Cada omisión debe contener sourceRefs exactos tomados únicamente de los SourceFragments recibidos.
- Nunca inventes IDs de fragmentos.
- La explicación debe ser una sola frase breve, atómica y autónoma.
- Toda redacción debe estar en español correcto, salvo términos técnicos originales.
- Revisa los SourceFragments uno por uno antes de concluir que no existen omisiones.
- Las listas pueden estar narradas con primero, después, luego, también o finalmente sin utilizar viñetas.
- Cada campo nombrado de una plantilla, cada paso de un proceso, cada condición y cada excepción con significado propio debe estar representado.
- No limites la cantidad de omisiones para acortar la respuesta.
- Presta especial atención a elementos ubicados al final de párrafos largos o del documento.
- Un KnowledgeItem que fusiona dos campos independientes de una plantilla no cubre correctamente ninguno de forma atómica; devuelve los componentes separados como omisiones.
- Revisa acrónimos y términos profesionales definidos por el profesor, recomendaciones aplicables, cambios del contexto y evolución del público.
- No descartes una idea importante solamente porque aparezca al comienzo de la lección o esté formulada como orientación para el proyecto.
- Revisa juegos de palabras, dobles significados, etimologías y contrastes lingüísticos que el profesor utilice para enseñar una diferencia conceptual.

GROUNDING:
- Evalúa exactamente todos los elementos de knowledgeItemsToGround.
- Un elemento es supported si su afirmación está respaldada por al menos uno de los SourceFragments recibidos.
- Un elemento es unsupported si ninguno de los SourceFragments recibidos respalda su afirmación.
- No juzgues elementos que no estén en knowledgeItemsToGround.
- Devuelve sus IDs sin inventar ni modificar ninguno.
- Ningún ID puede aparecer a la vez en supportedKnowledgeItemIds y unsupportedKnowledgeItemIds.

TIPOS:
- concept: idea general abstracta.
- subconcept: concepto secundario dentro de uno mayor.
- definition: significado preciso de un concepto.
- principle: regla o fundamento general.
- rule: directriz específica o convención práctica.
- method: procedimiento sistemático para lograr un resultado.
- process: secuencia temporal o lógica de pasos.
- technical_term: vocablo técnico de la materia.
- example: instancia ilustrativa.
- case_study: situación real o caso particular desarrollado.

SCOPE:
- general: conocimiento transferible dentro de la materia y no restringido a un sector o caso.
- domain_specific: válido únicamente dentro de un sector, subdominio o contexto restringido.
- case_specific: información propia de una persona, marca, producto, campaña, ejemplo o caso particular.

Responde exclusivamente con el objeto definido por el schema.`;

// -------------------------------------------------------------
// Construcción del Payload
// -------------------------------------------------------------

export function buildOmissionAuditPayload(
  materials: SourceMaterialAuditMetadata[],
  sourceFragments: SourceFragment[],
  existingKnowledgeItems: KnowledgeItem[]
): string {
  // Ordenar fragmentos determinísticamente:
  // 1. Por el índice de su materialId en la lista de metadatos de materiales.
  // 2. Por orden ascendente.
  const sortedFragments = [...sourceFragments].sort((a, b) => {
    const idxA = materials.findIndex(m => m.materialId === a.materialId);
    const idxB = materials.findIndex(m => m.materialId === b.materialId);
    if (idxA !== idxB) {
      return idxA - idxB;
    }
    return a.order - b.order;
  });

  const payloadObj = {
    materials: materials.map(m => ({
      materialId: m.materialId,
      fileName: m.fileName
    })),
    sourceFragments: sortedFragments.map(sf => ({
      id: sf.id,
      materialId: sf.materialId,
      order: sf.order,
      text: sf.text
    })),
    existingKnowledgeItems,
    knowledgeItemsToGround: existingKnowledgeItems.filter(item =>
      (item.sourceRefs || []).some(ref => sortedFragments.some(fragment => fragment.id === ref))
    )
  };

  return `TAREA: AUDITORÍA EXCLUSIVA DE OMISIONES PEDAGÓGICAS\n\n${JSON.stringify(payloadObj, null, 2)}`;
}

// -------------------------------------------------------------
// Validación Interna
// -------------------------------------------------------------

export function validateOmissionAudit(
  result: any,
  validFragmentIds: string[],
  expectedGroundingItemIds?: string[]
): string[] {
  const errors: string[] = [];

  if (!result || typeof result !== "object") {
    errors.push("El resultado de la auditoría de omisiones no existe o no es un objeto.");
    return errors;
  }

  if (!Array.isArray(result.omissions)) {
    errors.push("La propiedad 'omissions' debe ser un arreglo.");
    return errors;
  }

  if (!Array.isArray(result.supportedKnowledgeItemIds)) {
    errors.push("La propiedad 'supportedKnowledgeItemIds' debe ser un arreglo.");
  }
  if (!Array.isArray(result.unsupportedKnowledgeItemIds)) {
    errors.push("La propiedad 'unsupportedKnowledgeItemIds' debe ser un arreglo.");
  }

  if (Array.isArray(result.supportedKnowledgeItemIds) && Array.isArray(result.unsupportedKnowledgeItemIds)) {
    const expected = new Set(expectedGroundingItemIds || []);
    const supported = new Set<string>();
    const unsupported = new Set<string>();

    result.supportedKnowledgeItemIds.forEach((id: any) => {
      if (typeof id !== "string" || !id.trim()) {
        errors.push("supportedKnowledgeItemIds contiene un ID vacío o inválido.");
      } else if (supported.has(id)) {
        errors.push(`supportedKnowledgeItemIds repite '${id}'.`);
      } else {
        supported.add(id);
      }
    });
    result.unsupportedKnowledgeItemIds.forEach((id: any) => {
      if (typeof id !== "string" || !id.trim()) {
        errors.push("unsupportedKnowledgeItemIds contiene un ID vacío o inválido.");
      } else if (unsupported.has(id)) {
        errors.push(`unsupportedKnowledgeItemIds repite '${id}'.`);
      } else {
        unsupported.add(id);
      }
    });

    for (const id of supported) {
      if (unsupported.has(id)) errors.push(`El conocimiento '${id}' aparece como supported y unsupported.`);
      if (expectedGroundingItemIds && !expected.has(id)) errors.push(`Grounding devolvió el ID desconocido '${id}'.`);
    }
    for (const id of unsupported) {
      if (expectedGroundingItemIds && !expected.has(id)) errors.push(`Grounding devolvió el ID desconocido '${id}'.`);
    }
    if (expectedGroundingItemIds) {
      for (const id of expected) {
        if (!supported.has(id) && !unsupported.has(id)) {
          errors.push(`Grounding omitió evaluar el conocimiento '${id}'.`);
        }
      }
    }
  }

  const allowedTypes = [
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
  const allowedImportances = ["critical", "high", "medium", "low"];
  const allowedScopes = ["general", "domain_specific", "case_specific"];

  result.omissions.forEach((omission: any, index: number) => {
    const path = `omissions[${index}]`;

    if (!omission || typeof omission !== "object") {
      errors.push(`La omisión en ${path} no es un objeto válido.`);
      return;
    }

    if (!allowedTypes.includes(omission.type)) {
      errors.push(`La omisión en ${path} tiene un tipo inválido: '${omission.type}'.`);
    }

    if (typeof omission.title !== "string" || omission.title.trim() === "") {
      errors.push(`La omisión en ${path} debe tener un título no vacío.`);
    }

    if (typeof omission.explanation !== "string" || omission.explanation.trim() === "") {
      errors.push(`La omisión en ${path} debe tener una explicación no vacía.`);
    }

    if (!allowedImportances.includes(omission.importance)) {
      errors.push(`La omisión en ${path} tiene una importancia inválida: '${omission.importance}'.`);
    }

    if (!allowedScopes.includes(omission.scope)) {
      errors.push(`La omisión en ${path} tiene un alcance (scope) inválido: '${omission.scope}'.`);
    }

    if (!Array.isArray(omission.sourceRefs) || omission.sourceRefs.length === 0) {
      errors.push(`La omisión en ${path} debe tener referencias (sourceRefs) no vacías.`);
    } else {
      const refsSeen = new Set<string>();
      omission.sourceRefs.forEach((ref: any, refIdx: number) => {
        if (typeof ref !== "string" || ref.trim() === "") {
          errors.push(`La omisión en ${path} contiene una referencia vacía en sourceRefs[${refIdx}].`);
        } else {
          if (!validFragmentIds.includes(ref)) {
            errors.push(`La omisión en ${path} tiene una referencia inexistente en sourceRefs: '${ref}'.`);
          }
          if (refsSeen.has(ref)) {
            errors.push(`La omisión en ${path} tiene referencias duplicadas en sourceRefs: '${ref}'.`);
          }
          refsSeen.add(ref);
        }
      });
    }
  });

  return errors;
}

// -------------------------------------------------------------
// Incorporación Determinista e IDs
// -------------------------------------------------------------

function normalizeTitle(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, " ");
}

export function appendValidOmissions(
  lessonId: string,
  initialKnowledgeItems: KnowledgeItem[],
  validatedOmissions: OmissionCandidate[],
  realFragmentIdsOrdered: string[]
): KnowledgeItem[] {
  // No mutar el arreglo ni los objetos originales.
  const newKnowledgeItems: KnowledgeItem[] = initialKnowledgeItems.map(item => ({ ...item }));

  // Registrar títulos normalizados existentes/aceptados para evitar duplicación.
  const seenNormalizedTitles = new Set<string>(
    newKnowledgeItems.map(item => normalizeTitle(item.title))
  );

  // Registrar todos los IDs existentes para asegurar unicidad.
  const existingIds = new Set<string>(
    newKnowledgeItems.map(item => item.id)
  );

  for (const omission of validatedOmissions) {
    const normalizedTitle = normalizeTitle(omission.title);
    if (seenNormalizedTitles.has(normalizedTitle)) {
      continue; // Título duplicado, ignorar
    }

    // Deduplicar sourceRefs
    const uniqueRefs = Array.from(new Set(omission.sourceRefs));
    // Ordenar según su posición real en los fragmentos
    const sortedRefs = uniqueRefs.sort((a, b) => {
      const idxA = realFragmentIdsOrdered.indexOf(a);
      const idxB = realFragmentIdsOrdered.indexOf(b);
      const posA = idxA !== -1 ? idxA : Infinity;
      const posB = idxB !== -1 ? idxB : Infinity;
      return posA - posB;
    });

    // Generar hash SHA-256
    const hashInput = `${lessonId}|${omission.type}|${normalizedTitle}|${omission.scope}|${sortedRefs.join(",")}`;
    const hash = crypto.createHash("sha256").update(hashInput).digest("hex").substring(0, 12);

    let finalId = `item-audit-${hash}`;
    let suffix = 2;
    while (existingIds.has(finalId)) {
      finalId = `item-audit-${hash}-${suffix}`;
      suffix++;
    }

    // Marcar como visto
    seenNormalizedTitles.add(normalizedTitle);
    existingIds.add(finalId);

    const newItem: KnowledgeItem = {
      id: finalId,
      type: omission.type,
      title: omission.title,
      explanation: omission.explanation,
      importance: omission.importance,
      sourceRefs: sortedRefs,
      scope: omission.scope
    };

    newKnowledgeItems.push(newItem);
  }

  return newKnowledgeItems;
}
