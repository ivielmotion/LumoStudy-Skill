import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { Type } from "../knowledge/aiJsonSchema";
import { getAIProvider } from "../knowledge/lessonAnalyzer";

dotenv.config({ path: path.resolve(process.cwd(), ".env.local"), quiet: true });

const evaluationSchema = {
  type: Type.OBJECT,
  properties: {
    referenceCoverageScore: { type: Type.INTEGER },
    sourceFidelityScore: { type: Type.INTEGER },
    notebookSimilarityScore: { type: Type.INTEGER },
    criticalMissingPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
    minorMissingPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
    unsupportedGeneratedItemIds: { type: Type.ARRAY, items: { type: Type.STRING } },
    duplicateGroups: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          itemIds: { type: Type.ARRAY, items: { type: Type.STRING } },
          reason: { type: Type.STRING }
        },
        required: ["itemIds", "reason"]
      }
    },
    strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
    verdict: { type: Type.STRING, enum: ["pass", "needs_improvement"] }
  },
  required: [
    "referenceCoverageScore",
    "sourceFidelityScore",
    "notebookSimilarityScore",
    "criticalMissingPoints",
    "minorMissingPoints",
    "unsupportedGeneratedItemIds",
    "duplicateGroups",
    "strengths",
    "verdict"
  ]
};

const systemInstruction = `Eres un evaluador independiente y estricto de calidad pedagógica documental.

Compara tres elementos: el TXT fuente, la guía de NotebookLM usada como referencia y los KnowledgeItems generados por LumoStudy.

Evalúa contenido, no formato visual ni coincidencia literal de palabras. La autoevaluación y su clave de respuestas en NotebookLM no deben exigirse como KnowledgeItems, porque LumoStudy genera actividades por separado. Sí debes exigir todos los conceptos, definiciones, principios, reglas, procesos, términos, comparaciones, ejemplos y casos importantes que la referencia recuperó y que estén respaldados por el TXT.

NotebookLM es una referencia, no una autoridad absoluta: no penalices a LumoStudy por omitir algo que no esté respaldado por el TXT. Penaliza cualquier KnowledgeItem inventado o que contradiga el TXT.

Puntajes de 0 a 100:
- referenceCoverageScore: cobertura de puntos pedagógicos válidos presentes en la referencia.
- sourceFidelityScore: fidelidad de los KnowledgeItems al TXT.
- notebookSimilarityScore: semejanza de profundidad, variedad y utilidad pedagógica.

Usa verdict pass solamente si:
- referenceCoverageScore >= 90;
- sourceFidelityScore >= 95;
- notebookSimilarityScore >= 90;
- criticalMissingPoints está vacío;
- unsupportedGeneratedItemIds está vacío;
- no existen duplicados claros que perjudiquen el aprendizaje.

No seas complaciente. Devuelve exclusivamente el JSON del esquema.`;

async function main(): Promise<void> {
  const [courseId, sourceArg, notebookArg] = process.argv.slice(2);
  if (!courseId || !sourceArg || !notebookArg) {
    throw new Error("Uso: evaluateLessonAgainstNotebook <courseId> <source.txt> <notebook.txt>");
  }

  const hierarchyResponse = await fetch(`http://localhost:3000/api/courses/${courseId}/hierarchy`);
  if (!hierarchyResponse.ok) throw new Error(`No se pudo leer el curso: ${hierarchyResponse.status}`);
  const hierarchy: any = await hierarchyResponse.json();
  const lesson = hierarchy.units?.[0]?.lessons?.[0];
  if (!lesson) throw new Error("El curso no contiene una primera lección.");

  const source = fs.readFileSync(path.resolve(process.cwd(), sourceArg), "utf8");
  const notebook = fs.readFileSync(path.resolve(process.cwd(), notebookArg), "utf8");
  const generatedItems = (lesson.knowledgeItems || []).map((item: any) => ({
    id: item.id,
    type: item.type,
    title: item.title,
    explanation: item.explanation,
    importance: item.importance,
    scope: item.scope
  }));

  const payload = JSON.stringify({
    sourceText: source,
    notebookReference: notebook,
    generatedKnowledgeItems: generatedItems
  });
  const raw = await getAIProvider().analyze(payload, systemInstruction, evaluationSchema);
  const parsed = JSON.parse(raw);
  console.log(JSON.stringify({
    courseId,
    lessonId: lesson.id,
    generatedKnowledgeCount: generatedItems.length,
    evaluation: parsed
  }, null, 2));
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
