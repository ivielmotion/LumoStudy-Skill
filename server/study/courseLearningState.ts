import { 
  Course, 
  CourseUnit, 
  Lesson, 
  CourseKnowledge, 
  StudyActivityOutcome, 
  CourseLearningState,
  KnowledgeRelation
} from "../../src/types";
import { projectPracticeToMastery, aggregatePracticeByHierarchy } from "./masteryDomain";

/**
 * Función pura que construye de forma unificada el CourseLearningState.
 */
export function buildCourseLearningState(input: {
  course: Course;
  units: CourseUnit[];
  lessons: Lesson[];
  courseKnowledge: CourseKnowledge;
  outcomes: StudyActivityOutcome[];
  relations?: KnowledgeRelation[];
}): CourseLearningState {
  const { course, units, lessons, courseKnowledge, outcomes, relations = [] } = input;

  // 1. Validaciones básicas de consistencia
  if (courseKnowledge.courseId !== course.id) {
    throw new Error("El courseId del courseKnowledge no coincide con el del curso.");
  }

  // 2. Reutilizar funciones del dominio aprobadas sin recalcular de forma ad-hoc
  const projection = projectPracticeToMastery(courseKnowledge, outcomes, relations);
  const practice = aggregatePracticeByHierarchy(course, units, lessons, courseKnowledge, outcomes, relations);

  return {
    courseId: course.id,
    practice,
    mastery: projection.snapshots
  };
}
