import { resolve } from 'node:path';
import type { Queryable } from '../db/pool.js';

// Only return known food terms. Never embed or replay arbitrary transcript text.
const terms = new Set(('paneer biryani tikka salad curry chicken masala dosa samosa paratha idli sambar khichdi ' +
  'rice dal roti sandwich noodles chaat pizza burger pasta spicy mild starters desserts breakfast lunch dinner ' +
  'chinese indian south north seafood snacks tea coffee upma vada rajma chole jeera fried').split(' '));
function tokens(text: string) {
  return text.toLowerCase().replace(/\b(?:appetizers?|starter)\b/g, 'starters')
    .replace(/\b(?:chilli|fiery|hot)\b/g, 'spicy').replace(/\b(?:sweets?|dessert)\b/g, 'desserts')
    .replace(/\b(?:panneer|panir)\b/g, 'paneer').match(/[a-z]+/g) ?? [];
}
export function explicitPreference(text: string) {
  const value = text.toLowerCase().match(/^i (prefer|love|like|dislike|don't like|do not like|no longer like) ([a-z ]{3,55})[.!]?$/)?.slice(1);
  if (!value) return;
  const words = tokens(value[1]);
  if (!words.length || words.some(w => !terms.has(w))) return;
  return { food: words.join(' '), liked: ['prefer','love','like'].includes(value[0]) };
}

async function loadModel() {
  const { pipeline, env } = await import('@huggingface/transformers');
  env.allowRemoteModels = false;
  env.localModelPath = resolve('node_modules/.cache') + '/';
  const model = await pipeline('feature-extraction', 'twiggy-minilm', {
    local_files_only: true, dtype: 'q8', device: 'cpu', session_options: { intraOpNumThreads: 1 },
  });
  return async (texts: string[]) => {
    const result = await model(texts, { pooling: 'mean', normalize: true });
    return result.tolist() as number[][];
  };
}
let model: ReturnType<typeof loadModel> | undefined;

// One bounded query over this user's preferences. No global nearest-neighbor pool.
export async function rankPreferences(query: string, history: string[], db?: Queryable) {
  const latest = new Map<string, boolean>();
  for (const text of history) {
    const entry = explicitPreference(text);
    // Older transcripts have no per-turn timestamps. Suppress conflicting tastes.
    if (entry) latest.set(entry.food, entry.liked && latest.get(entry.food) !== false);
  }
  const foods = [...latest].filter(([, liked]) => liked).map(([food]) => food).slice(0, 12);
  if (!foods.length) return [];
  const topic = tokens(query).filter(w => terms.has(w));
  if (!topic.length && /preferences|usually like|do i like/i.test(query)) return foods.slice(0, 3);
  const exact = foods.filter(food => topic.some(t => food.split(' ').includes(t)));
  if (process.env.GENIE_SEMANTIC_MEMORY !== 'true') return exact.slice(0, 3);
  try {
    const embed = await (model ??= loadModel());
    const [needle, ...vectors] = await embed([query.slice(0, 150), ...foods]);
    const scores = db
      ? (await db.query<{ score: number }>(
          'select 1 - (v::text::vector <=> $1::vector) as score from jsonb_array_elements($2::jsonb) with ordinality as a(v,i) order by i',
          [JSON.stringify(needle), JSON.stringify(vectors)])).rows.map(row => row.score)
      : vectors.map(row => row.reduce((sum, n, i) => sum + n * needle[i], 0));
    return foods.map((food, i) => ({ food, score: scores[i] }))
      .filter(r => exact.includes(r.food) || r.score >= 0.60)
      .sort((a,b) => b.score - a.score).slice(0, 3).map(r => r.food);
  } catch (error) {
    if (process.env.GENIE_SEMANTIC_STRICT === 'true') throw error;
    // Missing local weights or optional database extension must not break ordering.
    return exact.slice(0, 3);
  }
}
