// The wolf's voice. It uses only voices that run on this device: some browsers
// also offer online ones, and those would send the words to another company.
const engine = globalThis.speechSynthesis;
let on = false;
let current;
let until = 0;

export function pickVoice(voices, language) {
  const own = voices.filter((v) => v.localService);
  const start = (l) => own.find((v) => v.lang.toLowerCase().replace('_', '-').startsWith(l.toLowerCase()));
  return start(language) ?? start(language.slice(0, 2)) ?? start('en');
}
const voice = () => (engine ? pickVoice(engine.getVoices(), document.documentElement.lang || 'en') : undefined);

// Browsers load their list of voices late, so this waits for it a moment.
export async function voiceOn() {
  for (let i = 0; engine && !voice() && i < 10; i++) await new Promise((r) => setTimeout(r, 100));
  on = Boolean(voice());
  return on;
}
export function voiceOff() { on = false; current = undefined; until = 0; engine?.cancel(); }

// Speaks now, or after the sentence that is being spoken.
export function say(text, { after = false } = {}) {
  if (!on || !text) return;
  if (!after) engine.cancel();
  const line = new SpeechSynthesisUtterance(text);
  line.voice = voice(); line.lang = line.voice.lang; line.pitch = 1.35; line.rate = 1.08;
  line.onend = line.onerror = () => { if (current === line) { current = undefined; until = 0; } };
  current = line;
  // Some browsers never report the end, so nothing waits longer than this.
  until = (after ? Math.max(performance.now(), until) : performance.now()) + 900 + text.length * 85;
  engine.speak(line);
}
export const talking = () => on && Boolean(current) && performance.now() < until;

// How long a step stays before the next. When many wait, it hurries.
export const pace = (waiting) => (waiting > 12 ? 180 : waiting > 5 ? 450 : 1300);
