import { SmaPedagogicalMethod, SmaMethodContext } from "./methodContract";

export class SmaMethodRegistry {
  private readonly methods = new Map<string, SmaPedagogicalMethod>();

  register(method: SmaPedagogicalMethod): void {
    const id = method.manifest.id.trim();
    if (!id) throw new Error("Un método SMA debe tener un identificador.");
    if (this.methods.has(id)) throw new Error(`El método SMA '${id}' ya está registrado.`);
    this.methods.set(id, method);
  }

  get(id: string): SmaPedagogicalMethod {
    const method = this.methods.get(id);
    if (!method) throw new Error(`Método SMA no encontrado: ${id}.`);
    return method;
  }

  list(): SmaPedagogicalMethod[] {
    return [...this.methods.values()];
  }

  getEnabled(): SmaPedagogicalMethod[] {
    return this.list();
  }

  getEligible(context: SmaMethodContext): Array<{ method: SmaPedagogicalMethod; score: number; reasons: string[] }> {
    return this.getEnabled()
      .map(method => ({ method, ...method.getEligibility(context) }))
      .filter(candidate => candidate.eligible)
      .sort((a, b) => b.score - a.score || a.method.manifest.id.localeCompare(b.method.manifest.id));
  }
}
