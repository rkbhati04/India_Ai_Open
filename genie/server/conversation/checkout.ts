import 'server-only';
import type { Client } from '@modelcontextprotocol/client';
import { z } from 'zod';
import { cartSchema } from '../twiggy';
import { HistoryError, type history } from './state';

const previewSchema = z.object({
  related: z.object({
    restaurant: z.string(), status: z.string(), count: z.number(), total: z.number(),
    duplicate: z.boolean(), canUpdate: z.boolean(), decision: z.enum(['separate','update']).optional(),
  }).optional(),
  confirmation_id: z.string().min(1), expires_at: z.string(),
  items: cartSchema.shape.items.nonempty(), total: z.number(), eta_mins: z.number(),
  address: z.string(), warnings: z.array(z.string()),
  requires: z.array(z.enum(['over_budget_confirmed', 'high_value_confirmed'])),
});
const statusSchema = z.object({
  conversation_id: z.uuid(), version: z.number().int(),
  stage: z.enum(['confirm', 'extra', 'invalid', 'placed']),
  closed: z.boolean().optional(), preview: previewSchema, order_id: z.string().optional(),
});
const orderSchema = z.object({
  order_id: z.string(), status: z.string(), total: z.number(), eta_mins: z.number(),
});
type Preview = z.infer<typeof previewSchema>;
type Session = Awaited<ReturnType<typeof history>>;
type Trace = { tool: 'preview_order' | 'place_order' | 'track_order'; input: Record<string, unknown>; ok: boolean }[];

function review(p: Preview, stage: 'confirm' | 'extra') {
  const { confirmation_id: _private, ...preview } = p;
  const related = p.related;
  if (related && !related.decision) {
    const status = related.status === 'PLACED' ? 'is waiting for acceptance' :
      related.status === 'ACCEPTED' ? 'has been accepted' :
      related.status === 'PREPARING' ? 'is being prepared' : 'is out for delivery';
    const existing = related.count > 1
      ? 'You have ' + related.count + ' active orders from ' + related.restaurant + '.'
      : 'Your \u20b9' + related.total + ' order from ' + related.restaurant + ' ' + status + '.';
    const overlap = related.duplicate ? ' The same dish is already on order.' : '';
    const question = related.canUpdate
      ? 'Add your cart to the existing order or start a separate order?'
      : 'Your existing order will stay unchanged. Would you like a separate order?';
    const reply = existing + overlap + '\n' + question +
      (related.canUpdate ? ' Say "update existing order" or "separate order".' : ' Say "separate order" to review it.') +
      ' Say "cancel" to keep your cart.';
    return { reply, summary: reply, checkout: { stage: 'choice', canUpdate: related.canUpdate } };
  }
  const updating = related?.decision === 'update';
  const lines = p.items.map(i => i.quantity + ' \u00d7 ' + i.name + ' \u2014 \u20b9' + i.line_total);
  const question = stage === 'extra'
    ? 'Do you explicitly approve the warnings above and ' + (updating ? 'update' : 'place') + ' this \u20b9' + p.total + ' order?'
    : updating ? 'Do you want to update this order?' : 'Do you want to place this order?';
  // Save a summary without the delivery address. The full preview is returned only to the caller.
  if (related) lines.unshift(updating ? 'Updated order including your original items' : 'Separate new order');
  const summary = [...lines, 'Your total is \u20b9' + p.total + '. Estimated delivery in ' + p.eta_mins + ' minutes.',
    ...p.warnings, 'Valid until ' + new Date(p.expires_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'medium' }) + ' IST' + '.', question].join('\n');
  return { reply: 'Deliver to ' + p.address + '\n' + summary, summary, checkout: { stage, preview } };
}

function notice(stage: string, reply: string) {
  return { reply, summary: reply, checkout: { stage } };
}
function receipt(order: z.infer<typeof orderSchema>) {
  const status: Record<string, string> = {
    PLACED: 'Your order has been placed!',
    ACCEPTED: 'The restaurant has accepted your order.',
    PREPARING: 'The restaurant is preparing your food.',
    OUT_FOR_DELIVERY: 'Your order is on its way.',
    DELIVERED: 'Your order has been delivered.',
    CANCELLED: 'Your order was cancelled.',
  };
  const estimate = ['DELIVERED', 'CANCELLED'].includes(order.status) ? '' :
    '\nEstimated delivery time when you ordered was ' + order.eta_mins + ' minutes.';
  const reply = (status[order.status] ?? 'Your order status is ' + order.status + '.') +
    '\nOrder total \u20b9' + order.total + '.' + estimate + '\nOrder number ' + order.order_id;
  return { reply, summary: reply, checkout: { stage: 'placed', ...order } };
}

const closed = () => notice('invalid', 'This restaurant is closed for orders. I can’t proceed. Choose a dish from another open restaurant using Browse menu.');
const expired = () => notice('invalid', 'No current approval. Say "checkout" to review the live cart first.');
const unknown = () => notice('unknown',
  'I could not verify placement. Ask for "order status" in this chat before starting another order.');

// This path never asks the model to infer consent or supply checkout arguments.
export const loginRequired = () => notice('login_required',
  "Please log in or sign up first to place your order. Don't worry—we've saved your cart details.");

export async function handleCheckout(client: Client, session: Session, message: string,
  trace: Trace, editing: boolean, guest = false) {
  const text = message.trim().toLowerCase().replace(/[.!?]+$/, '').replace(/\s+/g, ' ');
  const start = /^(?:please )?(?:check ?out|(?:preview|review|place|submit) (?:my |the |this )?order|order (?:now|it|this|my food|my cart|everything)|proceed to checkout)(?: please)?$/.test(text);
  const yes = !message.includes('?') && /^(?:yes|yes please|yes,? (?:place|confirm) (?:it|(?:the |my )?order)|confirm(?: order)?|go ahead|i confirm)$/.test(text);
  const placement = /^(?:(?:please|can you|could you|i want to|i would like to|go ahead and) )*(?:(?:place|submit|confirm|complete) (?:my |the |this |an )?order|place it|order (?:now|it|this|my food|my cart|everything|kar do|kardo|krdo))(?: for me| now| please)*$/.test(text);
  if (guest && (placement || (yes && !editing))) return loginRequired();
  const cancel = /^(?:no|no thanks|no, thanks|cancel(?: checkout)?|stop|nevermind|never mind)$/.test(text);
  const status = /^(?:order status|did (?:it|my order) go through|track my order|what(?:'s| is) my order status)$/.test(text);
  const { binding, state, recent } = session;
  const previous = recent.at(-1)?.assistant;
  const decision = message.includes('?') ? undefined :
    /^(?:update (?:my |the )?existing order|add to (?:my |the )?existing order)$/.test(text) ? 'update' :
    /^(?:(?:place|start) (?:a )?)?separate order$/.test(text) ? 'separate' : undefined;
  if (start || decision) {
    const args = { checkout: { ...binding, version: binding.version + 1, decision, constraints: state.constraints } };
    const result = await client.callTool({ name: 'preview_order', arguments: args });
    trace.push({ tool: 'preview_order', input: {}, ok: !result.isError });
    if (result.isError) {
      const first = result.content[0];
      const code = first?.type === 'text' ? JSON.parse(first.text).code : '';
      if (code === 'ORDER_CHANGED') return notice('invalid', 'I could not safely update that order. Nothing changed. Type "checkout" to check the latest status.');
      if (code === 'RESTAURANT_CLOSED') return closed();
      return notice('invalid', code === 'EMPTY_CART' ? 'Your cart is empty. What would you like to add?'
        : 'I could not preview this cart. Check availability, dietary restrictions, budget and delivery time before trying again.');
    }
    return review(previewSchema.parse(result.structuredContent), 'confirm');
  }

  const asked = previous?.endsWith('Say "cancel" to keep your cart.') ||
    previous?.endsWith('Do you want to update this order?') || previous?.endsWith('Do you want to place this order?') ||
    previous?.includes('Do you explicitly approve the warnings above');
  if (!asked && !status && !yes && !cancel) return;
  if (!asked && editing && !status) return; // Separate restaurant-switch prompt.
  const read = async () => statusSchema.nullable().parse((await session.checkout()).checkout);
  const active = await read();
  if (active && active.conversation_id !== binding.conversation_id) throw new HistoryError(409);
  if (asked && yes && active && (active.stage === 'placed' || active.version > binding.version)) {
    throw new HistoryError(409);
  }
  if (status && active?.stage === 'placed' && active.order_id) {
    const args = { order_id: active.order_id };
    const result = await client.callTool({ name: 'track_order', arguments: args });
    trace.push({ tool: 'track_order', input: args, ok: !result.isError });
    return result.isError ? unknown() : receipt(orderSchema.parse(result.structuredContent));
  }
  if (!active || active.stage === 'invalid' || active.stage === 'placed' ||
      active.version !== binding.version || previous !== review(active.preview, active.stage).summary) {
    if (editing && !yes) return;
    if (status) return notice('invalid', 'No verified receipt was found in this chat. Check your orders before retrying.');
    if (yes && active?.closed) return closed();
    if (yes && active?.stage === 'invalid' && active.preview.related?.decision === 'update') {
      return notice('invalid', 'This update is no longer valid. No change was made. Type "checkout" to review the latest options.');
    }
    if (yes || cancel) return expired();
    return;
  }
  const p = active.preview;
  if (cancel || editing) {
    await session.checkout('cancel', p.confirmation_id);
    if (editing && !cancel) return;
    return notice('cancelled', 'Checkout cancelled. Your cart is unchanged.');
  }
  if (p.related && !p.related.decision && yes) {
    await session.checkout('repeat', p.confirmation_id);
    return review(p, active.stage);
  }
  if (!yes) {
    if (status || /^(?:maybe|how much(?: is it)?|what(?:'s| is) (?:my |the )?(?:cart )?total|repeat|show preview)$/.test(text)) {
      await session.checkout('repeat', p.confirmation_id);
      return review(p, active.stage);
    }
    await session.checkout('cancel', p.confirmation_id);
    return { ...notice('cancelled', 'Checkout paused. Nothing was ordered. What would you like to change?'), interrupted: true };
  }
  if (active.stage === 'confirm' && p.requires.length) {
    await session.checkout('extra', p.confirmation_id);
    return review(p, 'extra');
  }

  const flags = {
    high_value_confirmed: p.requires.includes('high_value_confirmed'),
    over_budget_confirmed: p.requires.includes('over_budget_confirmed'),
  };
  const entry = { tool: 'place_order' as const, input: flags, ok: false };
  trace.push(entry);
  try {
    const result = await client.callTool({ name: 'place_order',
      arguments: { ...flags, checkout: binding, confirmation_id: p.confirmation_id } });
    if (result.isError) {
      const first = result.content[0];
      const code = first?.type === 'text' ? JSON.parse(first.text).code : '';
      if (['CHECKOUT_CHANGED', 'CONFIRMATION_USED'].includes(code)) throw new HistoryError(409);
      if (code === 'RESTAURANT_CLOSED') return closed();
      if (code === 'INTERNAL_ERROR') return unknown();
      return expired();
    }
    const order = orderSchema.parse(result.structuredContent);
    entry.ok = true;
    const placed = receipt(order);
    if (p.related?.decision === 'update') {
      placed.reply = placed.summary = 'Your existing order has been updated.\nOrder total \u20b9' + order.total +
        '. Estimated delivery time from the original order is ' + order.eta_mins + ' minutes.\nOrder number ' + order.order_id;
    }
    return placed;
  } catch (error) {
    if (error instanceof HistoryError) throw error;
    // An interrupted HTTP response does not tell us whether the transaction committed.
    // Never retry placement. Reconcile using the receipt on the same confirmation.
    const checked = await read().catch(() => null);
    if (checked?.stage === 'placed' && checked.preview.confirmation_id === p.confirmation_id && checked.order_id) {
      return receipt({ order_id: checked.order_id, status: 'PLACED', total: p.total, eta_mins: p.eta_mins });
    }
    return unknown();
  }
}
