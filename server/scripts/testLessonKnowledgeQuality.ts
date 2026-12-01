import assert from "node:assert/strict";
import { createLessonAnalysisCheckpoint, type SavedAnalysisSteps } from "../knowledge/lessonAnalysisCheckpoint";
import { AIProviderRequestError } from "../knowledge/aiProviderRuntime";
import { consolidateLessonKnowledge } from "../knowledge/courseKnowledgeEngine";
import {
  analyzeLesson,
  extractLessonBatch,
  lessonAnalysisSystemInstruction,
  segmentText,
  validateAnalysis,
  type AIProvider
} from "../knowledge/lessonAnalyzer";
import {
  assignStableKnowledgeItemIds,
  buildFragmentBatches,
  mergeExactKnowledgeItems,
  normalizeForCoverage,
  validateBatchCoverage
} from "../knowledge/lessonDocumentPipeline";
import {
  applyKnowledgeConsolidation,
  type KnowledgeConsolidationResult
} from "../knowledge/lessonKnowledgeConsolidation";
import { lessonOmissionAuditSystemInstruction } from "../knowledge/lessonOmissionAudit";
import type { KnowledgeItem } from "../../src/types";

function ok(message: string): void {
  console.log(`[PASS] ${message}`);
}

class QualityPipelineMockProvider implements AIProvider {
  extractionCalls = 0;
  consolidationCalls = 0;
  auditCalls = 0;
  private omissionReturned = false;

  async analyze(textContent: string, systemInstruction: string): Promise<string> {
    if (systemInstruction.includes("auditor estricto de duplicados semánticos")) {
      this.consolidationCalls += 1;
      const jsonStart = textContent.indexOf("{");
      const payload = JSON.parse(textContent.slice(jsonStart));
      const shared = payload.knowledgeItems.filter((item: any) =>
        String(item.title).toLowerCase().includes("compartido")
      );
      return JSON.stringify({
        duplicateGroups: shared.length >= 2
          ? [{ canonicalAlias: shared[0].alias, duplicateAliases: [shared[1].alias] }]
          : []
      });
    }

    if (systemInstruction.includes("auditor independiente de cobertura pedagógica")) {
      this.auditCalls += 1;
      const jsonStart = textContent.indexOf("{");
      const payload = JSON.parse(textContent.slice(jsonStart));
      const exceptionFragment = payload.sourceFragments.find((fragment: any) =>
        String(fragment.text).includes("EXCEPCIÓN ESPECIAL")
      );
      if (exceptionFragment && !this.omissionReturned) {
        this.omissionReturned = true;
        return JSON.stringify({
          omissions: [{
            type: "rule",
            title: "Excepción especial",
            explanation: "La excepción especial modifica la regla cuando aparece la condición indicada en el documento.",
            importance: "high",
            sourceRefs: [exceptionFragment.id],
            scope: "general"
          }],
          supportedKnowledgeItemIds: payload.knowledgeItemsToGround.map((item: any) => item.id),
          unsupportedKnowledgeItemIds: []
        });
      }
      return JSON.stringify({
        omissions: [],
        supportedKnowledgeItemIds: payload.knowledgeItemsToGround.map((item: any) => item.id),
        unsupportedKnowledgeItemIds: []
      });
    }

    this.extractionCalls += 1;
    const fragmentIds = Array.from(textContent.matchAll(/\[FRAGMENT_ID: ([^\]]+)\]/g), match => match[1]);
    const firstRef = fragmentIds[0];
    const lastRef = fragmentIds[fragmentIds.length - 1];
    const sharedTitle = this.extractionCalls === 1
      ? "Principio compartido"
      : "Principio central compartido";
    const sharedExplanation = this.extractionCalls === 1
      ? "El principio compartido organiza la comprensión de todas las partes relevantes del documento."
      : "Un principio compartido organiza la comprensión de todas las partes relevantes del documento.";

    return JSON.stringify({
      title: "Documento denso de prueba",
      subject: "Calidad documental",
      summary: "Documento de prueba para comprobar cobertura completa y conocimientos atómicos.",
      knowledgeItems: [
        {
          id: "k1",
          type: "principle",
          title: sharedTitle,
          explanation: sharedExplanation,
          importance: "critical",
          sourceRefs: [firstRef],
          scope: "general"
        },
        {
          id: "k2",
          type: "concept",
          title: `Concepto específico ${this.extractionCalls}`,
          explanation: `Este concepto conserva el contenido particular recuperado durante el grupo número ${this.extractionCalls}.`,
          importance: "medium",
          sourceRefs: [lastRef],
          scope: "general"
        }
      ]
    });
  }
}

async function main(): Promise<void> {
  assert.match(lessonAnalysisSystemInstruction, /dobles significados/);
  assert.match(lessonOmissionAuditSystemInstruction, /dobles significados/);
  ok("La extracción y la auditoría revisan distinciones lingüísticas con valor educativo.");

  const longParagraph = Array.from(
    { length: 420 },
    (_, index) => `La idea ${index + 1} conserva información pedagógica verificable.`
  ).join(" ");
  const source = [
    "TÍTULO PRINCIPAL\n- Primer componente\n- Segundo componente",
    longParagraph,
    "REGLA GENERAL. EXCEPCIÓN ESPECIAL cuando se cumple la condición documentada.",
    "CASO FINAL con aplicación concreta del principio compartido."
  ].join("\n\n");

  const fragments = segmentText("material-test", "lesson-test", source);
  assert.ok(fragments.length > 4, "El bloque extenso debe dividirse en fragmentos seguros.");
  assert.equal(
    normalizeForCoverage(fragments.map(fragment => fragment.text).join(" ")),
    normalizeForCoverage(source),
    "La segmentación no debe perder contenido."
  );
  assert.deepEqual(fragments.map(fragment => fragment.order), fragments.map((_, index) => index + 1));
  ok("La segmentación conserva todo el TXT y mantiene el orden.");

  const batches = buildFragmentBatches(fragments, { maxCharacters: 3_500, overlapFragments: 1 });
  assert.ok(batches.length > 1, "El documento denso debe producir más de un grupo.");
  assert.deepEqual(validateBatchCoverage(fragments, batches), []);
  ok("La agrupación cubre todos los fragmentos y admite contexto solapado.");

  const duplicateItems: KnowledgeItem[] = [
    {
      id: "a",
      type: "concept",
      title: "Conexión emocional",
      explanation: "Las historias facilitan una conexión emocional duradera.",
      importance: "high",
      sourceRefs: [fragments[0].id],
      scope: "general"
    },
    {
      id: "b",
      type: "concept",
      title: "Conexión emocional",
      explanation: "Las historias facilitan una conexión emocional duradera.",
      importance: "high",
      sourceRefs: [fragments[1].id],
      scope: "general"
    }
  ];
  const merged = mergeExactKnowledgeItems(duplicateItems, fragments.map(fragment => fragment.id));
  assert.equal(merged.length, 1);
  assert.equal(merged[0].sourceRefs?.length, 2);
  const stableA = assignStableKnowledgeItemIds("lesson-test", merged, fragments.map(fragment => fragment.id));
  const stableB = assignStableKnowledgeItemIds("lesson-test", merged, fragments.map(fragment => fragment.id));
  assert.deepEqual(stableA, stableB);
  ok("Los duplicados exactos se unen y los IDs finales son estables.");

  const nearDuplicates: KnowledgeItem[] = [
    {
      id: "near-a",
      type: "subconcept",
      title: "Publicidad informativa (Infomerciales)",
      explanation: "La publicidad informativa presenta las características principales del producto.",
      importance: "medium",
      sourceRefs: [fragments[0].id],
      scope: "general"
    },
    {
      id: "near-b",
      type: "concept",
      title: "Publicidad informativa",
      explanation: "La publicidad informativa presenta características y testimonios sin crear una conexión emocional profunda.",
      importance: "high",
      sourceRefs: [fragments[0].id, fragments[1].id],
      scope: "general"
    }
  ];
  const nearMerged = mergeExactKnowledgeItems(nearDuplicates, fragments.map(fragment => fragment.id));
  assert.equal(nearMerged.length, 1);
  assert.equal(nearMerged[0].importance, "high");
  assert.equal(nearMerged[0].sourceRefs?.length, 2);
  ok("Los títulos casi idénticos con la misma evidencia se consolidan sin perder la versión más completa.");

  const semanticDuplicates: KnowledgeItem[] = [
    {
      id: "semantic-a",
      type: "subconcept",
      title: "Componente del brief: Público objetivo",
      explanation: "Define a quién se dirige la campaña.",
      importance: "medium",
      sourceRefs: [fragments[0].id],
      scope: "general"
    },
    {
      id: "semantic-b",
      type: "concept",
      title: "Público objetivo",
      explanation: "Define con precisión a quién se dirige la campaña para orientar el mensaje y las decisiones creativas.",
      importance: "critical",
      sourceRefs: [fragments[1].id],
      scope: "general"
    }
  ];
  const semanticResult: KnowledgeConsolidationResult = {
    duplicateGroups: [{ canonicalAlias: "K001", duplicateAliases: ["K002"] }]
  };
  const semanticMerged = applyKnowledgeConsolidation(
    semanticDuplicates,
    semanticResult,
    new Map([["K001", "semantic-a"], ["K002", "semantic-b"]]),
    fragments.map(fragment => fragment.id)
  );
  assert.equal(semanticMerged.length, 1);
  assert.equal(semanticMerged[0].importance, "critical");
  assert.equal(semanticMerged[0].type, "concept");
  assert.equal(semanticMerged[0].explanation, semanticDuplicates[1].explanation);
  assert.equal(semanticMerged[0].sourceRefs?.length, 2);
  ok("La consolidación semántica conserva la explicación más completa y la mayor importancia.");

  const invalidErrors = validateAnalysis({
    title: "Título válido",
    subject: "Materia válida",
    summary: "Resumen suficientemente largo para esta validación.",
    knowledgeItems: [{
      id: "k1",
      type: "concept",
      title: "Referencia inventada",
      explanation: "Esta afirmación contiene una referencia que no pertenece al documento original.",
      importance: "high",
      sourceRefs: ["F999"],
      scope: "general"
    }]
  }, ["F001"]);
  assert.ok(invalidErrors.some(error => error.includes("inventada")));
  ok("Las referencias inventadas son rechazadas.");

  const failingGroup = fragments.slice(0, 12);
  assert.equal(failingGroup.length, 12);
  const groupIds = failingGroup.map(fragment => fragment.id);
  const calls: string[][] = [];
  const recovered: string[] = [];
  const validProvider = new QualityPipelineMockProvider();
  const adaptingProvider: AIProvider = {
    async analyze(text, instruction) {
      const ids = Array.from(text.matchAll(/\[FRAGMENT_ID: ([^\]]+)\]/g), match => match[1]);
      calls.push(ids);
      if (ids.length === 12) return JSON.stringify({ title: "" });
      if (ids.length === 6 && ids[0] === groupIds[0]) {
        throw new AIProviderRequestError("OpenRouter alcanzó el límite de salida.", undefined, true);
      }
      recovered.push(...ids);
      return validProvider.analyze(text, instruction);
    }
  };
  assert.equal((await extractLessonBatch(failingGroup, adaptingProvider, groupIds)).length, 3);
  assert.deepEqual(calls.map(ids => ids.length), [12, 6, 3, 3, 6]);
  assert.deepEqual(recovered, groupIds);
  let savedSteps: SavedAnalysisSteps = {};
  const signal = new AbortController().signal;
  const openCheckpoint = () => createLessonAnalysisCheckpoint(
    structuredClone(savedSteps), async steps => { savedSteps = structuredClone(steps); }, signal
  );
  // End after the first successful leaf. The next process must skip it and
  // both recorded splits while still validating and extracting the other leaves.
  let interrupt = true;
  const recoveredCalls: number[] = [];
  const restartableProvider: AIProvider = {
    async analyze(text, instruction) {
      const ids = Array.from(text.matchAll(/\[FRAGMENT_ID: ([^\]]+)\]/g), match => match[1]);
      recoveredCalls.push(ids.length);
      if (interrupt && ids[0] === groupIds[3]) throw new AIProviderRequestError("Se interrumpió la prueba.", 402);
      return adaptingProvider.analyze(text, instruction, {});
    }
  };
  await assert.rejects(extractLessonBatch(failingGroup, restartableProvider, groupIds, signal, openCheckpoint()));
  assert.deepEqual(recoveredCalls, [12, 6, 3, 3]);
  interrupt = false;
  recoveredCalls.length = 0;
  const resumed = await extractLessonBatch(failingGroup, restartableProvider, groupIds, signal, openCheckpoint());
  assert.equal(resumed.length, 3);
  assert.deepEqual(recoveredCalls, [3, 6]);
  ok("Al reiniciar se conservan el bloque validado y las divisiones mientras se retoma el primer bloque pendiente.");

  const auditContext = { title: "A", evidence: [{ id: "F001", order: 1 }] };
  assert.equal(await openCheckpoint().run("audit:0", auditContext, async () => "guardado"), "guardado");
  assert.equal(await openCheckpoint().run("audit:0", { evidence: [{ order: 1, id: "F001" }], title: "A" }, async () => {
    throw new Error("El orden de claves JSONB no debe repetir la auditoría.");
  }), "guardado");
  ok("El guardado reconoce el mismo contenido aunque PostgreSQL reordene las claves JSON.");

  let creditCalls = 0;
  await assert.rejects(extractLessonBatch(failingGroup, { async analyze() {
    creditCalls += 1;
    throw new AIProviderRequestError("No hay saldo.", 402);
  } }, groupIds), (error: unknown) => error instanceof AIProviderRequestError && error.status === 402);
  assert.equal(creditCalls, 1);
  const shortSource = fragments.slice(0, 1);
  const shortCalls: number[] = [];
  const conciseResult = await extractLessonBatch(shortSource, { async analyze(text, system) {
    shortCalls.push(system.length);
    if (system.length >= lessonAnalysisSystemInstruction.length / 2) {
      throw new AIProviderRequestError("La salida se cortó con la instrucción larga.", undefined, true, true);
    }
    return validProvider.analyze(text, system);
  } }, shortSource.map(fragment => fragment.id));
  assert.equal(conciseResult.length, 1);
  assert.equal(shortCalls.length, 1);
  ok("Con respuestas incompletas o cortadas se divide solo el bloque que falla. Se conserva todo el contexto y no se divide ante falta de saldo.");

  const provider = new QualityPipelineMockProvider();
  const auditedReferences = new Set<string>();
  let truncatedAudits = 0;
  const splitAuditProvider: AIProvider = {
    async analyze(text, instruction) {
      if (instruction === lessonOmissionAuditSystemInstruction) {
        const { sourceFragments } = JSON.parse(text.slice(text.indexOf("{"))) as {
          sourceFragments: Array<{ id: string }>;
        };
        if (sourceFragments.length > 2) {
          truncatedAudits += 1;
          throw new AIProviderRequestError("La respuesta de la auditoría se cortó.", undefined, false, true);
        }
        sourceFragments.forEach(fragment => auditedReferences.add(fragment.id));
      }
      return provider.analyze(text, instruction);
    }
  };
  const result = await analyzeLesson({
    lessonId: "lesson-test",
    fileName: "documento-denso.txt",
    textContent: source,
    validFragmentIds: fragments.map(fragment => fragment.id),
    sourceMaterials: [{ materialId: "material-test", fileName: "documento-denso.txt" }],
    sourceFragments: fragments
  }, splitAuditProvider);

  assert.ok(provider.extractionCalls > 1, "El motor debe leer documentos densos por grupos.");
  assert.equal(provider.consolidationCalls, 1, "El motor debe consolidar duplicados semánticos entre grupos.");
  assert.ok(provider.auditCalls > 1, "La auditoría debe revisar documentos densos por grupos.");
  assert.ok(truncatedAudits > 0, "El escenario debe provocar un corte en un grupo grande.");
  assert.equal(auditedReferences.size, fragments.length, "La división debe auditar todos los fragmentos.");
  assert.equal(result.knowledgeItems.filter(item => item.title.toLowerCase().includes("compartido")).length, 1);
  assert.ok(result.knowledgeItems.some(item => item.title === "Excepción especial"));
  assert.ok(result.knowledgeItems.every(item => item.id.startsWith("item-")));
  assert.ok(result.knowledgeItems.every(item => (item.sourceRefs || []).every(ref => fragments.some(fragment => fragment.id === ref))));
  assert.deepEqual(validateAnalysis(result, fragments.map(fragment => fragment.id)), []);
  ok("La extracción por grupos, consolidación, auditoría y traducción de referencias funcionan juntas.");

  const previouslyLearned = await consolidateLessonKnowledge({
    courseId: "course-test",
    lessonId: "lesson-initial",
    lessonKnowledgeItems: result.knowledgeItems.slice(0, 1)
  }, provider);
  const incoming = result.knowledgeItems.slice(1);
  const decided = new Set<string>();
  const combined = await consolidateLessonKnowledge({
    courseId: "course-test",
    lessonId: "lesson-test",
    lessonKnowledgeItems: incoming,
    existingCourseKnowledge: previouslyLearned.courseKnowledge
  }, {
    async analyze(text) {
      const { incomingKnowledgeItems, existingCourseKnowledgeItems } = JSON.parse(text.slice(text.indexOf("{"))) as {
        incomingKnowledgeItems: Array<{ id: string }>;
        existingCourseKnowledgeItems: Array<{ id: string }>;
      };
      const complete = incomingKnowledgeItems.length <= 4;
      const decisions = (complete ? incomingKnowledgeItems : incomingKnowledgeItems.slice(0, 1)).map(item => ({
        incomingItemId: item.id,
        action: "new",
        duplicateOfItemId: "",
        relations: item.id === incoming[0].id ? [{
          targetItemId: existingCourseKnowledgeItems[0].id,
          relationType: "extends"
        }] : []
      }));
      if (complete) decisions.forEach(decision => decided.add(decision.incomingItemId));
      return JSON.stringify({ decisions });
    }
  });
  assert.deepEqual(decided, new Set(incoming.map(item => item.id)));
  assert.equal(combined.courseKnowledge.items.length, result.knowledgeItems.length);
  assert.equal(combined.relations.length, 1);
  assert.equal(combined.relations[0].targetItemId, previouslyLearned.courseKnowledge.items[0].id);
  ok("Cada concepto obtiene una decisión válida aunque el proveedor omita decisiones en bloques grandes.");

  console.log("\nTodas las pruebas del motor documental pasaron.");
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
