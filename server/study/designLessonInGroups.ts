import { isSupportKnowledgeType } from "../knowledge/knowledgeRoles";
import type { KnowledgeItem } from "../../src/types";
import type { ValidatedStudyLearningDesign } from "./studyLearningDesign";

export interface GroupDesignResult {
  design?: ValidatedStudyLearningDesign;
  errors: string[];
  outputTruncated?: boolean;
}

export async function designLessonInGroups(
  items: KnowledgeItem[],
  designGroup: (items: KnowledgeItem[]) => Promise<GroupDesignResult>,
  existingTargets: Map<string, string[]>
): Promise<GroupDesignResult> {
  const combined: ValidatedStudyLearningDesign = {
    roleByKnowledgeItemId: {}, masteryTargetsByKnowledgeItemId: {}, groupByKnowledgeItemId: {},
    essentialKnowledgeItemIds: [], componentKnowledgeItemIds: [], supportKnowledgeItemIds: []
  };
  let nextGroupOrder = 0;
  let recentGroup: (typeof combined.groupByKnowledgeItemId)[string] | undefined;
  const illustrationGroups: Array<{ items: KnowledgeItem[]; adjacent?: typeof recentGroup }> = [];
  const batches: Array<{ batch: KnowledgeItem[]; offset: number }> = [];
  for (let offset = 0; offset < items.length; offset += 8) {
    batches.push({ batch: items.slice(offset, offset + 8), offset });
  }
  for (let index = 0; index < batches.length; index++) {
    const { batch, offset } = batches[index];
    if (batch.every(item => isSupportKnowledgeType(item.type))) {
      illustrationGroups.push({ items: batch, adjacent: recentGroup });
      continue;
    }
    const result = await designGroup(batch);
    if (!result.design) {
      if (!result.outputTruncated || batch.length <= 2) return result;
      const middle = Math.ceil(batch.length / 2);
      batches.splice(index + 1, 0,
        { batch: batch.slice(0, middle), offset },
        { batch: batch.slice(middle), offset: offset + middle });
      continue;
    }
    const design = result.design;
    Object.assign(combined.roleByKnowledgeItemId, design.roleByKnowledgeItemId);
    Object.assign(combined.masteryTargetsByKnowledgeItemId, design.masteryTargetsByKnowledgeItemId);
    combined.essentialKnowledgeItemIds.push(...design.essentialKnowledgeItemIds);
    combined.componentKnowledgeItemIds.push(...design.componentKnowledgeItemIds);
    combined.supportKnowledgeItemIds.push(...design.supportKnowledgeItemIds);
    const groups = new Map<string, (typeof design.groupByKnowledgeItemId)[string]>();
    for (const [itemId, group] of Object.entries(design.groupByKnowledgeItemId)) {
      if (!groups.has(group.id)) {
        groups.set(group.id, { ...group, id: `${group.id}-${offset}`, order: nextGroupOrder++ });
      }
      recentGroup = groups.get(group.id)!;
      combined.groupByKnowledgeItemId[itemId] = recentGroup;
    }
  }

  // Prefer explicit evidence links that may span two groups.
  const essential = new Set(combined.essentialKnowledgeItemIds);
  if (!recentGroup || essential.size === 0) return { errors: ["No quedó ningún objetivo de estudio válido."] };
  const firstGroup = Object.values(combined.groupByKnowledgeItemId)[0];
  for (const { items: illustrations, adjacent } of illustrationGroups) {
    for (const item of illustrations) {
      const target = existingTargets.get(item.id)?.find(id => essential.has(id));
      combined.supportKnowledgeItemIds.push(item.id);
      combined.roleByKnowledgeItemId[item.id] = "support";
      combined.masteryTargetsByKnowledgeItemId[item.id] = [];
      combined.groupByKnowledgeItemId[item.id] = target ? combined.groupByKnowledgeItemId[target] : adjacent ?? firstGroup;
    }
  }
  for (const id of combined.supportKnowledgeItemIds) {
    const known = (existingTargets.get(id) ?? []).filter(target => essential.has(target));
    combined.masteryTargetsByKnowledgeItemId[id] = [...new Set([...known, ...combined.masteryTargetsByKnowledgeItemId[id]])];
  }
  return { design: combined, errors: [] };
}
