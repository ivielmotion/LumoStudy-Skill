import crypto from "crypto";
import type { KnowledgeItem, SourceFragment } from "../../src/types";

export interface FragmentBatch {
  index: number;
  fragments: SourceFragment[];
  characterCount: number;
}

export interface FragmentBatchOptions {
  maxCharacters?: number;
  overlapFragments?: number;
}

const DEFAULT_MAX_FRAGMENT_CHARACTERS = 1_800;
// Mantener grupos suficientemente pequeños para que el modelo pueda enumerar
// todo el conocimiento sin sacrificar la parte final de documentos densos.
const DEFAULT_MAX_BATCH_CHARACTERS = 4_500;
const DEFAULT_BATCH_OVERLAP = 1;

function normalizeWhitespace(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function splitOversizedText(text: string, maxCharacters: number): string[] {
  const normalized = text.trim();
  if (!normalized) return [];
  if (normalized.length <= maxCharacters) return [normalized];

  const lines = normalized
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);
  const pieces: string[] = [];

  for (const line of lines.length > 0 ? lines : [normalized]) {
    if (line.length <= maxCharacters) {
      pieces.push(line);
      continue;
    }

    const sentences = line
      .split(/(?<=[.!?;:])\s+/)
      .map(sentence => sentence.trim())
      .filter(Boolean);

    for (const sentence of sentences.length > 1 ? sentences : [line]) {
      if (sentence.length <= maxCharacters) {
        pieces.push(sentence);
        continue;
      }

      const words = sentence.split(/\s+/).filter(Boolean);
      let current = "";
      for (const word of words) {
        const candidate = current ? `${current} ${word}` : word;
        if (current && candidate.length > maxCharacters) {
          pieces.push(current);
          current = word;
        } else {
          current = candidate;
        }
      }
      if (current) pieces.push(current);
    }
  }

  const chunks: string[] = [];
  let current = "";
  for (const piece of pieces) {
    const candidate = current ? `${current}\n${piece}` : piece;
    if (current && candidate.length > maxCharacters) {
      chunks.push(current);
      current = piece;
    } else {
      current = candidate;
    }
  }
  if (current) chunks.push(current);

  return chunks;
}

export function segmentDocumentText(
  materialId: string,
  lessonId: string,
  textContent: string,
  maxFragmentCharacters = DEFAULT_MAX_FRAGMENT_CHARACTERS
): SourceFragment[] {
  const normalizedText = textContent.replace(/\r\n?/g, "\n").trim();
  if (!normalizedText) return [];

  const semanticBlocks = normalizedText
    .split(/\n[\t ]*\n+/)
    .map(block => block.trim())
    .filter(Boolean);

  const blockTexts = semanticBlocks.flatMap(block =>
    splitOversizedText(block, maxFragmentCharacters)
  );

  return blockTexts.map((text, index) => {
    const order = index + 1;
    const hash = crypto.createHash("sha256").update(text).digest("hex").substring(0, 10);
    return {
      id: `${materialId}-o${order}-${hash}`,
      materialId,
      lessonId,
      text,
      order
    };
  });
}

export function buildFragmentBatches(
  fragments: SourceFragment[],
  options: FragmentBatchOptions = {}
): FragmentBatch[] {
  if (fragments.length === 0) return [];

  const maxCharacters = Math.max(2_000, options.maxCharacters ?? DEFAULT_MAX_BATCH_CHARACTERS);
  const overlapFragments = Math.max(0, options.overlapFragments ?? DEFAULT_BATCH_OVERLAP);
  const batches: FragmentBatch[] = [];
  let start = 0;

  while (start < fragments.length) {
    let end = start;
    let characterCount = 0;

    while (end < fragments.length) {
      const nextSize = fragments[end].text.length + 80;
      if (end > start && characterCount + nextSize > maxCharacters) break;
      characterCount += nextSize;
      end += 1;
    }

    const selected = fragments.slice(start, end);
    batches.push({
      index: batches.length,
      fragments: selected,
      characterCount
    });

    if (end >= fragments.length) break;
    const nextStart = Math.max(start + 1, end - Math.min(overlapFragments, selected.length - 1));
    start = nextStart;
  }

  return batches;
}

export function validateBatchCoverage(
  fragments: SourceFragment[],
  batches: FragmentBatch[]
): string[] {
  const errors: string[] = [];
  const knownIds = new Set(fragments.map(fragment => fragment.id));
  const coveredIds = new Set<string>();

  for (const batch of batches) {
    if (batch.fragments.length === 0) {
      errors.push(`El grupo ${batch.index + 1} está vacío.`);
    }
    for (const fragment of batch.fragments) {
      if (!knownIds.has(fragment.id)) {
        errors.push(`El grupo ${batch.index + 1} contiene el fragmento desconocido '${fragment.id}'.`);
      }
      coveredIds.add(fragment.id);
    }
  }

  for (const fragment of fragments) {
    if (!coveredIds.has(fragment.id)) {
      errors.push(`El fragmento '${fragment.id}' no fue incluido en ningún grupo.`);
    }
  }

  return errors;
}

export function annotateFragments(fragments: SourceFragment[]): string {
  return fragments
    .map(fragment => `[FRAGMENT_ID: ${fragment.id}]\n${fragment.text}\n[END_FRAGMENT]`)
    .join("\n\n");
}

function sortSourceRefs(refs: string[], orderedFragmentIds: string[]): string[] {
  const positions = new Map(orderedFragmentIds.map((id, index) => [id, index]));
  return Array.from(new Set(refs)).sort((a, b) =>
    (positions.get(a) ?? Number.MAX_SAFE_INTEGER) - (positions.get(b) ?? Number.MAX_SAFE_INTEGER)
  );
}

function areNearDuplicateTitles(left: KnowledgeItem, right: KnowledgeItem): boolean {
  const compatibleTypes = new Set(["concept", "subconcept", "definition", "technical_term"]);
  if (!compatibleTypes.has(left.type) || !compatibleTypes.has(right.type)) return false;
  if (!(left.sourceRefs || []).some(ref => (right.sourceRefs || []).includes(ref))) return false;

  const leftTokens = Array.from(new Set(normalizeWhitespace(left.title).split(" ").filter(Boolean)));
  const rightTokens = Array.from(new Set(normalizeWhitespace(right.title).split(" ").filter(Boolean)));
  const smaller = leftTokens.length <= rightTokens.length ? leftTokens : rightTokens;
  const larger = leftTokens.length <= rightTokens.length ? rightTokens : leftTokens;
  if (smaller.length < 2 || smaller.length / larger.length < 0.65) return false;
  return smaller.every(token => larger.includes(token));
}

export function remapBatchKnowledgeItems(
  items: KnowledgeItem[],
  batchIndex: number
): KnowledgeItem[] {
  const localToTemporary = new Map<string, string>();
  items.forEach((item, index) => {
    localToTemporary.set(item.id, `candidate-b${batchIndex + 1}-${index + 1}`);
  });

  return items.map((item, index) => ({
    ...item,
    id: `candidate-b${batchIndex + 1}-${index + 1}`,
    sourceRefs: Array.from(new Set(item.sourceRefs || [])),
    exampleOfKnowledgeItemIds: Array.isArray(item.exampleOfKnowledgeItemIds)
      ? Array.from(new Set(item.exampleOfKnowledgeItemIds.map(id => localToTemporary.get(id)).filter((id): id is string => Boolean(id))))
      : undefined
  }));
}

export function mergeExactKnowledgeItems(
  items: KnowledgeItem[],
  orderedFragmentIds: string[]
): KnowledgeItem[] {
  const merged: KnowledgeItem[] = [];
  const keyToCanonical = new Map<string, KnowledgeItem>();
  const redirect = new Map<string, string>();

  for (const item of items) {
    const key = `${item.type}|${normalizeWhitespace(item.title)}|${normalizeWhitespace(item.explanation)}`;
    const existing = keyToCanonical.get(key) || merged.find(candidate => areNearDuplicateTitles(candidate, item));
    if (!existing) {
      const clone: KnowledgeItem = {
        ...item,
        sourceRefs: sortSourceRefs(item.sourceRefs || [], orderedFragmentIds),
        exampleOfKnowledgeItemIds: item.exampleOfKnowledgeItemIds
          ? [...item.exampleOfKnowledgeItemIds]
          : undefined
      };
      keyToCanonical.set(key, clone);
      merged.push(clone);
      redirect.set(item.id, clone.id);
      continue;
    }

    redirect.set(item.id, existing.id);
    const importanceRank: Record<KnowledgeItem["importance"], number> = {
      critical: 4,
      high: 3,
      medium: 2,
      low: 1
    };
    if (importanceRank[item.importance] > importanceRank[existing.importance]) {
      existing.importance = item.importance;
      existing.type = item.type;
    }
    if (item.explanation.length > existing.explanation.length) {
      existing.explanation = item.explanation;
    }
    existing.sourceRefs = sortSourceRefs(
      [...(existing.sourceRefs || []), ...(item.sourceRefs || [])],
      orderedFragmentIds
    );
    const mergedExampleTargets = Array.from(new Set([
      ...(existing.exampleOfKnowledgeItemIds || []),
      ...(item.exampleOfKnowledgeItemIds || [])
    ]));
    existing.exampleOfKnowledgeItemIds = mergedExampleTargets.length > 0
      ? mergedExampleTargets
      : undefined;
  }

  return merged.map(item => ({
    ...item,
    exampleOfKnowledgeItemIds: item.exampleOfKnowledgeItemIds
      ? Array.from(new Set(item.exampleOfKnowledgeItemIds.map(id => redirect.get(id) || id)))
      : undefined
  }));
}

export function assignStableKnowledgeItemIds(
  lessonId: string,
  items: KnowledgeItem[],
  orderedFragmentIds: string[]
): KnowledgeItem[] {
  const temporaryToStable = new Map<string, string>();
  const usedIds = new Set<string>();

  for (const item of items) {
    const refs = sortSourceRefs(item.sourceRefs || [], orderedFragmentIds);
    const hashInput = [
      lessonId,
      item.type,
      normalizeWhitespace(item.title),
      normalizeWhitespace(item.explanation),
      item.scope || "",
      refs.join(",")
    ].join("|");
    const hash = crypto.createHash("sha256").update(hashInput).digest("hex").substring(0, 12);
    let stableId = `item-${hash}`;
    let suffix = 2;
    while (usedIds.has(stableId)) {
      stableId = `item-${hash}-${suffix}`;
      suffix += 1;
    }
    usedIds.add(stableId);
    temporaryToStable.set(item.id, stableId);
  }

  return items.map(item => ({
    ...item,
    id: temporaryToStable.get(item.id)!,
    sourceRefs: sortSourceRefs(item.sourceRefs || [], orderedFragmentIds),
    exampleOfKnowledgeItemIds: item.exampleOfKnowledgeItemIds
      ? Array.from(new Set(item.exampleOfKnowledgeItemIds
          .map(id => temporaryToStable.get(id))
          .filter((id): id is string => Boolean(id))))
      : undefined
  }));
}

export function normalizeForCoverage(value: string): string {
  return normalizeWhitespace(value);
}
