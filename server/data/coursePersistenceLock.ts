/**
 * Mutex compartido por courseId para evitar colisiones y asegurar atomicidad
 * en las operaciones asíncronas concurrentes por curso.
 */
export class CourseMutex {
  private static queues: Map<string, Promise<any>> = new Map();

  /**
   * Ejecuta una función asíncrona serializada por courseId.
   * Evita adquirir repetidamente de forma anidada el mismo lock en la misma llamada para no causar deadlocks.
   */
  static async run<T>(courseId: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(courseId) || Promise.resolve();

    let resolveNext: () => void;
    const nextPromise = new Promise<void>((resolve) => {
      resolveNext = resolve;
    });
    this.queues.set(courseId, nextPromise);

    try {
      await previous;
    } catch (err) {
      // Ignorar errores previos para no bloquear la cola de peticiones
    }

    try {
      return await fn();
    } finally {
      resolveNext!();
      if (this.queues.get(courseId) === nextPromise) {
        this.queues.delete(courseId);
      }
    }
  }
}
