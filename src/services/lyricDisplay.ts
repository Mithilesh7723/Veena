import Sanscript from '@indic-transliteration/sanscript';
import type { LyricLine } from '@/types/music';

export const displayOptions = ['Auto', 'Devanagari', 'Romanized', 'Gurmukhi', 'Original'] as const;
export type DisplayScript = typeof displayOptions[number];
// The display names describe how to read the lyrics, not translations.
export function readingLabel(script: string) {
  switch (script) {
    case 'Romanized': return 'English';
    case 'Devanagari': return 'Hindi';
    case 'Gurmukhi': return 'Punjabi';
    default: return script;
  }
}

const scripts = ['devanagari', 'bengali', 'gurmukhi', 'gujarati', 'oriya', 'tamil', 'telugu', 'kannada', 'malayalam'];
const names = ['Devanagari', 'Bengali', 'Gurmukhi', 'Gujarati', 'Odia', 'Tamil', 'Telugu', 'Kannada', 'Malayalam'];
const indexOf = (char: string) => Math.floor((char.charCodeAt(0) - 0x900) / 128);
const prefKey = 'veena.lyrics.display';
const votesKey = 'veena.lyrics.choices';
const prefix = 'veena.lyrics.track:';

const scriptCache = new WeakMap<LyricLine[], string>();
export function scriptOf(lines: LyricLine[]) {
  const previous = scriptCache.get(lines);
  if (previous) return previous;
  const counts = new Map<string, number>();
  for (const {text} of lines.slice(0, 20)) {
    for (const char of text.match(/\p{L}/gu) || []) {
      const name = names[indexOf(char)] ?? (/\p{Script=Latin}/u.test(char) ? 'Romanized' : 'Original');
      counts.set(name, (counts.get(name) || 0) + 1);
    }
  }
  const name = [...counts].sort((a,b) => b[1] - a[1])[0]?.[0] ?? 'Original';
  scriptCache.set(lines, name);
  return name;
}

export function readDisplay(): DisplayScript {
  try {
    const value = localStorage.getItem(prefKey) as DisplayScript;
    if (displayOptions.includes(value)) return value;
  } catch {}
  return 'Auto';
}

export function saveDisplay(value: DisplayScript) {
  try { localStorage.setItem(prefKey, value); } catch {}
}

export function preferredScript(value = readDisplay()): Exclude<DisplayScript,'Auto'> {
  if (value !== 'Auto') return value;
  try {
    const choices = JSON.parse(localStorage.getItem(votesKey) || '{}');
    const recent = Object.values(choices).slice(-5);
    for (const option of ['Devanagari','Gurmukhi','Original','Romanized'] as const) {
      if (recent.filter(x => x === option).length >= 3) return option;
    }
  } catch {}
  return 'Romanized';
}

// Convert only runs in a known script. Never send English, mixed punctuation,
// or an ambiguous Latin spelling through a reverse transliterator.
const runs = /[\u0900-\u097f]+|[\u0980-\u09ff]+|[\u0a00-\u0a7f]+|[\u0a80-\u0aff]+|[\u0b00-\u0b7f]+|[\u0b80-\u0bff]+|[\u0c00-\u0c7f]+|[\u0c80-\u0cff]+|[\u0d00-\u0d7f]+/gu;
export function displayLines(lines: LyricLine[], preference: DisplayScript) {
  const target = preferredScript(preference);
  if (target === 'Original') return lines;
  const convert = (text: string) => text.replace(runs, word => {
    const from = scripts[indexOf(word[0])];
    if (from === target.toLowerCase() || !/\p{L}/u.test(word)) return word;
    try {
      if (target !== 'Romanized') return Sanscript.t(word, from, target.toLowerCase()) || word;
      const roman = Sanscript.t(word, from, 'iast', {syncope: ['devanagari','gurmukhi','gujarati'].includes(from)});
      return roman.replace(/[~ṃṁṅñ]/g,'n').replace(/[śṣ]/g,'sh')
        .replace(/cch/g,'chh').replace(/c(?!h)/g,'ch').replace(/piār/g,'pyār')
        .replace(/ṛ/g,'ri').replace(/ā/g,'aa').replace(/ī/g,'i').replace(/ū/g,'u')
        .normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu,'$1') || word;
    } catch { return word; }
  });
  return lines.map(line => ({ ...line, text: convert(line.text),
    ...(line.words ? {words: line.words.map(w => ({ ...w, text: convert(w.text) }))} : {}) }));
}

type Selection = { lines?: LyricLine[]; offset: number; view?: DisplayScript };
function validLine(line: LyricLine) {
  return typeof line?.text === 'string' && Number.isFinite(line.time);
}

export function lyricChoice(id: string): Selection {
  try {
    const saved = JSON.parse(localStorage.getItem(prefix + id) || 'null');
    const lines = saved?.lines;
    const valid = lines === undefined || (Array.isArray(lines) && lines.length > 0 &&
      lines.every(line => validLine(line) && (line.words === undefined ||
        (Array.isArray(line.words) && line.words.every(validLine)))));
    if (valid && Number.isFinite(saved?.offset) && (!saved.view || displayOptions.includes(saved.view))) {
      return saved;
    }
  } catch {}
  return {offset: 0};
}

export function saveChoice(id: string, choice: Selection | null, learn = false) {
  try {
    if (choice) localStorage.setItem(prefix + id, JSON.stringify(choice));
    else localStorage.removeItem(prefix + id);
    if (learn || !choice) {
      const history = JSON.parse(localStorage.getItem(votesKey) || '{}');
      const key = 'track:' + id;
      delete history[key];
      if (choice?.lines) {
        const name = scriptOf(choice.lines);
        history[key] = displayOptions.includes(name as DisplayScript) ? name : 'Original';
      }
      localStorage.setItem(votesKey, JSON.stringify(Object.fromEntries(Object.entries(history).slice(-5))));
    }
    return true;
  } catch { return false; }
}
