import assert from "node:assert/strict";
import { createSma1QuestionBlueprints } from "../sma/questionBlueprint";
import { generateOpenCaseQuestions } from "../sma/openCaseGenerator";
import { createSmaRegistry, prepareSmaExamPackage } from "../sma/runtime";
import { toPublicSmaPackage } from "../sma/repository";
import { SmaUnitKnowledgeMaster } from "../../src/smaExamTypes";
import { buildWordNgramHashes } from "../sma/textFingerprint";

const blueprintsByBridge: Record<string, {
  title: string;
  stimulus: string;
  prompt: string;
  choices: Record<string, string>;
  correctChoiceId: string;
  evidence: string;
}> = {
  B01: {
    title: "Un relevo que el equipo pueda comprender",
    stimulus: "En los cambios de turno de un taller de reparación, el equipo recibe una hoja con los tiempos y errores de cada trabajo. Aun así, varios operarios repiten las mismas decisiones porque no relacionan esos datos con lo ocurrido en el banco de trabajo. Manuel debe cambiar la forma de explicar el problema.",
    prompt: "¿Qué debería hacer Manuel para que el equipo comprenda el problema y cambie su actuación?",
    choices: {
      A: "Explicar un relevo concreto mostrando quién intervino, qué ocurrió, dónde ocurrió y qué debía resolverse.",
      B: "Añadir cifras al registro y compararlas con los tiempos de cada trabajo antes del siguiente turno.",
      C: "Entregar un manual de seguridad actualizado y pedir que cada operario lo revise antes del turno."
    },
    correctChoiceId: "A",
    evidence: "A relaciona los hechos con personas, lugar, acontecimientos y propósito; B y C solo añaden soporte informativo."
  },
  B02: {
    title: "El recorrido que mantiene la atención",
    stimulus: "Lucía guía visitantes por un jardín botánico. Al terminar el recorrido, recuerdan los nombres y fechas de varias especies, pero abandonan antes de conocer el área dedicada a las plantas en riesgo. Ella necesita reorganizar la experiencia para que el grupo llegue al cierre y tome una decisión sobre su cuidado.",
    prompt: "¿Qué debería hacer Lucía para que los visitantes sigan el recorrido hasta el final?",
    choices: {
      A: "Añadir datos sobre las especies y repartir una ficha informativa al inicio del recorrido.",
      B: "Organizar el recorrido con un inicio, una dificultad y un cierre que motive a cuidar la especie.",
      C: "Repetir las instrucciones y controlar el tiempo de cada parada durante el recorrido."
    },
    correctChoiceId: "B",
    evidence: "B construye un inicio, un conflicto y un cierre que cambia la posición del visitante; A y C no crean ese recorrido."
  },
  B03: {
    title: "La promesa que llega con el producto",
    stimulus: "Valeria dirige una cooperativa de confección que ofrece prendas duraderas hechas con cuidado. En el último mes, varios compradores recibieron costuras desalineadas porque el equipo aceleró la revisión y el empaque. Valeria debe corregir la experiencia sin limitarse a explicar mejor la promesa.",
    prompt: "¿Qué debería hacer Valeria para que la experiencia confirme lo que ofrece la cooperativa?",
    choices: {
      A: "Explicar mejor la promesa en la etiqueta y medir la reacción de los compradores.",
      B: "Compensar los reclamos con descuentos y mantener el proceso actual de revisión.",
      C: "Hacer que la revisión y la entrega de cada prenda cumplan el cuidado prometido."
    },
    correctChoiceId: "C",
    evidence: "C convierte la promesa en una experiencia operativa comprobable; A comunica y B compensa, pero ninguna alinea la entrega."
  },
  B04: {
    title: "El recorrido que no depende de los paneles",
    stimulus: "Clara guía grupos por una casona donde se conservan antiguos telares. Para no olvidar fechas y detalles, lee paneles con diagramas en cada sala, pero los visitantes pierden interés y se marchan antes de llegar al último espacio. Clara necesita recuperar su atención durante el recorrido.",
    prompt: "¿Qué debería hacer Clara para mantener a los visitantes atentos hasta el final?",
    choices: {
      A: "Añadir más paneles con fechas y detalles arquitectónicos en cada sala.",
      B: "Contar un caso del edificio y seguir sus cambios hasta la última sala.",
      C: "Entregar un folleto con el recorrido y pedir que lo consulten en cada sala."
    },
    correctChoiceId: "B",
    evidence: "B usa la narración directa para conectar el recorrido con una experiencia; A y C confunden el apoyo visual con la comunicación."
  }
};

function createLocalQualityMaster(): SmaUnitKnowledgeMaster {
  const sourceTexts = {
    F1: "Registro de señales contextuales para una decisión situada.",
    F2: "Secuencia narrativa que ordena un recorrido con un cierre significativo.",
    F3: "Relación entre una dificultad visible y el cambio que la resuelve.",
    F4: "Promesa comunicada mediante una experiencia coherente y comprobable.",
    F5: "Resultado observable que permite revisar una intervención y su efecto."
  };
  const sourceFragmentOverlapHashes = Object.fromEntries(
    Object.entries(sourceTexts).map(([id, text]) => [id, buildWordNgramHashes(text)])
  );
  return {
    id: "master-sma-quality-local",
    courseId: "course-sma-quality-local",
    unitId: "unit-sma-quality-local",
    version: 1,
    generatorVersion: "test-local-fixture",
    provider: "test",
    model: "test",
    sourceFingerprint: "fingerprint-sma-quality-local",
    status: "ready",
    generatedAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
    includedLessonIds: ["lesson-quality-1", "lesson-quality-2", "lesson-quality-3"],
    concepts: [
      { id: "C1", name: "Lectura contextual", importance: "critical", definition: "Interpreta los hechos junto con las circunstancias que les dan sentido.", application: "Permite decidir a partir de lo que realmente ocurre.", lessonIds: ["lesson-quality-1"], sourceFragmentIds: ["F1"] },
      { id: "C2", name: "Recorrido narrativo", importance: "high", definition: "Ordena los acontecimientos para conducir a una comprensión final.", application: "Ayuda a sostener la atención hasta el cierre.", lessonIds: ["lesson-quality-2"], sourceFragmentIds: ["F2"] },
      { id: "C3", name: "Cambio significativo", importance: "high", definition: "Hace visible la diferencia entre el punto de partida y el resultado.", application: "Permite que el público comprenda qué se modificó.", lessonIds: ["lesson-quality-3"], sourceFragmentIds: ["F3"] },
      { id: "C4", name: "Promesa comprobable", importance: "high", definition: "Alinea lo que se ofrece con la experiencia que recibe la persona.", application: "Exige que la entrega confirme lo comunicado.", lessonIds: ["lesson-quality-1"], sourceFragmentIds: ["F4"] },
      { id: "C5", name: "Resultado observable", importance: "medium", definition: "Muestra el efecto concreto de una decisión y permite revisarla.", application: "Sirve para comprobar si la intervención produjo el cambio buscado.", lessonIds: ["lesson-quality-2"], sourceFragmentIds: ["F5"] }
    ],
    bridges: [
      { id: "B01", conceptAId: "C1", conceptBId: "C2", description: "La lectura del contexto orienta el recorrido que debe seguir la historia.", lessonIds: ["lesson-quality-1", "lesson-quality-2"], sourceFragmentIds: ["F1", "F2"] },
      { id: "B02", conceptAId: "C2", conceptBId: "C3", description: "El orden de los acontecimientos hace perceptible el cambio del personaje.", lessonIds: ["lesson-quality-2", "lesson-quality-3"], sourceFragmentIds: ["F2", "F3"] },
      { id: "B03", conceptAId: "C3", conceptBId: "C4", description: "La experiencia final debe confirmar el cambio que la promesa anticipa.", lessonIds: ["lesson-quality-2", "lesson-quality-3"], sourceFragmentIds: ["F3", "F4"] },
      { id: "B04", conceptAId: "C4", conceptBId: "C5", description: "Una promesa se vuelve creíble cuando su efecto puede observarse.", lessonIds: ["lesson-quality-3", "lesson-quality-1"], sourceFragmentIds: ["F4", "F5"] }
    ],
    antipatterns: [{ id: "A1", name: "Comunicación desconectada", erroneousBelief: "Una explicación atractiva basta aunque la experiencia contradiga lo ofrecido.", technicalReality: "La intervención debe vincular la observación con la experiencia y revisar su efecto.", evaluationUse: "Presentar una opción que mejora el discurso pero deja intacta la experiencia.", conceptIds: ["C1", "C2", "C3", "C4", "C5"], sourceFragmentIds: ["F1", "F4", "F5"] }],
    rubric: {
      expert: { label: "Experto", description: "Relaciona la decisión con la evidencia del caso.", minimumScore: 85 },
      competent: { label: "Competente", description: "Elige una acción coherente y la explica parcialmente.", minimumScore: 70 },
      insufficient: { label: "Insuficiente", description: "Responde sin relacionar la decisión con el caso.", minimumScore: 0 }
    },
    transferContexts: [
      { key: "quality-a", label: "Un recorrido guiado", description: "Una experiencia con varias etapas y un cierre.", suitabilityReason: "Permite observar cómo se sostiene un recorrido." },
      { key: "quality-b", label: "Un servicio comunitario", description: "Una promesa que debe confirmarse en la atención.", suitabilityReason: "Permite comprobar la relación entre oferta y experiencia." },
      { key: "quality-c", label: "Un proyecto de producción", description: "Una intervención que debe mostrar un resultado verificable.", suitabilityReason: "Permite relacionar decisión y efecto observable." }
    ],
    coverage: { requiredConceptIds: ["C1", "C2", "C3", "C4"], supportingConceptIds: ["C5"], includedLessonIds: ["lesson-quality-1", "lesson-quality-2", "lesson-quality-3"] },
    sourceFragmentOverlapHashes,
    isCurrent: true
  };
}

const master = createLocalQualityMaster();

const blueprints = createSma1QuestionBlueprints(master, 100, []);
function compactStimulus(value: string): string {
  const compact = value.replace(/\s+/g, " ").trim();
  const shortened = compact.length > 190 ? compact.slice(0, 190).replace(/\s+\S*$/, "") : compact;
  return shortened.endsWith(".") ? shortened : `${shortened}.`;
}

const interactions = blueprints.map((blueprint, index) => {
  const bridgeId = blueprint.targetBridgeIds[0];
  const isIntegration = blueprint.targetConceptIds.length === master.concepts.length;
  const spec = isIntegration
    ? {
        title: "El proyecto que debe recuperar a su comunidad",
        stimulus: "Una organización observa que una experiencia importante perdió participantes porque sus datos, su recorrido y su promesa aparecen desconectados. La dirección debe reconstruir la experiencia para que el cambio pueda entenderse y comprobarse.",
        prompt: "¿Qué historia concreta construirías para reunir esos aprendizajes y qué resultado comprobarías después?",
        evidence: "La respuesta debe integrar el problema, el recorrido, la promesa y el resultado observable."
      }
    : bridgeId
    ? blueprintsByBridge[bridgeId]
    : undefined;
  if (!spec) throw new Error(`Falta una prueba de calidad para el puente ${bridgeId}.`);
  return {
    blueprintId: blueprint.id,
    position: index + 1,
    scenarioKey: blueprint.transferContextKey,
    prompt: `${compactStimulus(spec.stimulus)} ${spec.prompt}`,
    conceptIds: blueprint.targetConceptIds,
    rubric: [
      { id: "application", label: "Aplicación", description: "Aplica la relación estudiada al caso.", weight: 0.5 },
      { id: "evidence", label: "Justificación", description: "Explica la decisión con evidencia del escenario.", weight: 0.5 }
    ],
    referenceAnswerOutline: ["La decisión debe responder al caso y justificarse con evidencia observable."]
  };
});

const generated = await generateOpenCaseQuestions(master, blueprints, {
  provider: { analyze: async () => JSON.stringify({ interactions }) }
});
assert.equal(new Set(generated.interactions.flatMap(interaction => interaction.conceptIds)).size, master.concepts.length);

let repairCalls = 0;
const repaired = await generateOpenCaseQuestions(master, blueprints, {
  provider: {
    analyze: async () => {
      repairCalls += 1;
      if (repairCalls === 1) {
        return JSON.stringify({ interactions: interactions.map((interaction, index) => index === 0
          ? { ...interaction, prompt: "Caso demasiado corto." }
          : interaction) });
      }
      return JSON.stringify({ interactions: [interactions[0]] });
    }
  }
});
assert.equal(repairCalls, 2);
assert.equal(repaired.interactions.length, blueprints.length);

const localProvider = { analyze: async () => JSON.stringify({ interactions }) };
const examPackage = await prepareSmaExamPackage(master, createSmaRegistry({ provider: localProvider }), 100, [], []);
assert.equal(examPackage.status, "ready");
assert.equal(examPackage.interactions.length, blueprints.length);
assert.equal(examPackage.interactions.every(interaction => !interaction.correctChoiceId && !interaction.choices), true);
assert.equal(examPackage.coverage.uncoveredItemIds.length, 0);
const publicPackage = toPublicSmaPackage(examPackage, "Examen SMA");
assert.ok(publicPackage.interactions.every(interaction => !("correctChoiceId" in interaction) && !("choices" in interaction)));

console.log("OK: Codex validó localmente el flujo completo de SMA con casos abiertos, cobertura y privacidad, sin usar ningún proveedor externo.");
