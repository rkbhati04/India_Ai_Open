import type { Choice } from './state';

const sweets = new Set('sweet sweets dessert desserts meetha mitha mithai'.split(' '));
const spices = new Set('spicy teekha tikha teekhi chatpata'.split(' '));
const general = new Set((
  "i am i'm want to eat today because craving feel like having show me suggest recommend find " +
  "some something anything thing things dishes options food please for lunch dinner breakfast " +
  "aaj mujhe kuch koi khana hai ka mann kar kro karo do batao dikhao milega kya chahiye " +
  "veg vegetarian jain eggetarian"
).split(' '));

// Match only complete, broad food requests. Unrecognized words may name a
// venue, dish, exclusion or other constraint and must stay on the normal path.
export function craving(text: string) {
  const words = text.replace(/[,.!?]+/g, ' ').trim().replace(/\s+/g, ' ');
  if (/^(?:what (?:kind|kinds|types) of dishes (?:are )?available|what dishes are available|show me (?:some )?dishes)$/.test(words)) {
    return { kind: 'any', hindi: false, limit: 5 } as const;
  }
  const stripped = words.replace(/\b(?:under|below|within|up to|at most) (?:₹\s*|inr )?[1-9]\d*\b(?! *min)/g, ' ');
  const count = stripped.match(/^(?:show|suggest|recommend|find)(?: me)? (one|two|three|[1-9]) /);
  const tokens = stripped.slice(count?.[0].length ?? 0).trim().split(/\s+/);
  if (/^i like /.test(words) || tokens.some(t => !general.has(t) && !sweets.has(t) && !spices.has(t))) return;
  const sweet = tokens.some(t => sweets.has(t));
  const spicy = tokens.some(t => spices.has(t));
  if (sweet === spicy) return;
  const hindi = /\b(?:kuch|koi|aaj|mujhe|meetha|mitha|mithai|teekha|tikha|teekhi|chatpata|kro|karo|batao|dikhao|milega|chahiye)\b/.test(words);
  const limit = count ? Number(count[1]) || ['','one','two','three'].indexOf(count[1]) : 5;
  return { kind: sweet ? 'sweet' : 'spicy', hindi, limit } as const;
}

type Orders = { status: string; restaurant_id: string; items: { dish_id: string }[] }[];

// Orders arrive newest first. Repeated deliveries win, then recency.
export function favorites(orders: Orders) {
  const counts = new Map<string, { venue: string; count: number }>();
  for (const order of orders) {
    if (order.status !== 'DELIVERED') continue;
    for (const id of new Set(order.items.map(item => item.dish_id))) {
      const prior = counts.get(id);
      counts.set(id, { venue: order.restaurant_id, count: (prior?.count ?? 0) + 1 });
    }
  }
  return [...counts].sort((a, b) => b[1].count - a[1].count);
}

// Take familiar dishes first. Fill the remaining slots with new restaurants
// and distinct dishes before showing variants from the same menu.
export function recommend(options: Choice[], past: ReturnType<typeof favorites>, limit: number) {
  const byId = new Map(options.map(d => [d.dish_id, d]));
  const selected: Choice[] = [];
  const venues = new Set<string>(), names = new Set<string>();
  function take(d: Choice, uniqueVenue: boolean, uniqueName: boolean) {
    const name = d.name.toLowerCase().replace(/\s*\([^)]*\)$/, '');
    if (selected.length >= limit || !byId.has(d.dish_id) ||
        (uniqueVenue && venues.has(d.restaurant_id)) || (uniqueName && names.has(name))) return;
    selected.push(d);
    byId.delete(d.dish_id);
    venues.add(d.restaurant_id);
    names.add(name);
  }
  for (const [id] of past) {
    const d = byId.get(id);
    if (d) take(d, false, true);
  }
  const familiar = selected.length;
  for (const d of options) take(d, true, true);
  for (const d of options) take(d, true, false);
  for (const d of options) take(d, false, true);
  for (const d of options) take(d, false, false);
  return { selected, familiar };
}
