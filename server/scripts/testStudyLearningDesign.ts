import assert from "node:assert/strict";
import { createLessonAnalysisCheckpoint, type SavedAnalysisSteps } from "../knowledge/lessonAnalysisCheckpoint";
import { AIProviderRequestError } from "../knowledge/aiProviderRuntime";
import type {
  CourseKnowledge,
  KnowledgeItem,
  StudyPackageAIResponse
} from "../../src/types";
import {
  MockAIProvider,
  StudyPackageGenerator,
  calculateLessonFingerprint
} from "../study/studyPackageGenerator";
import {
  generateStudyLearningDesign,
  type StudyLearningDesignAIResponse
} from "../study/studyLearningDesign";
import { filterCourseKnowledgeToEssential } from "../study/learningDesignScope";
import { buildSRSSummary } from "../study/srsDomain";

const items: KnowledgeItem[] = [
  { id: "brief", type: "concept", title: "Brief creativo", explanation: "Define el problema y la dirección estratégica de la campaña.", importance: "critical", scope: "general", sourceRefs: ["f1"] },
  { id: "kpi", type: "technical_term", title: "KPI", explanation: "Mide el resultado esperado dentro del brief creativo.", importance: "critical", scope: "general", sourceRefs: ["f2"] },
  { id: "cta", type: "technical_term", title: "CTA", explanation: "Indica la acción que debe realizar el público objetivo.", importance: "high", scope: "general", sourceRefs: ["f2"] },
  { id: "native", type: "concept", title: "Publicidad nativa", explanation: "Integra el anuncio en el entorno natural del contenido.", importance: "high", scope: "general", sourceRefs: ["f3"] },
  { id: "advertorial", type: "technical_term", title: "Advertorial", explanation: "Presenta publicidad con apariencia editorial.", importance: "medium", scope: "general", sourceRefs: ["f3"] },
  { id: "miracle", type: "example", title: "Miracle-Gro", explanation: "Ejemplifica publicidad integrada en un artículo de jardinería.", importance: "low", scope: "case_specific", sourceRefs: ["f4"], exampleOfKnowledgeItemIds: ["native"] }
];

const learningDesign: StudyLearningDesignAIResponse = {
  essentialAliases: ["K001", "K004"],
  componentAliases: ["K002", "K003", "K005"],
  supportAliases: ["K006"],
  targetMappings: [
    { alias: "K002", targetAliases: ["K001"] },
    { alias: "K003", targetAliases: ["K001"] },
    { alias: "K005", targetAliases: ["K004"] },
    { alias: "K006", targetAliases: ["K004"] }
  ],
  groups: [
    {
      title: "Brief creativo",
      summary: "Estructura estratégica del trabajo publicitario.",
      essentialAliases: ["K001"],
      componentAliases: ["K002", "K003"],
      supportAliases: []
    },
    {
      title: "Formas publicitarias",
      summary: "Formatos que el estudiante debe distinguir.",
      essentialAliases: ["K004"],
      componentAliases: ["K005"],
      supportAliases: ["K006"]
    }
  ]
};

const activities: StudyPackageAIResponse = {
  flashcards: [
    { kind: "flashcard", knowledgeAliases: ["K001"], difficulty: "hard", front: "¿Qué organiza el brief?", back: "El problema y la dirección estratégica." },
    { kind: "flashcard", knowledgeAliases: ["K002"], difficulty: "medium", front: "¿Qué caracteriza la publicidad nativa?", back: "Su integración en el contenido." }
  ],
  quizzes: [],
  matches: [
    { kind: "match", knowledgeAliases: ["K001"], difficulty: "medium", term: "Brief creativo", definition: "Define el problema y la dirección estratégica." },
    { kind: "match", knowledgeAliases: ["K002"], difficulty: "medium", term: "Publicidad nativa", definition: "Integra el anuncio en el entorno natural del contenido." }
  ],
  speedQuestions: [
    { kind: "speed", knowledgeAliases: ["K001"], difficulty: "medium", statement: "El brief define la dirección estratégica.", isTrue: true, explanation: "Es una de sus funciones principales." },
    { kind: "speed", knowledgeAliases: ["K002"], difficulty: "medium", statement: "La publicidad nativa se integra en el entorno natural del contenido.", isTrue: true, explanation: "Su característica principal es integrarse en el contenido." }
  ],
  clozeItems: [
    { kind: "cloze", knowledgeAliases: ["K001"], difficulty: "easy", sentenceWithBlank: "El [BLANK] define el problema y la dirección estratégica.", targetWord: "brief", distractors: ["banner", "público"], fullSentence: "El brief define el problema y la dirección estratégica." },
    { kind: "cloze", knowledgeAliases: ["K002"], difficulty: "easy", sentenceWithBlank: "La publicidad [BLANK] se integra en el entorno natural del contenido.", targetWord: "nativa", distractors: ["intrusiva", "aislada"], fullSentence: "La publicidad nativa se integra en el entorno natural del contenido." }
  ]
};

async function run() {
  const domains = [
    [
      ["Conservación de la energía", "La energía cambia de forma y el total de un sistema aislado permanece constante."],
      ["Principio de conservación de la energía", "La energía total permanece constante aunque cambie de forma."],
      ["Sistema aislado", "Es la condición que permite aplicar el principio sin intercambios con el exterior."],
      ["Diferencia entre energía y potencia", "La potencia expresa cuánta energía se transfiere por unidad de tiempo."]
    ],
    [
      ["Evacuación ordenada", "Sal de la zona de riesgo por la ruta señalada siguiendo al responsable."],
      ["Salida ordenada por la ruta de evacuación", "Usa la ruta señalada y sigue al responsable para salir de la zona de riesgo."],
      ["Punto de reunión", "Es el lugar donde se comprueba quién evacuó tras la salida."],
      ["Informar de personas ausentes", "Revisa el recuento y avisa al responsable si falta una persona."]
    ]
  ];
  for (const domain of domains) {
    const knowledge = domain.map(([title, explanation], index) => ({
      ...items[0], id: `domain-${index}`, title, explanation, sourceRefs: [`f${index}`]
    }));
    let reviews = 0;
    const result = await generateStudyLearningDesign({ async analyze(_text, _system, schema) {
      if (schema.properties.demotions) {
        reviews += 1;
        return JSON.stringify({ demotions: [
          { item: "K002", target: "K001", reason: "same_learning" },
          { item: "K003", target: "K001", reason: "dependent_detail" }
        ] });
      }
      return JSON.stringify({
        essentialAliases: ["K001", "K002", "K003", "K004"],
        componentAliases: [], supportAliases: [], targetMappings: [],
        groups: [{ title: "Fundamentos", summary: "Aprendizajes de la lección.",
          essentialAliases: ["K001", "K002", "K003", "K004"], componentAliases: [], supportAliases: [] }]
      });
    } }, knowledge, new Map());
    assert.equal(reviews, 1, "Hay que contrastar los objetivos entre sí con la lección completa.");
    assert.deepEqual(result.design?.essentialKnowledgeItemIds, ["domain-0", "domain-3"]);
    assert.deepEqual(result.design?.componentKnowledgeItemIds, ["domain-1", "domain-2"]);
    assert.deepEqual(result.design?.masteryTargetsByKnowledgeItemId["domain-1"], ["domain-0"]);
    assert.equal(Object.keys(result.design?.roleByKnowledgeItemId || {}).length, knowledge.length);
  }

  const denseItems = Array.from({ length: 27 }, (_, index) => ({
    ...items[0], id: `dense-${index}`, title: `Tema ${index + 1}`
  }));
  const groupSizes: number[] = [];
  const batched = await generateStudyLearningDesign({ async analyze(text, _system, schema) {
    if (schema.properties.demotions) return JSON.stringify({
      demotions: [{ item: "K009", target: "K001", reason: "same_learning" }]
    });
    const aliases = [...text.matchAll(/^Alias: (K\d+)$/gm)].map(match => match[1]);
    groupSizes.push(aliases.length);
    assert.ok(schema.properties.items);
    if (aliases.length > 8) throw new AIProviderRequestError("Salida cortada", undefined, true, true);
    return JSON.stringify({
      groups: [{ title: "Conceptos", summary: "Síntesis del material." }],
      items: aliases.map(id => ({ id, role: "essential", group: 0, targets: [] }))
    });
  } }, denseItems, new Map());
  assert.deepEqual(groupSizes, [27, 8, 8, 8, 3]);
  assert.deepEqual(batched.design?.essentialKnowledgeItemIds, denseItems.filter((_, i) => i !== 8).map(item => item.id));
  assert.equal(batched.design?.roleByKnowledgeItemId["dense-8"], "component");
  assert.deepEqual(batched.design?.masteryTargetsByKnowledgeItemId["dense-8"], ["dense-0"]);
  assert.equal(Object.keys(batched.design?.roleByKnowledgeItemId ?? {}).length, denseItems.length);
  assert.equal(new Set(Object.values(batched.design?.groupByKnowledgeItemId ?? {}).map(group => group.id)).size, 4);

  const attemptedFormats: string[] = [];

  const fineGrained = denseItems.slice(0, 9);
  const stored: SavedAnalysisSteps = {};
  let designCalls = 0;
  const truncatingProvider = { async analyze(text: string, _system: string, schema: any) {
    if (schema.properties.demotions) return JSON.stringify({ demotions: [] });
    designCalls++;
    const aliases = [...text.matchAll(/^Alias: (K\d+)$/gm)].map(match => match[1]);
    if (aliases.length > 4) {
      throw new AIProviderRequestError("Respuesta cortada", undefined, true, true);
    }
    return JSON.stringify({
      groups: [{ title: "Tema", summary: "Organización de conceptos." }],
      items: aliases.map(id => ({ id, role: "essential", group: 0, targets: [] }))
    });
  } };
  for (let execution = 0; execution < 2; execution++) {
    const checkpoint = createLessonAnalysisCheckpoint(
      { ...stored }, async steps => { Object.assign(stored, steps); }, new AbortController().signal
    );
    const result = await generateStudyLearningDesign(truncatingProvider, fineGrained, new Map(), undefined, checkpoint);
    assert.deepEqual(result.design?.essentialKnowledgeItemIds, fineGrained.map(item => item.id),
      "Una respuesta cortada debe dividirse sin perder elementos.");
    if (execution === 0) {
      assert.ok(designCalls > 0);
      designCalls = 0;
    } else {
      assert.equal(designCalls, 0, "La siguiente ejecución debe reutilizar los bloques guardados.");
    }
  }
  const recovered = await generateStudyLearningDesign({ async analyze(_text, _system, schema) {
    if (schema.properties.demotions) return JSON.stringify({ demotions: [] });
    if (schema.properties.essentialAliases) {
      attemptedFormats.push("full");
      throw new AIProviderRequestError("Salida cortada", undefined, true, true);
    }
    attemptedFormats.push("compact");
    assert.ok(schema.properties.items);
    return JSON.stringify({
      groups: learningDesign.groups.map(({ title, summary }) => ({ title, summary })),
      items: [
        { id: "K001", role: "essential", group: 0, targets: [] },
        { id: "K002", role: "component", group: 0, targets: ["K001"] },
        { id: "K003", role: "component", group: 0, targets: ["K001"] },
        { id: "K004", role: "essential", group: 1, targets: [] },
        { id: "K005", role: "component", group: 1, targets: ["K004"] },
        { id: "K006", role: "support", group: 1, targets: ["K004"] }
      ]
    });
  } }, items, new Map());
  assert.deepEqual(attemptedFormats, ["full", "compact"]);
  assert.deepEqual(recovered.design?.essentialKnowledgeItemIds, ["brief", "native"]);
  assert.deepEqual(recovered.design?.masteryTargetsByKnowledgeItemId.miracle, ["native"]);
  const provider = new MockAIProvider(activities, learningDesign);
  const generator = new StudyPackageGenerator(provider, "mock-model");
  const fingerprint = calculateLessonFingerprint(items, [], [], "2.0.0-essential-learning-design");
  const studyPackage = await generator.generate(
    "course-1",
    "lesson-1",
    items,
    [],
    [],
    fingerprint
  );

  assert.equal(studyPackage.status, "ready");
  assert.deepEqual(studyPackage.coverage.totalKnowledgeItemIds.sort(), ["brief", "native"]);
  assert.equal(studyPackage.guideEntries.length, items.length, "La información completa debe permanecer en la guía persistida.");
  assert.equal(studyPackage.guideEntries.find(entry => entry.knowledgeItemId === "kpi")?.learningRole, "component");
  assert.deepEqual(
    studyPackage.guideEntries.find(entry => entry.knowledgeItemId === "kpi")?.masteryTargetKnowledgeItemIds,
    ["brief"]
  );
  assert.ok(studyPackage.activities.every(activity =>
    activity.knowledgeItemIds.every(id => id === "brief" || id === "native")
  ));

  const courseKnowledge: CourseKnowledge = {
    courseId: "course-1",
    updatedAt: new Date().toISOString(),
    items: items.map(item => ({
      id: `course-${item.id}`,
      courseId: "course-1",
      type: item.type,
      title: item.title,
      explanation: item.explanation,
      importance: item.importance,
      scope: item.scope || "general",
      evidence: [{ lessonId: "lesson-1", lessonKnowledgeItemId: item.id, sourceRefs: item.sourceRefs || [] }]
    }))
  };
  const essentialCourseKnowledge = filterCourseKnowledgeToEssential(courseKnowledge, [studyPackage]);
  assert.deepEqual(
    essentialCourseKnowledge.items.map(item => item.title).sort(),
    ["Brief creativo", "Publicidad nativa"]
  );

  const lesson2Package = {
    ...studyPackage,
    id: "package-lesson-2",
    lessonId: "lesson-2",
    guideEntries: [{
      ...studyPackage.guideEntries[0],
      knowledgeItemId: "shared-detail",
      learningRole: "component" as const,
      masteryTargetKnowledgeItemIds: ["lesson-2-core"]
    }]
  };
  const sharedCourseKnowledge: CourseKnowledge = {
    ...courseKnowledge,
    items: [{
      ...courseKnowledge.items[0],
      evidence: [
        ...courseKnowledge.items[0].evidence,
        { lessonId: "lesson-2", lessonKnowledgeItemId: "shared-detail", sourceRefs: ["f-shared"] }
      ]
    }]
  };
  assert.equal(
    filterCourseKnowledgeToEssential(sharedCourseKnowledge, [studyPackage, lesson2Package]).items.length,
    1,
    "Un concepto compartido sigue existiendo globalmente si es esencial en al menos una lección."
  );
  assert.equal(
    filterCourseKnowledgeToEssential(
      sharedCourseKnowledge,
      [studyPackage, lesson2Package],
      new Set(["lesson-2"])
    ).items.length,
    0,
    "El concepto compartido no debe entrar al SRS de una lección donde solo es componente."
  );

  const summary = buildSRSSummary("course-1", "default-profile", [], essentialCourseKnowledge, new Date("2026-08-23T00:00:00.000Z"));
  assert.equal(summary.items.length, 2, "SRS solo debe crear pendientes para conceptos esenciales.");
  assert.equal(summary.dueCount, 2);

  console.log("OK: selección educativa, actividades y SRS usan solo conceptos esenciales sin perder componentes.");
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
