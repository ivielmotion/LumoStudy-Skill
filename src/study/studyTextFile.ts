export const STUDY_TEXT_FILE_LIMIT_MB = 20;
const maxFileBytes = STUDY_TEXT_FILE_LIMIT_MB * 1024 * 1024;

export function validateStudyTextFile(file: File): string | undefined {
  if (!/\.txt$/i.test(file.name)) return "Solo se permiten archivos en formato TXT.";
  if (file.size === 0) return "El archivo TXT está vacío.";
  if (file.size > maxFileBytes) return `El archivo TXT supera los ${STUDY_TEXT_FILE_LIMIT_MB} MB.`;
}

export function validateStudyText(text: string): string | undefined {
  const length = text.trim().length;
  if (length === 0) return "El texto de estudio está vacío.";
  if (length < 20) return "El texto de estudio debe tener al menos 20 caracteres.";
}

export async function readStudyTextFile(file: File): Promise<string> {
  const error = validateStudyTextFile(file);
  if (error) throw new Error(error);
  const text = await file.text();
  const contentError = validateStudyText(text);
  if (contentError) throw new Error(contentError);
  return text;
}
