import { Type } from "./aiJsonSchema";
import { generateStructuredJson } from "./aiProviderRuntime";
import type { LessonAnalysisCheckpoint } from "./lessonAnalysisCheckpoint";
import { extractWithSmallerGroups, LessonExtractionOutputError } from "./lessonExtraction";
import { SourceFragment } from "../../src/types";
import { appendValidOmissions, type SourceMaterialAuditMetadata } from "./lessonOmissionAudit";
import { auditLessonCoverageBatch } from "./lessonCoverageCheck";
import {
  assignStableKnowledgeItemIds,
  buildFragmentBatches,
  mergeExactKnowledgeItems,
  remapBatchKnowledgeItems,
  segmentDocumentText,
  validateBatchCoverage
} from "./lessonDocumentPipeline";
import { consolidateLessonDuplicates } from "./lessonKnowledgeConsolidation";

// -------------------------------------------------------------
// Interfaces y Tipos
// -------------------------------------------------------------

export interface KnowledgeItem {
  id: string;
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
  sourceQuote?: string;
  sourceRefs?: string[];
  scope?: "general" | "domain_specific" | "case_specific";
  /** IDs de conocimientos de la misma lección que este ejemplo/caso ilustra. */
  exampleOfKnowledgeItemIds?: string[];
}


export interface LessonAnalysisResult {
  title: string;
  subject: string;
  summary: string;
  knowledgeItems: KnowledgeItem[];
}

export interface LessonAnalysisInput {
  lessonId: string;
  fileName: string;
  textContent: string;
  validFragmentIds?: string[];
  sourceMaterials: SourceMaterialAuditMetadata[];
  sourceFragments: SourceFragment[];
}

export function segmentText(
  materialId: string,
  lessonId: string,
  textContent: string
): SourceFragment[] {
  return segmentDocumentText(materialId, lessonId, textContent);
}


// Interfaz para desacoplar el proveedor de IA
export interface AIProvider {
  analyze(
    textContent: string,
    systemInstruction: string,
    schema: any,
    signal?: AbortSignal,
    requestOptions?: { maxTokens?: number; temperature?: number; responseFormat?: boolean }
  ): Promise<string>;
}

// Proveedor de OpenRouter
// -------------------------------------------------------------

export class OpenRouterAIProvider implements AIProvider {
  async analyze(textContent: string, systemInstruction: string, schema: any, signal?: AbortSignal, requestOptions?: { maxTokens?: number; temperature?: number; responseFormat?: boolean }): Promise<string> {
    return generateStructuredJson({
      prompt: textContent,
      systemInstruction,
      schema: requestOptions?.responseFormat === false ? undefined : schema,
      signal,
      maxTokens: requestOptions?.maxTokens,
      temperature: requestOptions?.temperature
    });
  }
}

// Factoría para obtener el proveedor de IA configurado
export function getAIProvider(): AIProvider {
  return new OpenRouterAIProvider();
}

// -------------------------------------------------------------
// Esquema de validación de la respuesta de IA

// -------------------------------------------------------------

export const lessonAnalysisSchema = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING },
    subject: { type: Type.STRING },
    summary: {
      type: Type.STRING,
      description: "Resumen de la lección en una sola frase breve (máximo 15 palabras)."
    },
    knowledgeItems: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          type: {
            type: Type.STRING,
            enum: ["concept", "subconcept", "definition", "principle", "rule", "method", "process", "technical_term", "example", "case_study"]
          },
          title: { type: Type.STRING },
          explanation: {
            type: Type.STRING,
            description: "Afirmación atómica de una sola frase directa (máximo 20 palabras). No copies el texto fuente; expresa el punto central del conocimiento."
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
          },
          exampleOfKnowledgeItemIds: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: "Solo para example o case_study: IDs de conocimientos de esta misma lección que el ejemplo ilustra."
          }
        },
        required: ["id", "type", "title", "explanation", "importance", "sourceRefs", "scope"]
      }
    }
  },
  required: ["title", "subject", "summary", "knowledgeItems"]
};


// -------------------------------------------------------------
// Lógica de Validación y Sanitización
// -------------------------------------------------------------

const leakKeywords = ["responseschema", "systeminstruction", "systemprompt", "jsontext", "type.string"];

function containsPromptLeak(text: string): boolean {
  const lower = text.toLowerCase();
  return leakKeywords.some(kw => lower.includes(kw));
}

function hasRepetitiveWords(text: string): boolean {
  if (!text) return false;
  // Detecta palabras consecutivas idénticas (3 o más veces) ej: "clear clear clear"
  const regex = /\b(\w+)(?:\s+\1){2,}\b/gi;
  return regex.test(text);
}

export function validateAnalysis(analysis: any, validFragmentIds?: string[]): string[] {
  const errors: string[] = [];


  if (!analysis) {
    errors.push("El resultado del análisis es nulo o indefinido.");
    return errors;
  }

  // 1. Título
  if (typeof analysis.title !== "string" || analysis.title.trim().length < 3) {
    errors.push("El título está vacío o es demasiado corto (mínimo 3 caracteres).");
  } else if (analysis.title.trim().length > 150) {
    errors.push("El título es demasiado largo (máximo 150 caracteres).");
  } else if (containsPromptLeak(analysis.title)) {
    errors.push("El título contiene texto técnico filtrado del prompt.");
  } else if (hasRepetitiveWords(analysis.title)) {
    errors.push("El título contiene palabras consecutivas repetidas.");
  }

  // 2. Materia / Asunto
  if (typeof analysis.subject !== "string" || analysis.subject.trim().length < 3) {
    errors.push("La materia está vacía o es demasiado corta (mínimo 3 caracteres).");
  }

  // 3. Resumen
  if (typeof analysis.summary !== "string" || analysis.summary.trim().length < 20) {
    errors.push("El resumen está vacío o es demasiado corto (mínimo 20 caracteres).");
  } else if (containsPromptLeak(analysis.summary)) {
    errors.push("El resumen contiene texto técnico filtrado del prompt.");
  } else if (hasRepetitiveWords(analysis.summary)) {
    errors.push("El resumen contiene palabras consecutivas repetidas.");
  }

  // 4. Elementos de conocimiento
  if (!Array.isArray(analysis.knowledgeItems) || analysis.knowledgeItems.length === 0) {
    errors.push("La lista de elementos de conocimiento (knowledgeItems) está vacía.");
  } else {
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

    analysis.knowledgeItems.forEach((item: any, idx: number) => {
      const label = `Elemento ${idx + 1} (ID: ${item?.id || 'sin id'})`;

      if (!item) {
        errors.push(`${label} es nulo o indefinido.`);
        return;
      }

      if (typeof item.id !== "string" || item.id.trim().length === 0) {
        errors.push(`${label} no tiene un ID válido.`);
      }

      if (!allowedTypes.includes(item.type)) {
        errors.push(`${label} tiene un tipo inválido: '${item.type}'.`);
      }

      if (!allowedImportances.includes(item.importance)) {
        errors.push(`${label} tiene una importancia inválida: '${item.importance}'.`);
      }

      if (typeof item.title !== "string" || item.title.trim().length === 0) {
        errors.push(`${label} tiene el título vacío.`);
      } else {
        if (containsPromptLeak(item.title)) {
          errors.push(`${label} contiene fugas de prompt en el título.`);
        }
        if (hasRepetitiveWords(item.title)) {
          errors.push(`${label} contiene palabras repetidas consecutivas en el título.`);
        }
      }

      if (typeof item.explanation !== "string" || item.explanation.trim().length === 0) {
        errors.push(`${label} tiene la explicación vacía.`);
      } else {
        if (containsPromptLeak(item.explanation)) {
          errors.push(`${label} contiene fugas de prompt en la explicación.`);
        }
        if (hasRepetitiveWords(item.explanation)) {
          errors.push(`${label} contiene palabras repetidas consecutivas en la explicación.`);
        }
      }

      if (item.sourceRefs !== undefined) {
        if (!Array.isArray(item.sourceRefs) || item.sourceRefs.length === 0) {
          errors.push(`${label} debe contener al menos una referencia en sourceRefs.`);
        } else {
          item.sourceRefs.forEach((ref: any, refIdx: number) => {
            if (typeof ref !== "string" || ref.trim().length === 0) {
              errors.push(`${label} tiene una referencia vacía en sourceRefs [${refIdx}].`);
            } else if (validFragmentIds && !validFragmentIds.includes(ref)) {
              errors.push(`${label} tiene una referencia inexistente o inventada en sourceRefs: '${ref}'.`);
            }
          });
        }
      } else {
        if (typeof item.sourceQuote !== "string" || item.sourceQuote.trim().length === 0) {
          errors.push(`${label} tiene la cita fuente (sourceQuote) vacía.`);
        } else {
          if (hasRepetitiveWords(item.sourceQuote)) {
            errors.push(`${label} contiene palabras repetidas consecutivas en la cita fuente.`);
          }
        }
      }

      if (item.scope !== undefined) {
        const allowedScopes = ["general", "domain_specific", "case_specific"];
        if (!allowedScopes.includes(item.scope)) {
          errors.push(`${label} tiene un alcance (scope) inválido: '${item.scope}'.`);
        }
      }

      if (item.exampleOfKnowledgeItemIds !== undefined) {
        if (!Array.isArray(item.exampleOfKnowledgeItemIds)) {
          errors.push(`${label} debe tener una lista válida en exampleOfKnowledgeItemIds.`);
        } else if (!["example", "case_study"].includes(item.type)) {
          errors.push(`${label} solo puede declarar exampleOfKnowledgeItemIds cuando es example o case_study.`);
        }
      }
    });

    const itemById = new Map<string, any>();
    analysis.knowledgeItems.forEach((item: any) => {
      if (item && typeof item.id === "string" && item.id.trim()) {
        if (itemById.has(item.id)) {
          errors.push(`El ID de conocimiento '${item.id}' está duplicado.`);
        }
        itemById.set(item.id, item);
      }
    });
    analysis.knowledgeItems.forEach((item: any, idx: number) => {
      if (!item || !Array.isArray(item.exampleOfKnowledgeItemIds)) return;
      const label = `Elemento ${idx + 1} (ID: ${item.id || 'sin id'})`;
      const seen = new Set<string>();
      item.exampleOfKnowledgeItemIds.forEach((targetId: any) => {
        if (typeof targetId !== "string" || targetId.trim() === "") {
          errors.push(`${label} contiene un ID vacío en exampleOfKnowledgeItemIds.`);
          return;
        }
        if (seen.has(targetId)) {
          errors.push(`${label} repite '${targetId}' en exampleOfKnowledgeItemIds.`);
        }
        seen.add(targetId);
        const target = itemById.get(targetId);
        if (!target) {
          errors.push(`${label} apunta a un conocimiento inexistente: '${targetId}'.`);
        } else if (["example", "case_study"].includes(target.type)) {
          errors.push(`${label} no puede ilustrar otro ejemplo o caso de estudio: '${targetId}'.`);
        }
        if (targetId === item.id) {
          errors.push(`${label} no puede apuntarse a sí mismo.`);
        }
      });
    });
  }


  return errors;
}

// -------------------------------------------------------------
// Instrucción de Sistema Pedagógica
// -------------------------------------------------------------

export const lessonAnalysisSystemInstruction = `
Eres un analista de conocimiento y diseñador instruccional experto.
Tu objetivo es realizar un análisis profundo de la lección proporcionada y extraer de manera estructurada todo el conocimiento necesario para comprender la materia.

REGLAS PEDAGÓGICAS ABSOLUTAS:
1. EXHAUSTIVIDAD COMPLETA: Extrae de forma exhaustiva todos los conocimientos pedagógicamente relevantes del documento, sin omitir conceptos, definiciones, reglas, métodos, procesos, ejemplos, casos o términos técnicos presentes en el texto fuente. Cada unidad de conocimiento que pueda comprenderse, recordarse o aplicarse de manera independiente debe representarse mediante su propio KnowledgeItem. No reduzcas la cantidad de elementos extraídos para ganar velocidad o brevedad.
2. EVITAR DUPLICADOS SEMÁNTICOS: Evita elementos realmente duplicados en "knowledgeItems". Cada conocimiento específico debe existir una única vez, aunque se repita en varias partes del documento. No confundas conocimientos relacionados con conocimientos duplicados: pasos, preguntas, criterios, componentes, categorías, atributos o reglas diferentes no son duplicados entre sí.
3. SEPARACIÓN DE CONCEPTOS Y EJEMPLOS: Mantén los ejemplos ("example") y casos de estudio ("case_study") estrictamente separados de los conceptos teóricos ("concept" o "subconcept"). Ningún caso práctico, marca o analogía utilizada durante la explicación teórica debe ser catalogado como concepto.
4. REFERENCIAS ESTABLES (sourceRefs): Para cada elemento de conocimiento, debes retornar en el campo "sourceRefs" un arreglo con los IDs de fragmento exactos de donde se extrajo dicho conocimiento (ej: ["material-123-o1-h5a7e9"]). Cada fragmento está delimitado en la lección por etiquetas "[FRAGMENT_ID: id]" y "[END_FRAGMENT]". Nunca inventes IDs de fragmento. Si el conocimiento está fundamentado en varios bloques consecutivos o relacionados, añádelos al arreglo.
5. Tipos permitidos para cada elemento de conocimiento (knowledgeItems):
   - "concept": Idea general abstracta.
   - "subconcept": Concepto secundario anidado bajo un concepto mayor.
   - "definition": Significado preciso de un concepto.
   - "principle": Regla o ley fundamental de la disciplina.
   - "rule": Directriz específica o convención práctica.
   - "method": Procedimiento sistemático para lograr un resultado.
   - "process": Secuencia temporal o lógica de pasos.
   - "technical_term": Vocablo técnico de la especialidad.
   - "example": Instancia ilustrativa del tema.
   - "case_study": Análisis detallado de una situación real descrita en el texto.
6. Importancias permitidas para cada elemento: "critical", "high", "medium", "low".
7. Toda la explicación pedagógica y definición debe redactarse en español natural, claro y fácil de entender para una persona que aprende el tema por primera vez. Usa palabras comunes y frases cortas. Conserva el término técnico cuando sea necesario, pero explícalo con palabras sencillas y no llenes la explicación de jerga.
8. Filtra y elimina el relleno conversacional, saludos, muletillas o frases introductorias. Ve directamente al contenido de valor.
9. NUNCA repitas palabras de forma indefinida ni incluyas texto de instrucciones técnicas en los campos de respuesta.
10. CLASIFICACIÓN DE ALCANCE PEDAGÓGICO (scope): Para cada elemento de conocimiento, debes clasificar obligatoriamente su alcance didáctico en el campo "scope" utilizando uno de los siguientes valores:
    - "general": Conocimiento transferible dentro de la materia o curso y aplicable más allá de un caso, marca o contexto restringido. Un concepto no se vuelve "domain_specific" solamente porque pertenezca a publicidad o a la materia principal.
    - "domain_specific": Conocimiento, regla o regulación válida únicamente dentro de un sector, subdominio o contexto específico, por ejemplo las restricciones de publicidad de alcohol.
    - "case_specific": Información descriptiva o aplicada propia de una marca, campaña, producto, persona, ejemplo o caso concreto.
11. EXPLICACIÓN ATÓMICA: El campo "explanation" debe ser una única afirmación directa, clara y concisa en una sola frase, aproximadamente de 15 a 20 palabras. No copies fragmentos literales del texto fuente. Expresa el punto central con palabras cotidianas; si aparece un término técnico, defínelo dentro de la frase. La brevedad de "explanation" no autoriza omitir ni fusionar conocimientos diferentes. Los "sourceRefs" aportan evidencia y contexto, pero no sustituyen la representación del conocimiento mediante KnowledgeItems.
12. RESUMEN BREVE: El campo "summary" debe ser una sola frase descriptiva corta de la lección, con un máximo de 15 palabras.
13. GRANULARIDAD Y DESCOMPOSICIÓN PEDAGÓGICA: Cuando el profesor presente varios pasos, preguntas, criterios, componentes, atributos, categorías, reglas distintas o elementos de un framework, evalúa cada elemento por separado. Crea un KnowledgeItem independiente para cada elemento que tenga valor educativo propio y pueda estudiarse, recordarse o aplicarse de forma independiente. No los fusiones automáticamente bajo un título genérico solo porque pertenezcan al mismo tema. El concepto padre puede coexistir con sus elementos únicamente cuando también tenga valor pedagógico propio. Para categorías o arquetipos con nombre, crea normalmente un KnowledgeItem por categoría e incluye concisamente sus atributos definitorios; no crees un KnowledgeItem separado por cada adjetivo si esos atributos solo describen conjuntamente la misma categoría. No existe una cantidad mínima ni máxima fija de KnowledgeItems: la cantidad debe responder a la densidad real del conocimiento. No conviertas repeticiones, sinónimos, muletillas o relleno en elementos separados.
14. SEPARACIÓN DE PRINCIPIO GENERAL Y APLICACIÓN ESPECÍFICA: Cuando el profesor enseñe un principio, regla o idea transferible y además lo ilustre mediante una marca, campaña o caso concreto, extrae dos KnowledgeItems independientes si ambos tienen valor educativo:
    a) El principio o conocimiento transferible, con "scope" general o domain_specific según corresponda y sin presentar los detalles del caso como universales.
    b) La aplicación concreta, con "scope" case_specific y el tipo example o case_study que corresponda.
    Nunca fusiones los detalles particulares de una marca o campaña dentro de una afirmación general. Tampoco inventes un principio general a partir de un caso aislado si el texto fuente no lo enseña ni lo fundamenta.
15. RELACIÓN ENTRE EJEMPLO Y CONCEPTO: Para cada "example" o "case_study", incluye "exampleOfKnowledgeItemIds" con uno o más IDs de conceptos, principios, reglas, métodos o procesos de esta misma respuesta que el caso ilustra, siempre que el material permita establecerlo. No inventes una relación. Si no puede establecerse con seguridad, devuelve una lista vacía o no incluyas el campo; ese material quedará como apoyo sin tarjeta SRS propia.
16. CONTROL FINAL DE COBERTURA: Antes de responder, verifica que cada lista, framework, conjunto de reglas, componentes, preguntas, categorías o atributos pedagógicamente importantes esté representado con la granularidad adecuada. Ninguna idea importante debe quedar disponible solamente dentro de los fragmentos enlazados. Si una explicación corta no puede contener dos conocimientos independientes, crea otro KnowledgeItem en lugar de alargar o fusionar la explicación.
17. INVENTARIO INTERNO POR FRAGMENTO: Antes de redactar el JSON, revisa internamente cada FRAGMENT_ID y enumera todas sus unidades educativas. Comprueba después que cada unidad importante tenga un KnowledgeItem. No muestres ese inventario; úsalo como control de calidad.
18. LISTAS NARRADAS: Expresiones como primero, después, luego, a continuación, también, finalmente, incluye, componentes, plantilla o elementos anuncian listas aunque el texto no tenga viñetas. Extrae cada campo, paso o componente nombrado como KnowledgeItem independiente cuando tenga significado propio. No omitas elementos situados al final de un párrafo o fragmento.
19. COBERTURA ANTES QUE BREVEDAD GLOBAL: La explicación de cada elemento debe ser breve, pero la cantidad total de KnowledgeItems debe cubrir la densidad real del documento. Nunca limites la respuesta a una cantidad redonda o arbitraria de conceptos.
20. CAMPOS DE PLANTILLAS SIN FUSIONAR: Si una plantilla nombra campos diferentes, crea un KnowledgeItem para cada campo. Por ejemplo, "cliente" y "producto" son dos elementos distintos aunque aparezcan en la misma oración. No uses títulos unidos por "y" para esconder dos componentes independientes.
21. ACRÓNIMOS Y TÉRMINOS ENSEÑADOS: Cuando el documento explica explícitamente un acrónimo o término profesional y su función, represéntalo como technical_term aunque su idea también participe en otro concepto.
22. PRINCIPIOS INTRODUCTORIOS: No descartes como introducción una recomendación aplicable, un cambio del contexto, una evolución del público o una directriz para el proyecto si el profesor la enseña como parte de la lección.
23. DISTINCIONES LINGÜÍSTICAS ENSEÑADAS: Conserva juegos de palabras, dobles significados, etimologías y contrastes entre términos cuando el profesor los usa para explicar una diferencia conceptual. No los trates como relleno: crea un KnowledgeItem si permiten comprender o recordar una idea independiente.
`;


// -------------------------------------------------------------
// Función Ejecutora con Reintento Único
// -------------------------------------------------------------

const shortLessonAnalysisInstruction = `Analiza este pasaje breve para crear material de estudio. El pasaje es la única fuente.
Devuelve solo el JSON del esquema con título, materia, resumen y la lista knowledgeItems.
Incluye las ideas, distinciones, condiciones, reglas, habilidades, pasos y ejemplos que se enseñen. Registra cada aprendizaje independiente una vez y conserva ejemplos como apoyo.
Da a cada elemento un id único, título y explicación breve. Usa un type, importance y scope del esquema. Distingue ideas generales, del dominio y del caso particular.
Cada elemento debe citar en sourceRefs los IDs de fragmento recibidos que respalden su explicación. Nunca inventes citas, datos ni relaciones.
Escribe en español claro y termina en cuanto completes el JSON.`;

export function extractLessonBatch(
  fragments: SourceFragment[],
  provider: AIProvider,
  validFragmentIds: string[],
  signal?: AbortSignal,
  checkpoint?: LessonAnalysisCheckpoint
): Promise<LessonAnalysisResult[]> {
  return extractWithSmallerGroups(fragments, async (text, fragmentCount, attempt) => {
    const instruction = fragmentCount === 1 ? shortLessonAnalysisInstruction : lessonAnalysisSystemInstruction;
    const options = fragmentCount === 1 && attempt > 1 ? { maxTokens: 12_288 } : undefined;
    const rawResponse = await provider.analyze(text, instruction, lessonAnalysisSchema, signal, options);
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawResponse);
    } catch {
      throw new LessonExtractionOutputError("La IA devolvió un análisis incompleto o ilegible.");
    }
    const errors = validateAnalysis(parsed, validFragmentIds);
    if (errors.length) {
      throw new LessonExtractionOutputError("La IA devolvió un análisis sin todos los campos o referencias requeridos.");
    }
    return parsed as LessonAnalysisResult;
  }, signal, checkpoint);
}

/**
 * Motor documental de alta cobertura. Conserva exactamente el contrato público
 * de LessonAnalysisResult, pero evita depender de una sola respuesta enorme.
 */
export async function analyzeLesson(
  input: LessonAnalysisInput,
  provider: AIProvider,
  signal?: AbortSignal,
  checkpoint?: LessonAnalysisCheckpoint
): Promise<LessonAnalysisResult> {
  const { textContent, validFragmentIds, sourceMaterials, sourceFragments, lessonId } = input;

  if (!textContent || textContent.trim().length === 0) {
    throw new Error("El contenido del texto (textContent) está vacío.");
  }
  if (!Array.isArray(sourceMaterials) || sourceMaterials.length === 0) {
    throw new Error("La entrada 'sourceMaterials' debe ser un arreglo no vacío.");
  }
  if (!Array.isArray(sourceFragments) || sourceFragments.length === 0) {
    throw new Error("La entrada 'sourceFragments' debe ser un arreglo no vacío.");
  }

  const materialIds = new Set(sourceMaterials.map(material => material.materialId));
  for (const fragment of sourceFragments) {
    if (!materialIds.has(fragment.materialId)) {
      throw new Error(`El fragmento '${fragment.id}' apunta al material desconocido '${fragment.materialId}'.`);
    }
  }

  const orderedRealFragmentIds = sourceFragments.map(fragment => fragment.id);
  const realToAlias = new Map<string, string>();
  const aliasToReal = new Map<string, string>();
  sourceFragments.forEach((fragment, index) => {
    const alias = `F${String(index + 1).padStart(3, "0")}`;
    realToAlias.set(fragment.id, alias);
    aliasToReal.set(alias, fragment.id);
  });

  const effectiveValidFragmentIds = validFragmentIds ?? orderedRealFragmentIds;
  const unknownValidIds = effectiveValidFragmentIds.filter(id => !realToAlias.has(id));
  if (unknownValidIds.length > 0) {
    throw new Error(`validFragmentIds contiene referencias desconocidas: ${unknownValidIds.join(", ")}`);
  }

  const aliasedFragments = sourceFragments.map(fragment => ({
    ...fragment,
    id: realToAlias.get(fragment.id)!
  }));
  const aliasedValidFragmentIds = effectiveValidFragmentIds.map(id => realToAlias.get(id)!);
  const orderedAliasedFragmentIds = aliasedFragments.map(fragment => fragment.id);

  const extractionBatches = buildFragmentBatches(aliasedFragments);
  const batchErrors = validateBatchCoverage(aliasedFragments, extractionBatches);
  if (batchErrors.length > 0) {
    throw new Error(`La agrupación del documento es incompleta: ${batchErrors.join(" | ")}`);
  }

  let metadata: Pick<LessonAnalysisResult, "title" | "subject" | "summary"> | null = null;
  const candidates: KnowledgeItem[] = [];
  let recoveredGroupIndex = 0;

  for (const batch of extractionBatches) {
    console.log(`[LessonAnalyzer] Procesando grupo ${batch.index + 1} de ${extractionBatches.length} (${batch.fragments.length} fragmentos).`);
    const batchResults = await extractLessonBatch(batch.fragments, provider, aliasedValidFragmentIds, signal, checkpoint);
    for (const batchResult of batchResults) {
      if (!metadata) {
        metadata = {
          title: batchResult.title,
          subject: batchResult.subject,
          summary: batchResult.summary
        };
      }
      candidates.push(...remapBatchKnowledgeItems(batchResult.knowledgeItems, recoveredGroupIndex++));
    }
  }

  if (!metadata || candidates.length === 0) {
    throw new Error("El análisis no produjo conocimientos válidos.");
  }

  let consolidatedItems = mergeExactKnowledgeItems(candidates, orderedAliasedFragmentIds);

  const auditBatches = buildFragmentBatches(aliasedFragments, { overlapFragments: 0 });
  let auditedItems = consolidatedItems;
  const requiredGroundingIds = new Set(consolidatedItems.map(item => item.id));
  const supportedGroundingIds = new Set<string>();
  const unsupportedGroundingIds = new Set<string>();
  for (const batch of auditBatches) {
    const auditResult = await auditLessonCoverageBatch(batch.fragments, `audit:${batch.index}`, {
      sourceMaterials, currentItems: auditedItems, provider, signal, checkpoint
    });
    auditResult.supportedKnowledgeItemIds.forEach(id => supportedGroundingIds.add(id));
    auditResult.unsupportedKnowledgeItemIds.forEach(id => unsupportedGroundingIds.add(id));
    auditedItems = appendValidOmissions(
      lessonId,
      auditedItems,
      auditResult.omissions,
      orderedAliasedFragmentIds
    );
  }

  const ungroundedRequiredItems = Array.from(requiredGroundingIds).filter(id => !supportedGroundingIds.has(id));
  if (ungroundedRequiredItems.length > 0) {
    const explicitlyUnsupported = ungroundedRequiredItems.filter(id => unsupportedGroundingIds.has(id));
    throw new Error(
      `La auditoría no confirmó respaldo para ${ungroundedRequiredItems.length} conocimientos` +
      (explicitlyUnsupported.length > 0 ? ` (${explicitlyUnsupported.join(", ")}).` : ".")
    );
  }

  // Consolidar al final para incluir también cualquier omisión añadida por la
  // auditoría y evitar duplicados que nacen en grupos distintos.
  const consolidate = () => consolidateLessonDuplicates(auditedItems, provider, orderedAliasedFragmentIds, signal);
  auditedItems = checkpoint
    ? await checkpoint.run("consolidate", auditedItems, consolidate)
    : await consolidate();

  const stableAliasedItems = assignStableKnowledgeItemIds(
    lessonId,
    auditedItems,
    orderedAliasedFragmentIds
  );
  const aliasedResult: LessonAnalysisResult = {
    ...metadata,
    knowledgeItems: stableAliasedItems
  };
  const aliasedErrors = validateAnalysis(aliasedResult, aliasedValidFragmentIds);
  if (aliasedErrors.length > 0) {
    throw new Error(`El resultado final con aliases es inválido: ${aliasedErrors.join(" | ")}`);
  }

  const translatedItems = stableAliasedItems.map(item => {
    const translatedRefs = (item.sourceRefs || []).map(ref => {
      const realId = aliasToReal.get(ref);
      if (!realId) throw new Error(`La referencia final '${ref}' no corresponde a ningún fragmento real.`);
      return realId;
    });
    return {
      ...item,
      sourceRefs: translatedRefs
    };
  });
  const finalResult: LessonAnalysisResult = {
    ...metadata,
    knowledgeItems: translatedItems
  };
  const finalErrors = validateAnalysis(finalResult, effectiveValidFragmentIds);
  if (finalErrors.length > 0) {
    throw new Error(`El resultado documental final es inválido: ${finalErrors.join(" | ")}`);
  }

  console.log(`[LessonAnalyzer] Documento completado: ${sourceFragments.length} fragmentos, ${extractionBatches.length} grupos y ${translatedItems.length} conocimientos.`);
  return finalResult;
}
