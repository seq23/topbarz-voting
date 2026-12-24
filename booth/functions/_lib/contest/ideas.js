// The three starter ideas on the challenge screen. HQ types them; with none typed these fixed house lines show. No model writes them.
export const HOUSE_IDEAS = ["Start with your name and where you are from.", "Say one thing that happened tonight.", "End with a line for your people."];
export const ideasOf = (stored) => { const typed = String(stored || "").split("\n").filter(Boolean); return typed.length ? typed : HOUSE_IDEAS; };
