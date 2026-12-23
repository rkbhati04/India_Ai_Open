import Fuse from 'fuse.js';
import type { Choice } from './state';

const counts = ['zero','one','two','three','four','five','six','seven','eight','nine','ten'];
const number = (s: string) => /^\d+$/.test(s) ? Number(s) : counts.indexOf(s);
const common = 'paneer biryani chicken tikka salad masala samosa dosa paratha khichdi sandwich sambar gulab jamun noodles'.split(' ');

// Only correct search terms. Never fuzzy-match consent, IDs, dietary rules or quantities.
function correct(query: string, choices: Choice[]) {
  const words = [...new Set([...common, ...choices.flatMap(c => c.name.toLowerCase().match(/[a-z]+/g) ?? [])])];
  const index = new Fuse(words, { includeScore: true, threshold: 0.21, ignoreLocation: true });
  return query.replace(/[a-z]{5,}/g, word => {
    if (words.includes(word)) return word;
    const [first, second] = index.search(word, { limit: 2 });
    if (!first || second || Math.abs(word.length - first.item.length) > 1 ||
        word[0] !== first.item[0] || word.at(-1) !== first.item.at(-1)) return word;
    return first.item;
  });
}

export function dishRequest(message: string, choices: Choice[]) {
  const text = message.toLowerCase().trim().replace(/[.!]+$/, '').replace(/\s+/g, ' ');
  const order = text.match(/^(?:please )?(?:order|bring me|get me|i(?:'d like| want)(?: to order| to eat)?|can i (?:get|have)) (?:me )?(.{1,90}?)(?: please)?$/);
  if (!order || /\b(under|without|with|from|below|within|over|status|history|again|and|or|less|more|except|avoid|allergic|budget|no|not|only|just|instead|healthy|light|something|anything|option|item|it|this|that|cancel|checkout|previous|same|usual)\b/.test(order[1])) return;
  const parts = order[1].replace(/^(?:an?|some) /, '').split(' ');
  const start = number(parts[0]), end = number(parts.at(-1)!);
  if (start >= 0 && end >= 0) return;
  const quantity = Math.max(start, end, start < 0 && end < 0 ? 1 : 0);
  if (start >= 0) parts.shift();
  if (end >= 0) {
    parts.pop();
    if (parts.at(-1) === 'for') parts.pop();
  }
  const spicy = parts[0] === 'spicy';
  if (spicy) parts.shift();
  const raw = parts.join(' ').replace(/(samosa|biryani|salad|dosa)s$/, '$1');
  if (!/^[a-z][a-z -]{0,78}$/.test(raw) || /\bfor\b/.test(raw)) return;
  const query = correct(raw, choices);
  return { query, quantity, spicy, corrected: query !== raw };
}

export function diverse(matches: Choice[], limit: number) {
  const seen = new Set<string>();
  const primary: Choice[] = [], rest: Choice[] = [];
  for (const item of matches) {
    const key = item.name.toLowerCase().replace(/\s*\([^)]*\)$/, '');
    (seen.has(key) ? rest : primary).push(item);
    seen.add(key);
  }
  return [...primary, ...rest].slice(0, limit);
}
