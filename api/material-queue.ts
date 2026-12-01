import { handleCallback } from "@vercel/queue";
import { getMaterialJobStatus } from "../server/persistence/lessonMaterialJobRepository";
import { runNextMaterialJob } from "../server/study/lessonMaterialWorker";
import type { MaterialQueueMessage } from "../server/study/materialQueueDelivery";

function isPending(status: Awaited<ReturnType<typeof getMaterialJobStatus>>) {
  return status?.state === "queued" || status?.state === "running";
}

export default {
  fetch: handleCallback<MaterialQueueMessage>(async ({ lessonId, materialId }) => {
    if (!isPending(await getMaterialJobStatus(lessonId, materialId))) return;
    await runNextMaterialJob(270_000);
    if (isPending(await getMaterialJobStatus(lessonId, materialId))) {
      throw new Error("El material todavía está pendiente.");
    }
  })
};
