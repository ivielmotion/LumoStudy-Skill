import { send } from "@vercel/queue";
import { runNextMaterialJob } from "./lessonMaterialWorker";

export const lessonMaterialTopic = "lumostudy-material";
export type MaterialQueueMessage = { lessonId: string; materialId: string };

export async function wakeMaterialQueue(lessonId: string, materialId: string) {
  if (process.env.VERCEL === "1") {
    await send<MaterialQueueMessage>(lessonMaterialTopic, { lessonId, materialId });
  } else {
    void runNextMaterialJob();
  }
}
