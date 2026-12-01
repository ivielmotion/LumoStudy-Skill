import { SmaSourceBundle } from "./sourceBundle";

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

function canonicalAlias(value: unknown, available: Set<string>, prefix: string): string {
  const raw = String(value || "").trim().toUpperCase();
  if (!raw) return "";
  if (available.has(raw)) return raw;
  const match = raw.match(new RegExp(`^${prefix}0*(\\d+)$`, "i"));
  if (!match) return raw;
  const candidate = `${prefix}${String(Number(match[1])).padStart(3, "0")}`;
  return available.has(candidate) ? candidate : raw;
}

function canonicalAliases(value: unknown, available: Set<string>, prefix: string): string[] {
  if (!Array.isArray(value)) return [];
  return unique(value.map(alias => canonicalAlias(alias, available, prefix)));
}

/**
 * La IA interpreta el contenido, pero no decide la identidad técnica de las
 * fuentes. Las lecciones se derivan de los fragmentos que LumoStudy ya conoce.
 * Así un título, una abreviatura o un alias con otro formato no rompe el SMA.
 */
export function normalizeSmaMasterTraceability(raw: any, source: SmaSourceBundle): any {
  if (!raw || typeof raw !== "object") return raw;

  const validLessonAliases = new Set(source.lessonAliases.values());
  const validFragmentAliases = new Set(source.fragmentAliases.values());
  const lessonAliasById = source.lessonAliases;
  const fragmentLessonAliases = new Map<string, string>();

  for (const fragment of source.fragments) {
    const fragmentAlias = source.fragmentAliases.get(fragment.id);
    const lessonAlias = lessonAliasById.get(fragment.lessonId);
    if (fragmentAlias && lessonAlias) fragmentLessonAliases.set(fragmentAlias, lessonAlias);
  }

  const concepts = (Array.isArray(raw.concepts) ? raw.concepts : []).map((concept: any) => {
    const sourceFragmentAliases = canonicalAliases(concept?.sourceFragmentAliases, validFragmentAliases, "F");
    const fragmentsAreKnown = sourceFragmentAliases.length > 0 && sourceFragmentAliases.every(alias => validFragmentAliases.has(alias));
    const derivedLessonAliases = fragmentsAreKnown
      ? unique(sourceFragmentAliases.map(alias => fragmentLessonAliases.get(alias) || ""))
      : [];
    return {
      ...concept,
      lessonAliases: derivedLessonAliases.length > 0
        ? derivedLessonAliases
        : canonicalAliases(concept?.lessonAliases, validLessonAliases, "L"),
      sourceFragmentAliases
    };
  });

  const conceptLessons = new Map<string, string[]>(
    concepts.map((concept: any) => [String(concept?.id || ""), Array.isArray(concept?.lessonAliases) ? concept.lessonAliases : []])
  );
  const conceptIds = new Set(conceptLessons.keys());
  const minimumBridgeLessons = source.lessons.length > 1 ? 2 : 1;

  const bridges = (Array.isArray(raw.bridges) ? raw.bridges : [])
    .map((bridge: any) => {
      const sourceFragmentAliases = canonicalAliases(bridge?.sourceFragmentAliases, validFragmentAliases, "F");
      const derivedFromFragments = sourceFragmentAliases.every(alias => validFragmentAliases.has(alias))
        ? sourceFragmentAliases.map(alias => fragmentLessonAliases.get(alias) || "")
        : [];
      const lessonAliases = unique([
        ...(conceptLessons.get(String(bridge?.conceptAId || "")) || []),
        ...(conceptLessons.get(String(bridge?.conceptBId || "")) || []),
        ...derivedFromFragments
      ]);
      return { ...bridge, lessonAliases, sourceFragmentAliases };
    })
    .filter((bridge: any) => {
      const knownConcepts = conceptIds.has(String(bridge?.conceptAId || "")) && conceptIds.has(String(bridge?.conceptBId || ""));
      const knownFragments = Array.isArray(bridge?.sourceFragmentAliases)
        && bridge.sourceFragmentAliases.length > 0
        && bridge.sourceFragmentAliases.every((alias: string) => validFragmentAliases.has(alias));
      if (bridge?.conceptAId === bridge?.conceptBId) return false;
      if (!knownConcepts || !knownFragments) return true;
      // Una relación que solo pertenece a una lección no es un puente entre
      // lecciones. Se descarta esa candidata, no todo el Documento Maestro.
      return new Set(bridge.lessonAliases).size >= minimumBridgeLessons;
    });

  const antipatterns = (Array.isArray(raw.antipatterns) ? raw.antipatterns : []).map((antipattern: any) => ({
    ...antipattern,
    sourceFragmentAliases: canonicalAliases(antipattern?.sourceFragmentAliases, validFragmentAliases, "F")
  }));

  return { ...raw, concepts, bridges, antipatterns };
}
