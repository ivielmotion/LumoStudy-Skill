import crypto from "crypto";

function normalizeWords(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

export function buildWordNgramHashes(text: string, size = 6): string[] {
  const words = normalizeWords(text);
  if (size < 2 || words.length < size) return [];
  const hashes = new Set<string>();
  for (let index = 0; index <= words.length - size; index += 1) {
    hashes.add(crypto.createHash("sha256").update(words.slice(index, index + size).join(" ")).digest("hex"));
  }
  return [...hashes];
}

export function countSharedHashes(left: string[], right: string[]): number {
  const rightSet = new Set(right);
  return left.reduce((count, hash) => count + (rightSet.has(hash) ? 1 : 0), 0);
}
