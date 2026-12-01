import {
  KnowledgeItem,
  StudyActivity,
  StudyPackageCoverage,
  StudyPackageAIResponse,
  StudyActivityAI
} from "../../src/types";

/**
 * Obtiene las herramientas compatibles (kinds de actividad) para un tipo de conocimiento dado
 */
export function getCompatibleKindsForType(type: KnowledgeItem["type"]): StudyActivity["kind"][] {
  switch (type) {
    case "concept":
    case "subconcept":
    case "definition":
    case "technical_term":
    case "principle":
    case "rule":
    case "method":
    case "process":
      // Todos los formatos evaluativos actuales pueden comprobar un
      // conocimiento esencial si la actividad está bien redactada.
      return ["flashcard", "quiz", "match", "speed", "cloze"];
    case "example":
    case "case_study":
      return ["quiz", "flashcard"]; // Match, Cloze y Speed prohibidos
    default:
      return [];
  }
}

/**
 * Mapea un kind de actividad al nombre de herramienta (byTool)
 */
function getByToolKey(kind: StudyActivity["kind"]): keyof StudyPackageCoverage["byTool"] {
  switch (kind) {
    case "flashcard":
      return "flashcards";
    case "quiz":
      return "quiz";
    case "match":
      return "arcadeMatch";
    case "speed":
      return "arcadeSpeed";
    case "cloze":
      return "arcadeCloze";
  }
}

/**
 * Valida la estructura y el contenido de una respuesta de IA (con aliases)
 */
export function validateStudyPackageAIResponse(
  response: StudyPackageAIResponse,
  knowledgeItems: KnowledgeItem[],
  aliasesMap: Record<string, string>
): { isValid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (!response) {
    return { isValid: false, errors: ["La respuesta de IA está vacía o es nula."] };
  }

  const validAliases = new Set(Object.keys(aliasesMap));

  const validateBase = (act: StudyActivityAI, index: number, listName: string) => {
    const prefix = `${listName}[${index}]`;
    if (!act.kind) {
      errors.push(`${prefix}: falta el campo 'kind'.`);
    }
    if (!act.difficulty || !["easy", "medium", "hard"].includes(act.difficulty)) {
      errors.push(`${prefix}: difficulty '${act.difficulty}' inválida. Debe ser 'easy', 'medium' o 'hard'.`);
    }
    if (!act.knowledgeAliases || !Array.isArray(act.knowledgeAliases) || act.knowledgeAliases.length === 0) {
      errors.push(`${prefix}: debe tener al menos un alias en 'knowledgeAliases'.`);
    } else {
      const uniqueAliases = new Set(act.knowledgeAliases);
      if (uniqueAliases.size !== act.knowledgeAliases.length) {
        errors.push(`${prefix}: contiene aliases duplicados: [${act.knowledgeAliases.join(", ")}].`);
      }
      act.knowledgeAliases.forEach(alias => {
        if (!validAliases.has(alias)) {
          errors.push(`${prefix}: alias '${alias}' no es válido para esta lección.`);
        }
      });
    }
  };

  // 1. Flashcards
  if (Array.isArray(response.flashcards)) {
    response.flashcards.forEach((fc, idx) => {
      validateBase(fc, idx, "flashcards");
      if (fc.kind !== "flashcard") {
        errors.push(`flashcards[${idx}]: kind debe ser 'flashcard'.`);
      }
      if (!fc.front || typeof fc.front !== "string" || fc.front.trim() === "") {
        errors.push(`flashcards[${idx}]: 'front' no puede estar vacío.`);
      }
      if (!fc.back || typeof fc.back !== "string" || fc.back.trim() === "") {
        errors.push(`flashcards[${idx}]: 'back' no puede estar vacío.`);
      }
    });
  } else {
    errors.push("El campo 'flashcards' debe ser una lista.");
  }

  // 2. Quizzes
  if (Array.isArray(response.quizzes)) {
    response.quizzes.forEach((q, idx) => {
      validateBase(q, idx, "quizzes");
      if (q.kind !== "quiz") {
        errors.push(`quizzes[${idx}]: kind debe ser 'quiz'.`);
      }
      if (!q.question || typeof q.question !== "string" || q.question.trim() === "") {
        errors.push(`quizzes[${idx}]: 'question' no puede estar vacío.`);
      }
      if (!Array.isArray(q.options) || q.options.length !== 4) {
        errors.push(`quizzes[${idx}]: debe tener exactamente 4 'options'.`);
      } else {
        q.options.forEach((opt, optIdx) => {
          if (!opt || typeof opt !== "string" || opt.trim() === "") {
            errors.push(`quizzes[${idx}].options[${optIdx}]: no puede estar vacío.`);
          }
        });
      }
      if (typeof q.correctIndex !== "number" || !Number.isInteger(q.correctIndex) || q.correctIndex < 0 || q.correctIndex > 3) {
        errors.push(`quizzes[${idx}]: 'correctIndex' debe ser un número entero entre 0 y 3.`);
      }
      if (!q.explanation || typeof q.explanation !== "string" || q.explanation.trim() === "") {
        errors.push(`quizzes[${idx}]: 'explanation' no puede estar vacío.`);
      }
      if (!q.topic || typeof q.topic !== "string" || q.topic.trim() === "") {
        errors.push(`quizzes[${idx}]: 'topic' no puede estar vacío.`);
      }
    });
  } else {
    errors.push("El campo 'quizzes' debe ser una lista.");
  }

  // 3. Matches
  if (Array.isArray(response.matches)) {
    response.matches.forEach((m, idx) => {
      validateBase(m, idx, "matches");
      if (m.kind !== "match") {
        errors.push(`matches[${idx}]: kind debe ser 'match'.`);
      }
      if (!m.term || typeof m.term !== "string" || m.term.trim() === "") {
        errors.push(`matches[${idx}]: 'term' no puede estar vacío.`);
      }
      if (!m.definition || typeof m.definition !== "string" || m.definition.trim() === "") {
        errors.push(`matches[${idx}]: 'definition' no puede estar vacío.`);
      }
    });
  } else {
    errors.push("El campo 'matches' debe ser una lista.");
  }

  // 4. Speed Questions
  if (Array.isArray(response.speedQuestions)) {
    response.speedQuestions.forEach((s, idx) => {
      validateBase(s, idx, "speedQuestions");
      if (s.kind !== "speed") {
        errors.push(`speedQuestions[${idx}]: kind debe ser 'speed'.`);
      }
      if (!s.statement || typeof s.statement !== "string" || s.statement.trim() === "") {
        errors.push(`speedQuestions[${idx}]: 'statement' no puede estar vacío.`);
      }
      if (typeof s.isTrue !== "boolean") {
        errors.push(`speedQuestions[${idx}]: 'isTrue' debe ser un booleano.`);
      }
      if (!s.explanation || typeof s.explanation !== "string" || s.explanation.trim() === "") {
        errors.push(`speedQuestions[${idx}]: 'explanation' no puede estar vacío.`);
      }
    });
  } else {
    errors.push("El campo 'speedQuestions' debe ser una lista.");
  }

  // 5. Cloze Items
  if (Array.isArray(response.clozeItems)) {
    response.clozeItems.forEach((c, idx) => {
      validateBase(c, idx, "clozeItems");
      if (c.kind !== "cloze") {
        errors.push(`clozeItems[${idx}]: kind debe ser 'cloze'.`);
      }
      if (!c.sentenceWithBlank || typeof c.sentenceWithBlank !== "string" || !c.sentenceWithBlank.includes("[BLANK]")) {
        errors.push(`clozeItems[${idx}]: 'sentenceWithBlank' debe contener la etiqueta '[BLANK]'.`);
      }
      if (!c.targetWord || typeof c.targetWord !== "string" || c.targetWord.trim() === "") {
        errors.push(`clozeItems[${idx}]: 'targetWord' no puede estar vacío.`);
      }
      if (!c.fullSentence || typeof c.fullSentence !== "string" || c.fullSentence.trim() === "") {
        errors.push(`clozeItems[${idx}]: 'fullSentence' no puede estar vacío.`);
      }
      if (!Array.isArray(c.distractors) || c.distractors.length === 0) {
        errors.push(`clozeItems[${idx}]: 'distractors' debe tener al menos un distractor.`);
      } else {
        c.distractors.forEach((d, dIdx) => {
          if (!d || typeof d !== "string" || d.trim() === "") {
            errors.push(`clozeItems[${idx}].distractors[${dIdx}]: no puede estar vacío.`);
          }
        });
      }
    });
  } else {
    errors.push("El campo 'clozeItems' debe ser una lista.");
  }

  // 5.5. Validar que no existan actividades duplicadas por payload idéntico
  if (Array.isArray(response.flashcards)) {
    const seen = new Set<string>();
    response.flashcards.forEach((fc, idx) => {
      if (fc.front && fc.back) {
        const key = `${fc.front.trim()}|||${fc.back.trim()}`;
        if (seen.has(key)) {
          errors.push(`flashcards[${idx}]: es un ejercicio duplicado.`);
        }
        seen.add(key);
      }
    });
  }
  if (Array.isArray(response.quizzes)) {
    const seen = new Set<string>();
    response.quizzes.forEach((q, idx) => {
      if (q.question && Array.isArray(q.options)) {
        const sortedOpts = [...q.options].sort().join("|||");
        const key = `${q.question.trim()}|||${sortedOpts}|||${q.correctIndex}`;
        if (seen.has(key)) {
          errors.push(`quizzes[${idx}]: es un ejercicio duplicado.`);
        }
        seen.add(key);
      }
    });
  }
  if (Array.isArray(response.matches)) {
    const seen = new Set<string>();
    response.matches.forEach((m, idx) => {
      if (m.term && m.definition) {
        const key = `${m.term.trim()}|||${m.definition.trim()}`;
        if (seen.has(key)) {
          errors.push(`matches[${idx}]: es un ejercicio duplicado.`);
        }
        seen.add(key);
      }
    });
  }
  if (Array.isArray(response.speedQuestions)) {
    const seen = new Set<string>();
    response.speedQuestions.forEach((s, idx) => {
      if (s.statement) {
        const key = `${s.statement.trim()}|||${s.isTrue}`;
        if (seen.has(key)) {
          errors.push(`speedQuestions[${idx}]: es un ejercicio duplicado.`);
        }
        seen.add(key);
      }
    });
  }
  if (Array.isArray(response.clozeItems)) {
    const seen = new Set<string>();
    response.clozeItems.forEach((c, idx) => {
      if (c.sentenceWithBlank && c.targetWord) {
        const key = `${c.sentenceWithBlank.trim()}|||${c.targetWord.trim()}`;
        if (seen.has(key)) {
          errors.push(`clozeItems[${idx}]: es un ejercicio duplicado.`);
        }
        seen.add(key);
      }
    });
  }

  // 6. Validar compatibilidad de herramientas con el tipo de conocimiento
  const validateCompatibility = (act: StudyActivityAI, index: number, listName: string) => {
    if (act.knowledgeAliases && Array.isArray(act.knowledgeAliases)) {
      act.knowledgeAliases.forEach(alias => {
        const itemId = aliasesMap[alias];
        const item = knowledgeItems.find(k => k.id === itemId);
        if (item) {
          const compatibleKinds = getCompatibleKindsForType(item.type);
          if (!compatibleKinds.includes(act.kind)) {
            errors.push(
              `${listName}[${index}]: la herramienta '${act.kind}' no es compatible con el tipo de conocimiento '${item.type}' (en alias ${alias}).`
            );
          }
        }
      });
    }
  };

  if (Array.isArray(response.flashcards)) response.flashcards.forEach((fc, idx) => validateCompatibility(fc, idx, "flashcards"));
  if (Array.isArray(response.quizzes)) response.quizzes.forEach((q, idx) => validateCompatibility(q, idx, "quizzes"));
  if (Array.isArray(response.matches)) response.matches.forEach((m, idx) => validateCompatibility(m, idx, "matches"));
  if (Array.isArray(response.speedQuestions)) response.speedQuestions.forEach((s, idx) => validateCompatibility(s, idx, "speedQuestions"));
  if (Array.isArray(response.clozeItems)) response.clozeItems.forEach((c, idx) => validateCompatibility(c, idx, "clozeItems"));

  return {
    isValid: errors.length === 0,
    errors
  };
}

/**
 * Calcula la cobertura detallada y determina si cumple las políticas mínimas para estar 'ready'
 */
export function calculateCoverage(
  activities: StudyActivity[],
  knowledgeItems: KnowledgeItem[]
): StudyPackageCoverage {
  const totalKnowledgeItemIds = knowledgeItems.map(k => k.id);
  const guideCoveredKnowledgeItemIds = [...totalKnowledgeItemIds]; // Todos van en la guía por defecto

  // Agrupar actividades por herramienta
  const byTool = {
    flashcards: [] as string[],
    quiz: [] as string[],
    arcadeMatch: [] as string[],
    arcadeSpeed: [] as string[],
    arcadeCloze: [] as string[]
  };

  activities.forEach(act => {
    const key = getByToolKey(act.kind);
    byTool[key].push(act.id);
  });

  // Mapear qué actividades e instrumentos practica cada item
  const itemPracticeMap: Record<string, { activityIds: string[]; tools: string[] }> = {};
  totalKnowledgeItemIds.forEach(id => {
    itemPracticeMap[id] = { activityIds: [], tools: [] };
  });

  activities.forEach(act => {
    act.knowledgeItemIds.forEach(itemId => {
      if (itemPracticeMap[itemId]) {
        itemPracticeMap[itemId].activityIds.push(act.id);
        const key = getByToolKey(act.kind);
        if (!itemPracticeMap[itemId].tools.includes(key)) {
          itemPracticeMap[itemId].tools.push(key);
        }
      }
    });
  });

  const byKnowledgeItem: StudyPackageCoverage["byKnowledgeItem"] = {};
  const practiceCoveredSet = new Set<string>();

  knowledgeItems.forEach(item => {
    const practices = itemPracticeMap[item.id] || { activityIds: [], tools: [] };
    const compatibleKinds = getCompatibleKindsForType(item.type);
    
    // Mapear kinds compatibles a keys de herramientas (byTool keys)
    const recommendedTools = Array.from(new Set(compatibleKinds.map(getByToolKey)));

    const practiceCount = practices.activityIds.length;
    const guideOnly = practiceCount === 0;

    if (practiceCount > 0) {
      practiceCoveredSet.add(item.id);
    }

    byKnowledgeItem[item.id] = {
      importance: item.importance,
      recommendedTools,
      activityIds: practices.activityIds,
      tools: practices.tools,
      practiceCount,
      guideOnly
    };
  });

  const practiceCoveredKnowledgeItemIds = Array.from(practiceCoveredSet);
  const practiceUncoveredKnowledgeItemIds = totalKnowledgeItemIds.filter(id => !practiceCoveredSet.has(id));

  // Evaluar cuáles items importantes no tienen suficiente práctica
  const importantUncoveredKnowledgeItemIds: string[] = [];

  knowledgeItems.forEach(item => {
    const practices = byKnowledgeItem[item.id];
    
    // Si la importancia es critical, requiere al menos 2 prácticas en herramientas distintas 
    // cuando existan múltiples recomendadas. Si solo hay una recomendada, requiere 1.
    if (item.importance === "critical") {
      const uniqueToolsCount = practices.tools.length;
      const recommendedToolsCount = practices.recommendedTools.length;
      const targetToolsCount = Math.min(2, recommendedToolsCount);

      if (uniqueToolsCount < targetToolsCount) {
        importantUncoveredKnowledgeItemIds.push(item.id);
      }
    } 
    // Si es high, requiere al menos 1 práctica compatible
    else if (item.importance === "high") {
      if (practices.practiceCount === 0) {
        importantUncoveredKnowledgeItemIds.push(item.id);
      }
    }
    // Si es medium, requiere al menos 1 práctica si existe alguna recomendada
    else if (item.importance === "medium") {
      if (practices.recommendedTools.length > 0 && practices.practiceCount === 0) {
        importantUncoveredKnowledgeItemIds.push(item.id);
      }
    }
    // Todo conocimiento essential debe tener al menos una práctica.
    // Los ejemplos y casos no llegan aquí porque no forman parte de masteryKnowledgeItems.
    else if (item.importance === "low") {
      if (practices.practiceCount === 0 && practices.recommendedTools.length > 0) {
        importantUncoveredKnowledgeItemIds.push(item.id);
      }
    }
  });

  return {
    totalKnowledgeItemIds,
    guideCoveredKnowledgeItemIds,
    practiceCoveredKnowledgeItemIds,
    practiceUncoveredKnowledgeItemIds,
    importantUncoveredKnowledgeItemIds,
    byKnowledgeItem,
    byTool
  };
}

/**
 * Comprueba que el banco tenga material suficiente para construir una ronda
 * real de cada modalidad Arcade compatible con la lección. La cantidad mínima
 * no se exige para modalidades que no son compatibles con ningún conocimiento
 * esencial de la lección.
 */
export function validatePlayableArcadeCoverage(
  activities: StudyActivity[] | StudyActivityAI[],
  knowledgeItems: KnowledgeItem[]
): string[] {
  const arcadeKinds: Array<StudyActivity["kind"]> = ["match", "speed", "cloze"];
  const errors: string[] = [];

  for (const kind of arcadeKinds) {
    const eligibleCount = knowledgeItems.filter(item =>
      getCompatibleKindsForType(item.type).includes(kind)
    ).length;
    if (eligibleCount === 0) continue;

    const requiredCount = Math.min(3, eligibleCount);
    const actualCount = activities.filter(activity => activity.kind === kind).length;
    if (actualCount < requiredCount) {
      errors.push(
        `La modalidad ${kind} necesita al menos ${requiredCount} actividades válidas para formar una ronda; recibió ${actualCount}.`
      );
    }
  }

  return errors;
}
