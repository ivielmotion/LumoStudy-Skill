import assert from 'node:assert/strict';
import { TutorStudyContext } from '../../src/types';
import { compactTutorStudyContext } from '../study/tutorContext';

const context = {
  course: { id: 'course-1', title: 'Curso', description: 'Descripción', createdAt: '2026-01-01' },
  unit: { id: 'unit-1', courseId: 'course-1', title: 'Unidad', order: 1 },
  lesson: {
    id: 'lesson-1', unitId: 'unit-1', title: 'Lección', order: 1,
    summary: 'Resumen', knowledgeItems: [{ id: 'local-duplicate' }], materials: []
  },
  knowledgeItems: [{
    id: 'ck-1', title: 'Concepto esencial', explanation: 'Explicación', importance: 'high', scope: 'general',
    evidence: [], mastery: { courseKnowledgeItemId: 'ck-1', attemptCount: 0, completedCount: 0, scoreAverage: 0, isWeak: false }
  }],
  supportingItems: [],
  relations: [
    { id: 'rel-valid', courseId: 'course-1', sourceItemId: 'ck-1', targetItemId: 'ck-1', relationType: 'extends', description: 'válida' },
    { id: 'rel-foreign', courseId: 'course-1', sourceItemId: 'ck-1', targetItemId: 'other', relationType: 'extends', description: 'fuera de la lección' }
  ],
  practice: {
    courseId: 'course-1',
    metrics: { totalKnowledgeItemCount: 99, practicedKnowledgeItemCount: 0, attemptCount: 0, completedCount: 0, evaluatedActivitiesCount: 0, outcomesCount: 0, scoreAverage: 0, progressRatio: 0, weakCourseKnowledgeItemIds: ['ck-1', 'other'] },
    units: [],
    lessons: [{ courseId: 'course-1', unitId: 'unit-1', lessonId: 'lesson-1', order: 1, orphanedLessonKnowledgeItemIds: [], totalKnowledgeItemCount: 1, practicedKnowledgeItemCount: 0, attemptCount: 0, completedCount: 0, evaluatedActivitiesCount: 0, outcomesCount: 0, scoreAverage: 0, progressRatio: 0, weakCourseKnowledgeItemIds: [] }],
    orphanedLessonKnowledgeItemIds: [],
    ignoredDuplicateOutcomeKeys: []
  },
  currentPackage: undefined,
  currentSession: undefined
} as unknown as TutorStudyContext;

const compact = compactTutorStudyContext(context) as any;
assert.equal(compact.lesson.knowledgeItems, undefined);
assert.equal(compact.practice.lesson.lessonId, 'lesson-1');
assert.deepEqual(compact.practice.weakKnowledgeItemIds, ['ck-1']);
assert.equal(compact.relations.length, 1, 'Solo debe enviarse la relación de conceptos de la lección.');
assert.equal(compact.relations[0].id, 'rel-valid');
assert.equal(compact.knowledgeItems.length, 1);

const dense = structuredClone(context);
dense.currentPackage = {
  id: 'pkg-1', lessonId: 'lesson-1', status: 'ready', guideKnowledgeItemIds: [],
  activities: Array.from({ length: 87 }, (_, i) => ({
    id: 'a-' + i, kind: 'flashcard', tool: 'flashcards', knowledgeItemIds: ['k-' + i]
  }))
};
for (let index = 0; index < 25; index++) {
  dense.knowledgeItems.push({ ...dense.knowledgeItems[0], id: 'noise-' + index,
    title: 'Tema extraño ' + index, explanation: 'Otros datos '.repeat(70) });
}
dense.knowledgeItems.push({ ...dense.knowledgeItems[0], id: 'story', title: 'Storytelling y datos',
  explanation: 'Los datos adquieren sentido cuando apoyan una historia.' });
const focused = compactTutorStudyContext(dense, '¿Cómo se construye una historia con datos?');
assert.ok(focused.knowledgeItems.length <= 8);
assert.ok(focused.knowledgeItems.some(item => item.id === 'story'));
assert.equal((focused.currentPackage as { activities?: unknown })?.activities, undefined);
assert.ok(JSON.stringify(focused).length < 8500);

console.log('[PASS] El contexto del Tutor se compacta sin duplicar los conocimientos de Lesson.');
console.log('[PASS] La práctica y las relaciones quedan limitadas a la lección actual.');
