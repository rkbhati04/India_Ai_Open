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
  // rememberRestrictions reads the original message before dish extraction.
  // Only strip a trailing money limit. Keep time, exclusions and venues intact.
  const food = text.replace(/ (?:under|below|within|up to|at most) (?:rs\.? *|inr *|\u20b9 *)?[1-9]\d*(?:,\d{3})*(?: rupees)?(?: please)?$/, '');
  const suggestion = food.match(/^(?:please )?(?:suggest|recommend|find)(?: me)? (?:some |a )?(?:good |great |best |tasty )?([a-z -]+?)(?: please)?[?]?$/);
  const order = suggestion ?? food.match(/^(?:please )?(?:order|bring me|get me|i(?:'d like| want)(?: to order| to eat)?|can i (?:get|have)) (?:me )?(.{1,90}?)(?: please)?$/);
  if (suggestion && /\b(?:menu|restaurant|restaurants|cuisine|near|nearby|rated|rating|minutes|options|dishes|food|meals|usual|preferences|favorites|favourites|veg|vegetarian|nonveg|jain)\b/.test(suggestion[1])) return;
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
  // A speech recognition substitution in a dish request, never a cart command.
  const query = correct(raw.replace(/\bdose$/, 'dosa'), choices);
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

// Normalize a bounded set of Romanized Hindi commands. Never translate a
// confirmation, cancellation, negation or an uncertain question into a write.
export function hinglish(message: string) {
  const text = message.toLowerCase().trim().replace(/[.!]+$/, '').replace(/\s+/g, ' ');
  if (text.includes('?') || /\b(mat|nahi|nahin|bina|allergy|allergic|avoid|cancel|confirm|haan|yes|lekin)\b/.test(text)) return;
  const quantities: Record<string, string> = { ek: '1', do: '2', teen: '3', chaar: '4', paanch: '5' };
  const add = text.match(/^option (\d+) (?:cart mein )?(?:add kar do|daal do)$/);
  if (add) return 'add option ' + add[1];
  const edit = text.match(/^(?:isko |ise |quantity )?(ek|do|teen|chaar|paanch|\d+) kar do$/);
  if (edit) return 'make it ' + (quantities[edit[1]] ?? edit[1]);
  if (/^(?:mera )?cart dikhao$/.test(text)) return 'cart total';
  if (/^(?:mera )?order (?:ka )?status (?:batao|dikhao)$/.test(text)) return 'order status';
  if (/^(?:order )?review dikhao$/.test(text)) return 'checkout';
  const request = text.match(/^(?:mujhe |mere liye )?(?:(ek|do|teen|chaar|paanch|\d+) )?([a-z -]{3,60}) (?:chahiye|dikhao|milega|order kar do)$/);
  if (!request) return;
  const food = request[2].replace(/^(?:teekha|teekhi|tikha|tikhi) /, 'spicy ');
  if (/\b(order|cart|status|it|this|now|place|repeat|previous|checkout|option|item)\b/.test(food)) return;
  return 'order ' + (request[1] ? (quantities[request[1]] ?? request[1]) + ' ' : '') + food;
}
