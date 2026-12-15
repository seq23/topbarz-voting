// The emoji reactions under a comment, in the order they show. THE ONE LIST: the page draws it and the
// server accepts only its keys, so another reaction is one more line here. `key` is what is stored;
// `name` is what a screen reader says.
export const REACTIONS = [
  { key: "laugh", emoji: "😂", name: "Laughing" },
  { key: "fire", emoji: "🔥", name: "Fire" },
  { key: "hands", emoji: "🙌", name: "Raised hands" },
];
export const reactionOf = (key) => REACTIONS.find((r) => r.key === key) ?? null;
