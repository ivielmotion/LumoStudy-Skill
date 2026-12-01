import dotenv from "dotenv";
import fs from "node:fs";
import path from "node:path";
import { getActiveModel, getActiveProvider } from "../knowledge/modelConfig";
import { getAIProvider } from "../knowledge/lessonAnalyzer";
import { getCourseRepository } from "../persistence/persistenceGateway";
import { createSmaRegistry, prepareSmaExamPackage } from "../sma/runtime";
import { loadSmaSourceBundle } from "../sma/sourceBundle";
import { SmaMasterRepository } from "../sma/masterRepository";
import { toPublicSmaPackage } from "../sma/repository";
import { createSmaAsrClient } from "../sma/asrClient";

dotenv.config({ path: path.resolve(process.cwd(), ".env.local"), quiet: true });

const courseId = process.argv[2] || "course-4a56fcda-6c7b-4196-bddb-8a5a0cddd553";
const unitId = process.argv[3] || "unit-2b971950-1a8d-4c87-9b74-9137e39a1dbb";
process.env.LUMOSTUDY_PERSISTENCE_MODE = "supabase";

const repo = getCourseRepository();
const source = await loadSmaSourceBundle(repo, courseId, unitId);
const provider = getAIProvider();
const master = await new SmaMasterRepository(createSmaAsrClient()).getCurrent(courseId, unitId);
if (!master) throw new Error("No existe un Documento Maestro guardado para la unidad de validación.");
const registry = createSmaRegistry({ provider });
const samples: Array<Record<string, unknown>> = [];

for (const version of [1, 2, 3]) {
  try {
    const examPackage = await prepareSmaExamPackage(master, registry, version, [], version === 1 ? [] : samples.flatMap(sample => Array.isArray(sample.scenarioKeys) ? sample.scenarioKeys.map(String) : []), undefined, source);
    const publicPackage = toPublicSmaPackage(examPackage, "Examen SMA");
    const privateFields = ["referenceAnswerOutline", "rubric", "conceptIds", "blueprintId", "correctChoiceId"];
    for (const interaction of publicPackage.interactions) {
      const serializedInteraction = JSON.stringify(interaction);
      if (privateFields.some(field => serializedInteraction.includes(field))) {
        throw new Error("Una interacción pública expone información privada de SMA.");
      }
    }
    samples.push({
      version,
      status: "ready",
      methodId: examPackage.methodId,
      methodVersion: examPackage.methodVersion,
      generatorId: examPackage.plan.blocks[0]?.generatorId,
      generatorVersion: examPackage.plan.blocks[0]?.generatorVersion,
      scenarioKeys: examPackage.scenarioKeys,
      blueprintIds: examPackage.plan.blocks[0]?.blueprints?.map(blueprint => blueprint.id) || [],
      targetConceptIds: examPackage.plan.blocks[0]?.blueprints?.flatMap(blueprint => blueprint.targetConceptIds) || [],
      publicQuestions: publicPackage.interactions.map(interaction => ({
        title: interaction.title || "",
        stimulus: interaction.stimulus || "",
        prompt: interaction.prompt,
        choices: interaction.choices || [],
        responseInstruction: interaction.responseInstruction || ""
      })),
      publicResponseInstruction: publicPackage.interactions[0]?.responseInstruction || "",
      publicInteractionKeys: Object.keys(publicPackage.interactions[0] || {})
    });
    console.log(`MUESTRA ${version}: OK`);
    publicPackage.interactions.forEach((interaction, index) => console.log(`PREGUNTA ${version}.${index + 1}: ${interaction.prompt}`));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    samples.push({ version, status: "error", error: message });
    console.error(`MUESTRA ${version}: ERROR: ${message}`);
  }
}

const report = [
  "# Validación real de SMA1 + MIL",
  "",
  `- Curso: ${source.course.title}`,
  `- Unidad: ${source.unit.title}`,
  `- Lecciones originales usadas: ${source.lessons.length}`,
  `- Materiales originales usados: ${source.materials.length}`,
  `- Fragmentos de trazabilidad: ${source.fragments.length}`,
  `- Huella de fuentes: ${source.sourceFingerprint}`,
  `- Documento Maestro guardado: versión ${master.version}; generador ${master.generatorVersion}; conceptos ${master.concepts.length}; puentes ${master.bridges.length}; antipatrones ${master.antipatterns.length}`,
  `- Proveedor/modelo: ${getActiveProvider()} / ${getActiveModel()}`,
  "- Escritura remota: no realizada; esta validación solo leyó el curso y generó resultados en memoria.",
  "",
  "## Muestras",
  "",
  ...samples.flatMap(sample => [
    `### Muestra ${sample.version} — ${sample.status}`,
    "",
    `- Método: ${sample.methodId || "no generado"} ${sample.methodVersion || ""}`,
    `- Generador: ${sample.generatorId || "no generado"} ${sample.generatorVersion || ""}`,
    `- Contextos: ${Array.isArray(sample.scenarioKeys) ? sample.scenarioKeys.join(", ") : ""}`,
    `- Fichas: ${Array.isArray(sample.blueprintIds) ? sample.blueprintIds.join(", ") : ""}`,
    `- Objetivos privados cubiertos: ${Array.isArray(sample.targetConceptIds) ? [...new Set(sample.targetConceptIds.map(String))].join(", ") : ""}`,
    sample.status === "ready" ? `- Preguntas visibles: ${Array.isArray(sample.publicQuestions) ? sample.publicQuestions.map((question: any, index: number) => `${index + 1}) ${question.title}: ${question.stimulus} ${question.prompt} ${question.choices.map((choice: any) => `${choice.label}: ${choice.text}`).join(" | ")}`).join(" | ") : ""}` : `- Error controlado: ${sample.error}`,
    sample.status === "ready" ? `- Instrucción visible: ${sample.publicResponseInstruction}` : "",
    sample.status === "ready" ? `- Campos públicos comprobados: ${Array.isArray(sample.publicInteractionKeys) ? sample.publicInteractionKeys.join(", ") : ""}` : "",
    ""
  ]),
  "## Veredicto",
  "",
  samples.every(sample => sample.status === "ready")
    ? "Las tres muestras fueron generadas y pasaron las barreras automáticas de MIL. La calidad pedagógica final todavía requiere revisión humana de estas redacciones y validación de persistencia en la aplicación PC."
    : "Una o más muestras fueron rechazadas o fallaron. El sistema no las entregó como pregunta válida; se debe corregir la causa antes de publicar SMA1."
].join("\n");

const reportPath = path.resolve(process.cwd(), "docs", "validaciones-sma1", "VALIDACION_REAL_SMA1_MIL.md");
fs.mkdirSync(path.dirname(reportPath), { recursive: true });
fs.writeFileSync(reportPath, report, "utf8");
console.log(`REPORTE: ${reportPath}`);
if (!samples.every(sample => sample.status === "ready")) process.exitCode = 1;
