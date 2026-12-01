import dotenv from "dotenv";
import { OpenRouterAIProvider } from "../knowledge/lessonAnalyzer";
import { diagnoseSmaEvaluationFailure } from "../sma/evaluationDiagnostics";
import { evaluateInteractionWithAdaptiveCoverage } from "../sma/adaptiveEvaluationAdapter";
import type { SmaExamInteraction, SmaRubricCriterion, SmaUnitKnowledgeMaster } from "../../src/smaExamTypes";
import { simulationCases, type SimulationCase, type SimulationVariant } from "./smaEvaluatorSimulationFixtures";

dotenv.config({ path: ".env.local" });

const master: SmaUnitKnowledgeMaster = {
  id: "simulation-master",
  courseId: "storytelling-simulation",
  unitId: "storytelling-unit",
  version: 1,
  generatorVersion: "simulation",
  provider: "simulation",
  model: "simulation",
  sourceFingerprint: "simulation",
  status: "ready",
  generatedAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString(),
  includedLessonIds: ["story-lesson-1", "story-lesson-2", "story-lesson-3"],
  concepts: [
    {
      id: "story-datos-relato",
      name: "Datos convertidos en relato",
      importance: "high",
      definition: "Los datos aislados se olvidan con facilidad; un relato les da contexto y significado.",
      application: "Convertir información fría en una situación humana que se recuerde y motive una acción.",
      lessonIds: ["story-lesson-1"],
      sourceFragmentIds: []
    },
    {
      id: "story-estructura-transformacion",
      name: "Estructura y transformación",
      importance: "high",
      definition: "Una narración presenta una situación, un conflicto y un cambio visible.",
      application: "Organizar el caso para que el protagonista atraviese una dificultad y termine transformado.",
      lessonIds: ["story-lesson-2"],
      sourceFragmentIds: []
    },
    {
      id: "story-promesa-experiencia",
      name: "Promesa y experiencia",
      importance: "high",
      definition: "La promesa de una historia debe cumplirse en la experiencia de quien la recibe.",
      application: "Alinear lo que se anuncia con lo que la persona realmente vive al usar un producto o servicio.",
      lessonIds: ["story-lesson-2"],
      sourceFragmentIds: []
    },
    {
      id: "story-practica",
      name: "Práctica deliberada",
      importance: "high",
      definition: "La práctica intencional mejora una habilidad mediante repetición consciente y revisión.",
      application: "Ensayar una narración, observar su efecto y ajustar la forma de contarla.",
      lessonIds: ["story-lesson-3"],
      sourceFragmentIds: []
    },
    {
      id: "story-resultado-autenticidad",
      name: "Resultado y autenticidad",
      importance: "high",
      definition: "Una historia auténtica conecta con las personas y produce un resultado observable.",
      application: "Relacionar una experiencia real con una reacción o acción que pueda comprobarse.",
      lessonIds: ["story-lesson-3"],
      sourceFragmentIds: []
    }
  ],
  bridges: [
    {
      id: "story-datos-a-historia",
      conceptAId: "story-datos-relato",
      conceptBId: "story-estructura-transformacion",
      description: "El contexto humano y la estructura convierten información aislada en una historia recordable.",
      lessonIds: ["story-lesson-1", "story-lesson-2"],
      sourceFragmentIds: []
    },
    {
      id: "story-promesa-a-experiencia",
      conceptAId: "story-promesa-experiencia",
      conceptBId: "story-estructura-transformacion",
      description: "La estructura debe hacer que la experiencia cumpla la promesa anunciada.",
      lessonIds: ["story-lesson-2"],
      sourceFragmentIds: []
    },
    {
      id: "story-practica-a-resultado",
      conceptAId: "story-practica",
      conceptBId: "story-resultado-autenticidad",
      description: "La práctica intencional permite mejorar una historia auténtica y comprobar su resultado.",
      lessonIds: ["story-lesson-3"],
      sourceFragmentIds: []
    }
  ],
  antipatterns: [],
  rubric: {
    expert: { label: "Experto", description: "Aplica y conecta los conocimientos con precisión.", minimumScore: 0.8 },
    competent: { label: "Competente", description: "Aplica la mayor parte de los conocimientos.", minimumScore: 0.6 },
    insufficient: { label: "Insuficiente", description: "No demuestra comprensión suficiente.", minimumScore: 0 }
  },
  transferContexts: [],
  coverage: {
    requiredConceptIds: simulationCases.flatMap(item => item.question.coverageItemIds),
    supportingConceptIds: [],
    includedLessonIds: ["story-lesson-1", "story-lesson-2", "story-lesson-3"]
  },
  isCurrent: true
};

function toInteraction(simulation: SimulationCase): SmaExamInteraction {
  const question = simulation.question;
  const rubric: SmaRubricCriterion[] = question.criteria.map(criterion => ({
    id: criterion.id,
    label: criterion.label,
    description: criterion.description,
    weight: criterion.weight,
    coverageItemIds: [...criterion.coverageItemIds],
    coverageBridgeIds: [...(criterion.coverageBridgeIds || [])]
  }));
  return {
    id: question.id,
    packageId: "simulation-package",
    position: Number(question.id.replace(/\D+/g, "")) || 1,
    interactionType: "chat",
    prompt: question.prompt,
    responseInstruction: "Responde con tus propias palabras y justifica tu decisión con una evidencia del caso.",
    scenarioKey: question.scenarioKey,
    methodId: "sma1-open-case",
    methodVersion: "simulation",
    coverageItemIds: [...question.coverageItemIds],
    coverageBridgeIds: [...(question.coverageBridgeIds || [])],
    requiredLessonIds: ["story-lesson-1", "story-lesson-2", "story-lesson-3"],
    sourceFragmentIds: [],
    rubric,
    referenceAnswerOutline: [
      `blueprintId:${question.id}`,
      `coverageBridgeIds:${(question.coverageBridgeIds || []).join(",")}`,
      ...question.coverageItemIds.map(id => `conceptId:${id}`)
    ]
  };
}

function evaluatorInstruction(): string {
  return "Eres el evaluador del Sistema SMA. Usa solo el material, el caso, la rúbrica y la respuesta. Comprueba cada criterio por separado. No premies longitud, palabras sueltas ni sentido común genérico. Una respuesta parcial tiene evidencia válida pero incompleta; una incorrecta no demuestra el conocimiento solicitado. Acepta palabras distintas si conservan la relación conceptual correcta.";
}

type ProviderCase = {
  name: string;
  provider: OpenRouterAIProvider;
};

const providers: ProviderCase[] = [{ name: "OpenRouter", provider: new OpenRouterAIProvider() }];

const selectedCases = process.env.SMA_TEST_CASE
  ? simulationCases.filter(item => item.question.id === process.env.SMA_TEST_CASE)
  : simulationCases;
const selectedVariants = process.env.SMA_TEST_VARIANT
  ? [process.env.SMA_TEST_VARIANT as SimulationVariant]
  : ["complete", "partial", "incorrect"] as SimulationVariant[];

function expectedBand(variant: SimulationVariant, score: number, verdict: string): "OK" | "REVISAR" {
  if (variant === "complete") return score >= 0.65 && verdict !== "incorrect" && verdict !== "insufficient" ? "OK" : "REVISAR";
  if (variant === "partial") return score > 0 && score < 1 && verdict !== "incorrect" ? "OK" : "REVISAR";
  return score <= 0.4 && verdict !== "complete" ? "OK" : "REVISAR";
}

async function runProvider(providerCase: ProviderCase): Promise<void> {
  console.log(`\n=== ${providerCase.name} ===`);
  for (const simulation of selectedCases) {
    const interaction = toInteraction(simulation);
    for (const variant of selectedVariants) {
      const startedAt = Date.now();
      try {
        const result = await evaluateInteractionWithAdaptiveCoverage({
          master,
          interaction,
          responseText: simulation.responses[variant],
          provider: providerCase.provider,
          methodName: "Método del Caso Integrado",
          evaluatorInstruction: evaluatorInstruction()
        });
        const band = expectedBand(variant, result.score, result.verdict);
        const criteria = band === "REVISAR"
          ? ` | criterios=${result.criterionEvaluations.map(item => `${item.criterionId}:${item.status}`).join(",")}`
          : "";
        console.log(`${simulation.question.id} | ${variant} | ${result.verdict} | ${result.score} | ${band} | ${Date.now() - startedAt}ms${criteria}`);
      } catch (error) {
        const diagnostic = diagnoseSmaEvaluationFailure(error);
        const status = diagnostic.status ? ` estado ${diagnostic.status}` : "";
        console.log(`${simulation.question.id} | ${variant} | ERROR | ${diagnostic.category}${status} | NO reintento`);
      }
    }
  }
}

for (const providerCase of providers) {
  await runProvider(providerCase);
}

console.log(`\nFIN: prueba controlada de ${providers.map(item => item.name).join(" y ")}; no se escribió en LumoStudy.`);
