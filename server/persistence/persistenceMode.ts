export type PersistenceMode = 'supabase';

export function getPersistenceMode(): PersistenceMode {
  const mode = process.env.LUMOSTUDY_PERSISTENCE_MODE;
  if (!mode || mode.trim() === "") {
    throw new Error(
      'Configuración de persistencia faltante: LUMOSTUDY_PERSISTENCE_MODE no está definido. Supabase es obligatorio ("supabase").'
    );
  }
  const cleanMode = mode.trim().toLowerCase();
  if (cleanMode === 'supabase') {
    return 'supabase';
  }
  throw new Error(
    `Modo de persistencia inválido: "${mode}". El único modo soportado por LumoStudy es "supabase". El almacenamiento local ha sido retirado.`
  );
}
