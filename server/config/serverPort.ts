export function resolveServerPort(envPort: string | undefined = process.env.PORT): number {
  if (envPort === undefined || envPort.trim() === "") {
    return 3000;
  }

  const normalized = envPort.trim();
  if (!/^\d+$/.test(normalized)) {
    throw new Error(
      `Configuración de puerto inválida: process.env.PORT="${envPort}" no es un puerto TCP válido (1-65535).`
    );
  }

  const parsed = Number(normalized);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error(
      `Configuración de puerto inválida: process.env.PORT="${envPort}" no es un puerto TCP válido (1-65535).`
    );
  }

  return parsed;
}
