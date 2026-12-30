export const topics = ["stock", "shopping", "meals", "recipes", "lists", "home"] as const;
export type KitchenTopic = typeof topics[number];

export function isKitchenTopic(value: string): value is KitchenTopic {
  return topics.some(topic => topic === value);
}
