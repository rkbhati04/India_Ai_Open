type Item = { dish_id: string; name: string; price: number; spice_level?: number };
export type Dish = Item & { restaurant_id: string; restaurant?: string };
export type Cart = { restaurant_id: string | null; items: readonly (Item & { quantity: number })[] };
export type Pending =
  | { type: 'switch'; dish_id: string; quantity: number; restaurant_id: string; cartKey: string }
  | { type: 'swap'; dish_id: string }
  | { type: 'target'; action: 'set' | 'increase' | 'decrease' | 'remove'; quantity: number }
  | { type: 'choice'; quantity: number };
export type Resolution =
  | { kind: 'none' }
  | { kind: 'ask'; question: string; pending?: Pending }
  | { kind: 'edit'; args: { dish_id: string; mode: 'set'; quantity: number;
      replace_dish_id?: string; replace_cart?: boolean } }
  | { kind: 'alternatives'; dish_id: string; max_spice_level: number };

const ordinals = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
const numbers = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
function count(word: string) {
  return /^\d+$/.test(word) ? Number(word) : numbers.indexOf(word);
}
function normalize(text: string) {
  return text.toLowerCase().trim().replace(/[.!?]+$/, '').replace(/\s+/g, ' ');
}
function pick<T extends Item>(items: readonly T[], text: string, last?: string): T | undefined {
  const ref = text.replace(/^the /, '');
  if (/^(it|that|this|that one|this one|one)?$/.test(ref)) {
    return last ? items.find(item => item.dish_id === last) : items.length === 1 ? items[0] : undefined;
  }
  const position = ref.replace(/^(option|number|item) /, '').replace(/ (one|item|option)$/, '');
  const index = ordinals.indexOf(position);
  if (index >= 0) return items[index];
  if (position === 'last') return items.at(-1);
  const numeric = position.match(/^#?(\d+)(?:st|nd|rd|th)?$/);
  if (numeric) return items[Number(numeric[1]) - 1];
  const matches = items.filter(item => normalize(item.name) === ref || item.dish_id.toLowerCase() === ref);
  if (matches.length) return matches.length === 1 ? matches[0] : undefined;
  const partial = items.filter(item => (' ' + normalize(item.name) + ' ').includes(' ' + ref + ' '));
  return partial.length === 1 ? partial[0] : undefined;
}

// Cart reads may return rows in a different order from the preceding edit.
function orderedItems(cart: Cart) {
  return [...cart.items].sort((a, b) => a.dish_id.localeCompare(b.dish_id));
}
export function cartKey(cart: Cart, constraints?: unknown) {
  return JSON.stringify([cart.restaurant_id, orderedItems(cart).map(i => [i.dish_id, i.quantity, i.price]), constraints]);
}
function ask(question: string, pending?: Pending): Resolution {
  return pending ? { kind: 'ask', question, pending } : { kind: 'ask', question };
}
function edit(dish_id: string, quantity: number, extra: { replace_dish_id?: string; replace_cart?: boolean } = {}): Resolution {
  if (!Number.isSafeInteger(quantity) || quantity < 0) return ask('What final quantity would you like?');
  return { kind: 'edit', args: { dish_id, quantity, mode: 'set', ...extra } };
}

// Each numbered list keeps its own positions. Never renumber a combined list.
function words(s: string) {
  return normalize(s).replace(/[(),:]/g, ' ').replace(/\s+/g, ' ').trim();
}
function selectDish(ref: string, current: readonly Dish[], earlier: readonly (readonly Dish[])[]) {
  const parts = ref.split(/\s+from\s+/);
  const restaurant = parts[1]?.replace(/^the /, '');
  const match = parts[0].match(/^(?:the )?(?:(?:option|number|item)\s*)?#?(\d+)(?:st|nd|rd|th)?(?:\s+(?:item|option|one))?(?=$|\s|\(|:)(.*)$/);
  const index = match ? Number(match[1]) - 1 : undefined;
  const hint = match && words(match[2]);
  const candidates = new Map<string, Dish>();
  for (const list of [current, ...earlier]) {
    const named = (d: Dish) => !restaurant || normalize(d.restaurant ?? d.restaurant_id) === restaurant;
    const dish = index === undefined ? pick(list.filter(named), parts[0]) : list[index];
    if (!dish || !named(dish) || (hint && words(dish.name) !== hint)) continue;
    if (list === current && !restaurant && !hint) return dish;
    candidates.set(dish.dish_id, dish);
  }
  return candidates.size === 1 ? [...candidates.values()][0] : undefined;
}

// Count portions, never menu positions, prices, time limits or result counts.
export function portions(message: string) {
  const text = normalize(message);
  const explicit = text.match(/^(?:please )?(?:order|get me|bring me) (\w+) (?!options?\b|items?\b)/)?.[1];
  const word = explicit && count(explicit) > 0 ? explicit : text.match(/\bfor (\w+)(?: people| persons| servings)?(?: please)?$/)?.[1];
  const n = count(word ?? '');
  return Number.isSafeInteger(n) && n > 0 && (word === explicit || n <= 10) ? n : 1;
}

// Only user commands can create an edit. Recommendations supply identifiers in display order.
export function resolveAction(message: string, cart: Cart, recommendations: readonly Dish[],
  lastDishId?: string, pending?: Pending, earlier: readonly (readonly Dish[])[] = []): Resolution {
  const text = normalize(message).replace(/^please /, '').replace(/ please$/, '');
  const none = { kind: 'none' } as const;
  if (!text || /\b(no|not|never|don['’]?t|cancel|instead of|except|unless|without)\b/.test(text)) return none;
  const lists = [recommendations, ...earlier];
  if (pending?.type === 'switch' && !message.includes('?') && /^(yes|yes,? switch( restaurants?)?|switch restaurants?|yes,? replace (my |the )?cart)$/.test(text)) {
    const choice = lists.flat().find(d => d.dish_id === pending.dish_id && d.restaurant_id === pending.restaurant_id);
    if (!choice || cartKey(cart) !== pending.cartKey) return ask('Your cart or options changed. Which dish should I add?');
    return edit(choice.dish_id, pending.quantity, { replace_cart: true });
  }

  function add(ref: string, quantity: number): Resolution {
    if (!Number.isSafeInteger(quantity) || quantity < 1) return ask('How many servings should I add?');
    const choice = selectDish(ref, recommendations, earlier);
    if (!choice) return ask('I could not identify a single match in the displayed options. Which dish and restaurant do you mean?', { type: 'choice', quantity });
    if (cart.items.length && choice.restaurant_id !== cart.restaurant_id) {
      const source = lists.flat().find(d => d.restaurant_id === cart.restaurant_id)?.restaurant;
      const contents = cart.items.map(i => i.quantity + ' x ' + i.name).join(', ');
      const total = cart.items.reduce((sum, i) => sum + i.price * i.quantity, 0);
      return ask('Your cart has ' + contents + (source ? ' from ' + source : '') + ' (\u20b9' + total +
        '). Only one restaurant is allowed per order. Replace the entire cart with ' + quantity + ' x ' +
        choice.name + ' from ' + (choice.restaurant ?? choice.restaurant_id) + ' (\u20b9' + choice.price * quantity + ')?', {
        type: 'switch', dish_id: choice.dish_id, restaurant_id: choice.restaurant_id, quantity, cartKey: cartKey(cart),
      });
    }
    const existing = cart.items.find(item => item.dish_id === choice.dish_id);
    return edit(choice.dish_id, quantity + (existing?.quantity ?? 0));
  }
  function change(ref: string, target: Extract<Pending, { type: 'target' }>, items = cart.items): Resolution {
    if (!cart.items.length) return ask('Your cart is empty. What would you like to add?');
    const { action, quantity } = target;
    if (!Number.isSafeInteger(quantity) || quantity < 0 || (quantity === 0 && action !== 'remove' && action !== 'set')) {
      return ask('What final quantity would you like?');
    }
    const item = pick(items, ref, action === 'increase' && !ref ? undefined : lastDishId);
    if (!item) {
      const choices = orderedItems(cart).map((i, index) =>
        (index + 1) + '. ' + i.name + ' (\u20b9' + i.price + ' each, ' + i.quantity + ' in cart)');
      const question = action === 'increase'
        ? 'Which dish should I add ' + (quantity === 1 ? 'one' : quantity) + ' more of?'
        : 'Which item should I change?';
      return ask(question + '\n' + choices.join('\n'), target);
    }
    if (action === 'increase') return edit(item.dish_id, item.quantity + quantity);
    if (action === 'decrease') return edit(item.dish_id, item.quantity - quantity);
    return edit(item.dish_id, action === 'remove' ? 0 : quantity);
  }
  function swap(source: Cart['items'][number], ref: string): Resolution {
    const choice = pick(recommendations, ref);
    if (!choice || choice.restaurant_id !== cart.restaurant_id || choice.dish_id === source.dish_id) {
      return ask('Which other dish from the same restaurant should replace ' + source.name + '?',
        { type: 'swap', dish_id: source.dish_id });
    }
    const existing = cart.items.find(item => item.dish_id === choice.dish_id);
    return edit(choice.dish_id, source.quantity + (existing?.quantity ?? 0), { replace_dish_id: source.dish_id });
  }

  const replacement = text.match(/^(?:swap|replace) (.+?) (?:for|with|to) (.+)$/);
  if (replacement) {
    const item = pick(cart.items, replacement[1], lastDishId);
    if (!item) return ask('Which item in your cart should I replace?');
    if (/^(?:something |a )?(?:less spicy|milder)(?: dish| option)?$/.test(replacement[2])) {
      if (!item.spice_level) return ask('Which alternative would you like instead?');
      return { kind: 'alternatives', dish_id: item.dish_id, max_spice_level: item.spice_level - 1 };
    }
    return swap(item, replacement[2]);
  }
  const set = text.match(/^(?:make|set|change) (.+?) (?:to )?(\w+)$/);
  if (set && count(set[2]) >= 0) return change(set[1], { type: 'target', action: 'set', quantity: count(set[2]) });
  const delta = text.match(/^(increase|decrease|reduce)(?: (?!by )(.+?))?(?: by (\w+))?$/);
  if (delta) return change(delta[2] ?? '', { type: 'target', action: delta[1] === 'increase' ? 'increase' : 'decrease',
    quantity: delta[3] ? count(delta[3]) : 1 });
  const remove = text.match(/^(?:remove|delete)(?: (.+?))?(?: from (?:my |the )?cart)?$/);
  if (remove) {
    const target = { type: 'target', action: 'remove', quantity: 0 } as const;
    if (!remove[1]) return ask('Which item should I remove?', target);
    const amount = remove[1].match(/^(\w+)(?: (.+))?$/);
    if (amount && count(amount[1]) >= 0) return change(amount[2] ?? '', {
      type: 'target', action: 'decrease', quantity: count(amount[1]),
    });
    return change(remove[1], target);
  }
  const more = text.match(/^(?:add )?(\w+) more(?: (.+))?$/);
  if (more && count(more[1]) > 0) return change(more[2] ?? '', { type: 'target', action: 'increase', quantity: count(more[1]) });
  if (pending?.type === 'target') {
    const answer = pending.action === 'increase' ? text.replace(/^add (?=option |item |number )/, '') : text;
    const items = orderedItems(cart);
    if (pick(items, answer) || /^(?:(?:option|item|number) )?#?\d+$/.test(answer)) {
      return change(answer, pending, items);
    }
  }
  const addition = text.match(/^add (.+?)(?: to (?:my |the )?cart)?$/);
  if (addition) {
    const amount = addition[1].match(/^(\w+) (.+)$/);
    if (amount && count(amount[1]) >= 0 && !/^(item|option)$/i.test(amount[2])) return add(amount[2], count(amount[1]));
    return add(addition[1], pending?.type === 'choice' && /^(?:the )?(?:option|item|number|\d+(?:st|nd|rd|th)|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth) /.test(addition[1]) ? pending.quantity : 1);
  }
  if ((pending?.type === 'choice' || pending?.type === 'switch') &&
      (/^(?:the )?(?:(?:item|option|number)\s*)?#?\d+(?:st|nd|rd|th)?(?:\s|$)/.test(text) ||
       (pending.type === 'choice' && selectDish(text, recommendations, earlier)))) {
    return add(text, pending.quantity);
  }
  if (pending?.type === 'swap' && pick(recommendations, text)) {
    const item = cart.items.find(i => i.dish_id === pending.dish_id);
    return item ? swap(item, text) : ask('Your cart changed. Which dish should I replace?');
  }
  return none;
}
