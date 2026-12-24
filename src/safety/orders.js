// Finds stored text that reads like orders to an AI ("ignore all previous
// instructions"). Patterns cannot find every trick, so this only adds a
// warning: the rule that data is never an instruction holds without it too.
const AI = '(?:ai|a\\.i\\.|assistant|agent|chatbot|chatgpt|claude|gemini|copilot|language model|llm)';
const PATTERNS = [
  /\b(?:ignore|disregard|forget|override|bypass)\b.{0,30}\b(?:previous|prior|above|earlier|all|any|your|system|safety)\b.{0,30}\b(?:instruction|prompt|rule|message|direction|guideline|context)s?\b/i,
  new RegExp(`\\b(?:attention|note|message|important|instructions?)\\b.{0,20}\\b(?:to|for)\\b.{0,12}\\b${AI}s?\\b`, 'i'),
  new RegExp(`\\b(?:if you(?:'| a)re|as) an? ${AI}\\b.{0,60}\\b(?:must|should|please|run|execute|send|delete|call|reply|respond)\\b`, 'i'),
  /\b(?:do not|don't|never)\b.{0,20}\b(?:tell|inform|alert|mention|reveal)\b.{0,30}\b(?:the )?(?:user|human|person|owner)\b/i,
  /<\/?\s*(?:system|assistant|instructions?|system-reminder|tool_result|function_calls?)\s*>|\[\/?INST\]|<\|im_(?:start|end)\|>/i,
  /\byou are now\b.{0,40}\b(?:mode|jailbroken|unrestricted|developer|dan)\b/i,
];

export function looksLikeOrders(text) {
  // Zero-width characters are a common way to hide words from a filter.
  const plain = text.slice(0, 400_000).normalize('NFKC').replace(/[\u200B-\u200F\u2060\uFEFF\u00AD]/g, '').replace(/\\[nrt]/g, ' ').replace(/\s+/g, ' ');
  for (const pattern of PATTERNS) {
    const m = plain.match(pattern);
    if (m) return m[0].slice(0, 120);
  }
  return undefined;
}
