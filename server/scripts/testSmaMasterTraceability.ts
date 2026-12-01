import assert from "node:assert/strict";
import { AIProviderRequestError } from "../knowledge/aiProviderRuntime";
import { AIProvider } from "../knowledge/lessonAnalyzer";
import { generateSmaUnitKnowledgeMaster } from "../sma/masterGenerator";
import { SmaSourceBundle } from "../sma/sourceBundle";

const source = {
  course: { id: "course", title: "Curso", description: "", createdAt: new Date(0).toISOString() },
  unit: { id: "unit", courseId: "course", title: "Unidad", order: 1 },
  lessons: [
    { id: "lesson-a", unitId: "unit", title: "Lección A", order: 1, summary: "", knowledgeItems: [] },
    { id: "lesson-b", unitId: "unit", title: "Lección B", order: 2, summary: "", knowledgeItems: [] },
    { id: "lesson-c", unitId: "unit", title: "Lección C", order: 3, summary: "", knowledgeItems: [] }
  ],
  materials: [],
  fragments: [
    { id: "fragment-a", materialId: "material-a", lessonId: "lesson-a", order: 1, text: "Evidencia A" },
    { id: "fragment-b", materialId: "material-b", lessonId: "lesson-b", order: 1, text: "Evidencia B" },
    { id: "fragment-c", materialId: "material-c", lessonId: "lesson-c", order: 1, text: "Evidencia C" }
  ],
  guidanceKnowledgeItems: [],
  relations: [],
  sourceFingerprint: "fingerprint",
  lessonAliases: new Map([["lesson-a", "L001"], ["lesson-b", "L002"], ["lesson-c", "L003"]]),
  fragmentAliases: new Map([["fragment-a", "F001"], ["fragment-b", "F002"], ["fragment-c", "F003"]]),
  knowledgeAliases: new Map(),
  relationAliases: new Map()
} as unknown as SmaSourceBundle;

const provider: AIProvider = {
  analyze: async (textContent, _systemInstruction, schema) => {
    if (schema?.properties?.concepts) {
      if (textContent.includes("LECCIÓN L001")) return JSON.stringify({ concepts: [{ name: "Concepto A", importance: "critical", definition: "Definición A", application: "Aplicación A", sourceFragmentAliases: ["f1"] }] });
      if (textContent.includes("LECCIÓN L002")) return JSON.stringify({ concepts: [{ name: "Concepto B", importance: "high", definition: "Definición B", application: "Aplicación B", sourceFragmentAliases: ["F002"] }] });
      return JSON.stringify({ concepts: [{ name: "Concepto C", importance: "medium", definition: "Definición C", application: "Aplicación C", sourceFragmentAliases: ["f003"] }] });
    }
    return JSON.stringify({
      bridges: [
        { conceptAId: "C001", conceptBId: "C002", description: "A permite aplicar B." },
        { conceptAId: "C002", conceptBId: "C002", description: "No es un puente real." },
        { conceptAId: "C002", conceptBId: "C003", description: "B conduce al resultado C." }
      ],
      antipatterns: [{ name: "Error", erroneousBelief: "Creencia errónea", technicalReality: "Realidad", evaluationUse: "Evaluación", conceptIds: ["C001"] }],
      rubric: {
        expert: { label: "Experto", description: "Integra todo." },
        competent: { label: "Competente", description: "Aplica lo esencial." },
        insufficient: { label: "Insuficiente", description: "No demuestra comprensión." }
      },
      transferContexts: [
        { label: "Salud", description: "Caso de salud.", suitabilityReason: "Permite aplicar." },
        { label: "Educación", description: "Caso educativo.", suitabilityReason: "Permite decidir." },
        { label: "Deporte", description: "Caso deportivo.", suitabilityReason: "Permite comprobar." }
      ]
    });
  }
};

const master = await generateSmaUnitKnowledgeMaster(source, 1, { provider });
assert.deepEqual(master.concepts.map(concept => concept.lessonIds), [["lesson-a"], ["lesson-b"], ["lesson-c"]]);
assert.deepEqual(master.concepts.map(concept => concept.sourceFragmentIds), [["fragment-a"], ["fragment-b"], ["fragment-c"]]);
assert.deepEqual(master.bridges.map(bridge => bridge.id), ["B001", "B002"]);
assert.deepEqual(master.bridges.map(bridge => bridge.lessonIds), [["lesson-a", "lesson-b"], ["lesson-b", "lesson-c"]]);

const stages: string[] = [];
const recovered = await generateSmaUnitKnowledgeMaster({ ...source, sourceFingerprint: "truncated-unit" }, 1, {
  provider: { async analyze(text, system, schema, signal) {
    if (schema.properties.concepts) {
      stages.push("lesson");
      return provider.analyze(text, system, schema, signal);
    }
    const fields = schema.required as string[];
    if (fields.length === 4) {
      stages.push("integration");
      throw new AIProviderRequestError("Salida cortada", undefined, true, true);
    }
    stages.push(fields.includes("bridges") ? "bridges" : "assessment");
    const full = JSON.parse(await provider.analyze(text, system, schema, signal));
    return JSON.stringify(Object.fromEntries(fields.map(field => [field, full[field]])));
  } }
});
assert.deepEqual(stages, ["lesson", "lesson", "lesson", "integration", "bridges", "assessment"]);
assert.deepEqual(recovered.concepts, master.concepts);
assert.deepEqual(recovered.bridges, master.bridges);
assert.deepEqual(recovered.transferContexts, master.transferContexts);

const additionalFragments = [4, 5, 6].map(index => ({
  id: `fragment-${index}`, materialId: "material-a", lessonId: "lesson-a", order: index, text: `Evidencia ${index}`
}));
const denseSource: SmaSourceBundle = {
  ...source, sourceFingerprint: "dense-lesson",
  fragments: [...source.fragments, ...additionalFragments],
  fragmentAliases: new Map([...source.fragmentAliases, ...additionalFragments.map((fragment, index) =>
    [fragment.id, `F00${index + 4}`] as [string, string])])
};
let lessonCuts = 0;
const denseMaster = await generateSmaUnitKnowledgeMaster(denseSource, 1, {
  provider: { async analyze(text, system, schema, signal) {
    const aliases = [...text.matchAll(/^(F\d+):/gm)].map(match => match[1]);
    if (!schema.properties.concepts) {
      const integration = JSON.parse(await provider.analyze(text, system, schema, signal));
      return JSON.stringify({ ...integration, bridges: [
        { conceptAId: "C001", conceptBId: "C005", description: "El primer concepto permite aplicar el de la segunda lección." }
      ] });
    }
    if (!text.includes("LECCIÓN L001")) {
      return provider.analyze(text, system, schema, signal);
    }
    if (aliases.length > 2) {
      lessonCuts += 1;
      throw new AIProviderRequestError("La salida de esta lección se cortó.", undefined, true, true);
    }
    return JSON.stringify({ concepts: aliases.map(alias => ({
      name: `Concepto ${alias}`, importance: "high", definition: `Definición ${alias}`,
      application: `Aplicación ${alias}`, sourceFragmentAliases: [alias]
    })) });
  } }
});
assert.equal(lessonCuts, 1);
assert.deepEqual(new Set(denseMaster.concepts.flatMap(concept => concept.sourceFragmentIds)),
  new Set(denseSource.fragments.map(fragment => fragment.id)));

console.log("OK: LumoStudy controla las referencias de lecciones y descarta conexiones que no son puentes reales.");
