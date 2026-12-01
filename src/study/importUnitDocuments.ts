import { createLesson, submitLessonMaterial } from "../services/api";
import { waitForLessonMaterial } from "../services/lessonMaterialApi";
import { readStudyTextFile } from "./studyTextFile";

const lessonTitleFromFileName = (fileName: string): string => {
  const finalDotIndex = fileName.lastIndexOf('.');
  return finalDotIndex > 0 ? fileName.slice(0, finalDotIndex) : fileName;
};

export async function importUnitDocuments(unitId: string, files: File[], beforeImport: () => void) {
  const failedFileNames: string[] = [];
  const queued: Array<Promise<{ fileName: string; succeeded: boolean }>> = [];
  let attemptedImport = false;

  for (const file of files) {
    try {
      const text = await readStudyTextFile(file);
      if (!attemptedImport) {
        beforeImport();
        attemptedImport = true;
      }
      const lesson = await createLesson(unitId, lessonTitleFromFileName(file.name));
      const response = await submitLessonMaterial(lesson.id, file.name, text);
      queued.push(waitForLessonMaterial(response, lesson.id).then(
        result => ({ fileName: file.name, succeeded: result.stage !== "activities" }),
        error => {
          console.error(`Error procesando ${file.name}:`, error);
          return { fileName: file.name, succeeded: false };
        }
      ));
    } catch (error) {
      console.error(`Error preparando ${file.name}:`, error);
      failedFileNames.push(file.name);
    }
  }

  const results = await Promise.all(queued);
  for (const result of results) if (!result.succeeded) failedFileNames.push(result.fileName);
  return { succeeded: results.filter(result => result.succeeded).length, failedFileNames, attemptedImport };
}
