import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { SMA_NEXT_VERSION } from "../../src/smaNextTypes";
import type { SmaNextState } from "./exam";

export class SmaNextPreviewStore {
  constructor(private readonly directory: string) {}

  private path(courseId: string, unitId: string) {
    const scope = createHash("sha256").update(JSON.stringify([courseId, unitId])).digest("hex");
    return join(this.directory, scope + ".json");
  }

  async read(courseId: string, unitId: string): Promise<SmaNextState> {
    try {
      const saved = JSON.parse(await readFile(this.path(courseId, unitId), "utf8")) as SmaNextState;
      if (saved.version !== SMA_NEXT_VERSION || !Array.isArray(saved.attempts)) {
        throw new Error("El formato guardado del SMA de prueba no es compatible.");
      }
      return saved;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { version: SMA_NEXT_VERSION, attempts: [] };
      throw error;
    }
  }

  async save(courseId: string, unitId: string, state: SmaNextState): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    const target = this.path(courseId, unitId);
    const temporary = target + "." + randomUUID() + ".tmp";
    try {
      await writeFile(temporary, JSON.stringify(state), { encoding: "utf8", mode: 0o600 });
      await rename(temporary, target);
    } finally {
      await rm(temporary, { force: true });
    }
  }
}
