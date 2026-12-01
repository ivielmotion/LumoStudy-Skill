import assert from "node:assert/strict";
import { SmaQuestionBlueprint, SmaUnitKnowledgeMaster } from "../../src/smaExamTypes";
import { AIProvider } from "../knowledge/lessonAnalyzer";
import { buildWordNgramHashes } from "../sma/textFingerprint";
import { generateMilQuestions } from "../sma/mil/milGenerator";
import { validateMilGeneration } from "../sma/mil/milQualityRules";

const sourceText = "Frase privada de la fuente que nunca debe copiarse literalmente en una pregunta del examen profesional.";
const blueprint: SmaQuestionBlueprint = {
  id: "sma1-mil-2-1",
  methodId: "integrated_case",
  generatorId: "mil",
  targetConceptIds: ["C1", "C2"],
  targetBridgeIds: ["B1"],
  cognitiveTask: "diagnose_decide_justify",
  transferContextKey: "salud",
  sourceFragmentIds: ["F1"],
  forbiddenPatterns: ["copiar ejemplos", "resolver solo con sentido común"]
};

const master: SmaUnitKnowledgeMaster = {
  id: "master-mil-test",
  courseId: "course-mil-test",
  unitId: "unit-mil-test",
  version: 2,
  generatorVersion: "test",
  provider: "test",
  model: "test",
  sourceFingerprint: "fingerprint-mil-test",
  status: "ready",
  generatedAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString(),
  includedLessonIds: ["L1", "L2"],
  concepts: [
    { id: "C1", name: "Interpretación de señales", importance: "critical", definition: "Interpreta la evidencia antes de actuar.", application: "Permite distinguir una señal aislada de un patrón.", lessonIds: ["L1"], sourceFragmentIds: ["F1"] },
    { id: "C2", name: "Decisión fundamentada", importance: "high", definition: "Elige una acción coherente con la evidencia.", application: "Convierte el análisis en una intervención comprobable.", lessonIds: ["L2"], sourceFragmentIds: ["F1"] }
  ],
  bridges: [{ id: "B1", conceptAId: "C1", conceptBId: "C2", description: "La lectura de varias señales debe orientar la acción y su comprobación.", lessonIds: ["L1", "L2"], sourceFragmentIds: ["F1"] }],
  antipatterns: [{ id: "A1", name: "Acción apresurada", erroneousBelief: "Una señal basta para actuar.", technicalReality: "La decisión debe contrastar señales y comprobar el efecto.", evaluationUse: "Mostrar una intervención rápida que ignora la evidencia.", conceptIds: ["C1", "C2"], sourceFragmentIds: ["F1"] }],
  rubric: {
    expert: { label: "Experto", description: "Integra la interpretación y la decisión.", minimumScore: 85 },
    competent: { label: "Competente", description: "Aplica una conexión suficiente.", minimumScore: 70 },
    insufficient: { label: "Insuficiente", description: "Responde de forma genérica.", minimumScore: 0 }
  },
  transferContexts: [
    { key: "salud", label: "Salud comunitaria", description: "Una intervención preventiva local.", suitabilityReason: "Exige interpretar señales y decidir." },
    { key: "deporte", label: "Deporte", description: "Una decisión táctica con seguimiento.", suitabilityReason: "Permite comprobar consecuencias." },
    { key: "educacion", label: "Educación", description: "Una intervención en el aula.", suitabilityReason: "Permite transferir el criterio." }
  ],
  coverage: { requiredConceptIds: ["C1", "C2"], supportingConceptIds: [], includedLessonIds: ["L1", "L2"] },
  sourceFragmentOverlapHashes: { F1: buildWordNgramHashes(sourceText) },
  isCurrent: true
};

const validResult = {
  interactions: [{
    blueprintId: blueprint.id,
    position: 1,
    title: "El ajuste de la ruta",
    stimulus: "Durante una jornada de reparto, una coordinadora recibe señales contradictorias sobre dos rutas retrasadas. Debe elegir un ajuste para el resto del día y comprobar después si mejora las entregas.",
    scenarioKey: "salud",
    choices: [
      { id: "A", label: "Opción A", text: "Contar un caso del taller con sus protagonistas, dificultad y meta de seguridad." },
      { id: "B", label: "Opción B", text: "Mostrar los incidentes y retrasos en un tablero visible para el equipo." },
      { id: "C", label: "Opción C", text: "Entregar el manual de seguridad actualizado para su lectura individual." }
    ],
    choiceActions: [
      { id: "A", actions: ["Contar un caso del taller con sus protagonistas, dificultad y meta de seguridad."] },
      { id: "B", actions: ["Mostrar los incidentes y retrasos en un tablero visible para el equipo."] },
      { id: "C", actions: ["Entregar el manual de seguridad actualizado para su lectura individual."] }
    ],
    correctChoiceId: "A",
    prompt: "¿Qué opción responde mejor al caso y qué evidencia respalda tu decisión?",
    conceptIds: ["C1", "C2"],
    rubric: [
      { id: "r1", label: "Elección", description: "Selecciona la alternativa sustentada.", weight: 0.5 },
      { id: "r2", label: "Justificación", description: "Explica la relación entre la evidencia y la acción.", weight: 0.5 }
    ],
    referenceAnswerOutline: [blueprint.id, "C1: contrasta las señales.", "C2: decide y comprueba el efecto."]
  }]
};

let capturedInput = "";
let calls = 0;
const validProvider: AIProvider = {
  analyze: async (content) => {
    calls += 1;
    capturedInput = content;
    return JSON.stringify(validResult);
  }
};

const generated = await generateMilQuestions(master, [blueprint], { provider: validProvider });
assert.equal(generated.interactions[0].blueprintId, blueprint.id);
assert.equal(generated.interactions[0].choices.length, 3);
assert.ok(generated.interactions[0].choices.every(choice => !choice.text.includes(";")), "MIL debe presentar cada opción como una decisión única");
assert.ok(generated.interactions[0].choices.every(choice => choice.text.length < 180), "MIL no debe convertir las opciones en párrafos largos");
assert.equal(calls, 1, "MIL debe hacer una sola llamada de generación");
assert.ok(capturedInput.includes("Interpretación de señales"), "MIL debe recibir el maestro seleccionado");
assert.ok(!capturedInput.includes(sourceText), "MIL no debe recibir el TXT original completo");
assert.deepEqual(validateMilGeneration(validResult, master, [blueprint]), []);

const cueProvider: AIProvider = {
  analyze: async () => JSON.stringify({
    ...validResult,
    interactions: [{
      ...validResult.interactions[0],
      choiceActions: validResult.interactions[0].choiceActions.map(choice => {
        if (choice.id === "B") return { ...choice, actions: ["Mostrar solo los incidentes y retrasos en un tablero visible para el equipo."] };
        if (choice.id === "C") return { ...choice, actions: ["Entregar únicamente el manual de seguridad actualizado para su lectura individual."] };
        return choice;
      })
    }]
  })
};
const neutralizedCue = await generateMilQuestions(master, [blueprint], { provider: cueProvider });
assert.ok(neutralizedCue.interactions[0].choices.some(choice => choice.text.includes("principalmente")), "El motor debe neutralizar pistas obvias sin repetir la llamada de IA");
assert.ok(neutralizedCue.interactions[0].choices.every(choice => !/\bsolo\b/i.test(choice.text)), "Una pista obvia no debe llegar al examen visible");
assert.ok(neutralizedCue.interactions[0].choices.every(choice => !/únicamente/i.test(choice.text)), "Una pista acentuada tampoco debe llegar al examen visible");

let candidatePoolCalls = 0;
const candidatePoolProvider: AIProvider = {
  analyze: async () => {
    candidatePoolCalls += 1;
    return JSON.stringify({
      interactions: [
        {
          ...validResult.interactions[0],
          stimulus: "En una presentación ante un comité, el equipo debe elegir entre mostrar datos y tablas de métricas o contar una historia emocional para convencer a los clientes. La decisión tendrá consecuencias sobre la confianza del proyecto y debe justificarse con cuidado."
        },
        {
          ...validResult.interactions[0],
          title: "La decisión durante el reparto",
          stimulus: "Durante una jornada de reparto, una coordinadora recibe señales contradictorias sobre dos rutas retrasadas. Debe elegir un ajuste para el resto del día y comprobar después si mejora las entregas.",
          position: 99,
          scenarioKey: "clave-inventada",
          conceptIds: ["C1"],
          referenceAnswerOutline: []
        }
      ]
    });
  }
};
const selectedFromPool = await generateMilQuestions(master, [blueprint], { provider: candidatePoolProvider });
assert.equal(selectedFromPool.interactions.length, 1, "SMA debe conservar una sola candidata por ficha");
assert.equal(selectedFromPool.interactions[0].title, "La decisión durante el reparto", "SMA debe descartar la candidata inválida y escoger la válida");
assert.equal(selectedFromPool.interactions[0].position, 1, "El motor debe controlar la posición");
assert.equal(selectedFromPool.interactions[0].scenarioKey, blueprint.transferContextKey, "El motor debe controlar el contexto interno");
assert.deepEqual(selectedFromPool.interactions[0].conceptIds, blueprint.targetConceptIds, "El motor debe controlar la cobertura");
assert.ok(selectedFromPool.interactions[0].referenceAnswerOutline.includes(blueprint.id), "El motor debe construir la referencia privada");
assert.equal(candidatePoolCalls, 1, "La selección de candidatas debe resolverse con una sola llamada de IA");

function expectRejected(label: string, value: unknown): void {
  const errors = validateMilGeneration(value, master, [blueprint]);
  assert.ok(errors.length > 0, `${label} debe ser rechazado`);
}

const observedProblem = {
  ...validResult,
  interactions: [{
    ...validResult.interactions[0],
    stimulus: validResult.interactions[0].stimulus.replace("recibe señales", "nota que recibe señales")
  }]
};
assert.deepEqual(validateMilGeneration(observedProblem, master, [blueprint]), [], "Observar un problema no debe confundirse con revelar la solución");

const ordinaryActivityLanguage = {
  ...validResult,
  interactions: [{
    ...validResult.interactions[0],
    title: "Ajuste de dinámica en entrenamiento deportivo",
    stimulus: "Un equipo de natación amateur repite ejercicios de patada siguiendo un manual estándar importado de otro club. Los atletas muestran desinterés y no logran coordinar los tiempos en las pruebas."
  }]
};
assert.deepEqual(validateMilGeneration(ordinaryActivityLanguage, master, [blueprint]), [], "El vocabulario normal de una actividad no debe confundirse con una condición privada");

expectRejected("resultado correcto adelantado", {
  ...validResult,
  interactions: [{
    ...validResult.interactions[0],
    stimulus: "Durante una jornada de reparto, al aplicar un cambio, la coordinadora observa que mejoran las entregas. Luego debe decidir si mantiene el ajuste durante el resto del día mientras registra otros retrasos.",
  }]
});

expectRejected("copia literal", {
  ...validResult,
  interactions: [{ ...validResult.interactions[0], stimulus: `${sourceText} La coordinadora todavía debe decidir qué hará después y cómo comprobará el resultado.` }]
});
expectRejected("concepto revelado", {
  ...validResult,
  interactions: [{ ...validResult.interactions[0], prompt: "Usa la Interpretación de señales para escoger una decisión y justificar cómo comprobarías el resultado." }]
});
expectRejected("respuesta esperada expuesta", {
  ...validResult,
  interactions: [{ ...validResult.interactions[0], prompt: "La decisión debe contrastar señales y comprobar el efecto. ¿Qué opción escogerías y por qué?" }]
});
expectRejected("pregunta vaga", {
  ...validResult,
  interactions: [{ ...validResult.interactions[0], prompt: "¿Qué plan de acción debe implementar la coordinadora para asegurar la continuidad?" }]
});
expectRejected("nombre repetido", {
  ...validResult,
  interactions: [{ ...validResult.interactions[0], choices: [
    { ...validResult.interactions[0].choices[0], text: "Mateo revisa el caso; Mateo cambia la acción; Mateo observa el efecto; Mateo ajusta el plan." },
    ...validResult.interactions[0].choices.slice(1)
  ] }]
});
expectRejected("plantilla datos contra historia", {
  ...validResult,
  interactions: [{ ...validResult.interactions[0], stimulus: "En una presentación ante un comité, el equipo debe elegir entre mostrar datos y tablas de métricas o contar una historia emocional para convencer a los clientes. La decisión tendrá consecuencias sobre la confianza del proyecto y debe justificarse con cuidado." }]
});
expectRejected("caso global compartido", { caseTitle: "Un caso común", ...validResult });
expectRejected("opciones insuficientes", {
  ...validResult,
  interactions: [{ ...validResult.interactions[0], choices: validResult.interactions[0].choices.slice(0, 2) }]
});
expectRejected("cobertura falsa", {
  ...validResult,
  interactions: [{ ...validResult.interactions[0], conceptIds: ["C1"] }]
});
expectRejected("ficha inexistente", {
  ...validResult,
  interactions: [{ ...validResult.interactions[0], blueprintId: "otra-ficha" }]
});
expectRejected("JSON incompleto", { interactions: [] });

let rejectedCalls = 0;
const rejectingProvider: AIProvider = {
  analyze: async () => {
    rejectedCalls += 1;
    return JSON.stringify({ ...validResult, interactions: [{ ...validResult.interactions[0], prompt: "¿Qué es la Interpretación de señales?" }] });
  }
};
await assert.rejects(() => generateMilQuestions(master, [blueprint], { provider: rejectingProvider }), /MIL rechazó la generación/);
assert.equal(rejectedCalls, 1, "Una salida inválida no debe provocar reintentos automáticos de IA");

console.log("OK: MIL genera decisiones independientes, rechaza la plantilla datos contra historia, protege lo privado y no reintenta automáticamente.");
