export function getScopeContextLabels(scope?: 'lesson' | 'unit' | 'course') {
  const currentScope = scope || 'lesson';
  const scopeName = currentScope === 'unit' ? 'unidad' : currentScope === 'course' ? 'curso' : 'lección';
  const bankTotalLabel = `Banco total de la ${scopeName}`;
  
  const emptyToolHeading = (toolName: string) => `Esta ${scopeName} no contiene ${toolName} en su paquete`;
  
  const emptyBankDescription = (count: number, toolName: string) =>
    `El banco completo de la ${scopeName} contiene ${count} ${toolName} en total. Puedes pulsar "Siguiente Sesión / Rotar" para generar una nueva ronda${toolName === 'actividades Arcade' ? '.' : ' de actividades.'}`;
  
  const emptyPackageMissing = (toolCategory: string) =>
    `El paquete de estudio no contiene ${toolCategory} para esta ${scopeName}.`;

  return {
    scope: currentScope,
    scopeName,
    bankTotalLabel,
    emptyToolHeading,
    emptyBankDescription,
    emptyPackageMissing
  };
}
