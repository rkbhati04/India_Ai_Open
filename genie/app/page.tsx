'use client';

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  ArrowRight,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Clock3,
  History,
  Leaf,
  MapPin,
  Menu,
  MessageCircle,
  Minus,
  Plus,
  ReceiptText,
  Search,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  UserRound,
  Utensils,
  Wallet,
  X,
  ShieldCheck,
  Eye,
  EyeOff,
  Flame,
  Timer,
} from 'lucide-react';
import { budgetSuggestion, Dictate, ReadReply, useSpeechPack } from './Voice';
import { LiveOrder } from './LiveOrder';
import { Bowl, Bag } from './art';
import { dishPhoto } from './dishPhoto';

type Transfer = { restored?: boolean; pendingCart?: boolean; conflict?: boolean; reason?: string };
type Profile = {
  pendingCart?: boolean;
  guestCity?: string;
  guestRestaurant?: string;
  email?: string;
  city: string;
  address: string;
  diet: string;
  allergens: string[];
  defaultBudget: number;
};
type Dish = {
  dish_id: string;
  name: string;
  price: number;
  rating?: number;
  restaurant: string;
  eta_mins: number;
  spice_level: number;
};
type Item = { dish_id: string; name: string; quantity: number; price: number; line_total: number };
type Cart = { restaurant_id?: string | null; restaurant_name?: string; items: Item[]; total: number; eta_mins: number | null };
type Order = Cart & {
  order_id: string;
  restaurant: string;
  status: string;
  created_at?: string;
  timeline?: { status: string; at: string }[];
};
type Summary = { id: string; title: string; version: number };
type Restaurant = {
  restaurant_id: string;
  name: string;
  cuisine: string;
  distance_km?: number;
  rating: number;
  eta_mins: number;
};
type Directory = { restaurants?: Restaurant[]; sort?: 'distance' | 'eta' };
type Turn = Directory & { orderId?: string; servingCount?: number; user: string; assistant: string; trace?: { tool: string; ok: boolean }[]; dishes?: Dish[] };
type Reply = Directory & {
  switchPending?: boolean;
  servingCount?: number;
  showsDishes?: boolean;
  reply: string;
  trace: NonNullable<Turn['trace']>;
  recommendations: Dish[];
  version: number;
  conversation_id: string;
  checkout?: {
    stage: string;
    order_id?: string;
    canUpdate?: boolean;
    preview?: Cart & { related?: { decision?: string }; address: string; expires_at: string; requires: string[]; warnings: string[] };
  };
};
type Panel = 'gate' | 'restore' | 'login' | 'signup' | 'preferences' | 'menu' | 'orders' | 'track' | 'history' | 'cart' | 'profile';
const defaults: Profile = {
  city: 'Bengaluru',
  address: 'Bengaluru City Centre',
  diet: 'veg',
  allergens: [],
  defaultBudget: 500,
};
const diets: Record<string, string> = {
  veg: 'Vegetarian',
  nonveg: 'Non-veg',
  jain: 'Jain',
  eggetarian: 'Eggetarian',
};
const cuisines = [
  ['Paneer', 'paneer'],
  ['Biryani', 'biryani'],
  ['Dosa', 'dosa'],
];
const suggestions = [
  { icon: Wallet, text: 'Under \u20b9300', prompt: 'Show me dishes under \u20b9300' },
  { icon: Flame, text: 'Something spicy', prompt: 'Suggest three spicy dishes' },
  { icon: Timer, text: 'Under 30 min', prompt: 'Show me dishes delivered within 30 minutes' },
];
const inr = new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', maximumFractionDigits: 0,
});
const money = (n: number) => inr.format(n);

function DishImage({ name }: { name: string }) {
  const src = dishPhoto(name);
  const [failed, setFailed] = useState('');
  // The adjacent dish label remains available even if the image fails.
  return failed === src ? null : (
    <img alt="" src={src} loading="lazy" decoding="async" onError={() => setFailed(src)} />
  );
}

class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
let tabSession = '';
let accountEvents: BroadcastChannel | undefined;
async function api<T>(name: string, data: object = {}, progress?: (step: string) => void): Promise<T> {
  const res = await fetch('/api/web/' + name, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Twiggy': 'web', ...(tabSession && { 'X-Twiggy-Session': tabSession }), ...(progress && { Accept: 'application/x-ndjson' }) },
    body: JSON.stringify(data),
  });
  if (res.status === 412) {
    window.location.reload();
    throw new ApiError('Your account changed. Refreshing…', 412);
  }
  if (res.ok && res.headers.has('X-Twiggy-Session')) {
    tabSession = res.headers.get('X-Twiggy-Session')!;
    if (name !== 'profile') accountEvents?.postMessage('changed');
  } else if (name === 'profile' && res.status === 401) tabSession = res.headers.get('X-Twiggy-Session') ?? '';
  if (progress && res.body && res.headers.get('content-type')?.includes('ndjson')) {
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      const lines = (buffer + chunk.value).split('\n');
      buffer = lines.pop()!;
      for (const line of lines) {
        const event = JSON.parse(line);
        if (event.tool) progress(event.tool);
        else if (event.status === 200) return event.result;
        else throw new ApiError(event.result.error, event.status);
      }
    }
    throw new Error('Connection interrupted. Check My orders before retrying.');
  }
  const result = await res.json();
  if (!res.ok) throw new ApiError(result.error || 'Please try again.', res.status);
  return result;
}

function Dialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      aria-label={title}
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <section>
        <div className="row">
          <h2>{title}</h2>
          <button aria-label="Close" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </section>
    </dialog>
  );
}

export default function Home() {
  const [visiblePassword, setVisiblePassword] = useState(false);
  const [user, setUser] = useState<Profile>();
  const profile = user ?? defaults;
  const [cart, setCart] = useState<Cart>({ items: [], total: 0, eta_mins: null });
  const [chats, setChats] = useState<Summary[]>([]);
  const [step, setStep] = useState('');
  const [orders, setOrders] = useState<Order[]>([]);
  const [ordersLoaded, setOrdersLoaded] = useState(false);
  const [trackedId, setTrackedId] = useState('');
  const [active, setActive] = useState<Summary>();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [panel, setPanel] = useState<Panel>();
  const [message, setMessage] = useState('');
  const speechPack = useSpeechPack();
  const suggestion = budgetSuggestion(message);
  const [switchPending, setSwitchPending] = useState(false);
  const [pending, setPending] = useState('');
  const [transfer, setTransfer] = useState<Transfer>();
  const [review, setReview] = useState<Reply['checkout']>();
  const [busy, setBusy] = useState(true);
  const [newChatId, setNewChatId] = useState(0);
  const [hint, setHint] = useState('');
  const fresh = !active && !turns.length && !pending;
  useEffect(() => {
    setHint('');
    if (!fresh || !user?.email) return;
    let current = true;
    api<{ hint: { dish: string; restaurant: string } | null }>('hint')
      .then(({ hint }) => {
        if (current && hint) setHint(`Craving ${hint.dish} from ${hint.restaurant} again?`);
      })
      .catch(() => {}); // The starter prompt works without order history.
    return () => { current = false; };
  }, [fresh, user, newChatId]);
  const [error, setError] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);

  function open(name?: Panel) {
    setError('');
    setVisiblePassword(false);
    setPanel(name);
  }
  function reset() {
    setNewChatId(id => id + 1);
    setActive(undefined);
    setTurns([]);
    setReview(undefined);
    setSwitchPending(false);
    setMessage('');
    open();
  }
  function track(orderId?: string) {
    setTrackedId(orderId ?? '');
    open('track');
  }
  function clear() {
    reset();
    setUser(undefined);
    setTransfer(undefined);
    setCart({ items: [], total: 0, eta_mins: null });
    setChats([]);
    setOrders([]);
    setOrdersLoaded(false);
    setTrackedId('');
  }
  async function refresh() {
    const [c, list] = await Promise.all([api<Cart>('cart'), api<{ conversations: Summary[] }>('chats')]);
    setCart(c);
    setChats(list.conversations);
  }
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401 && user && panel !== 'login') clear();
      if (e instanceof ApiError && e.status === 409 && panel !== 'signup') {
        setReview(undefined);
        await refresh().catch(() => {});
      }
      setError(e instanceof Error ? e.message : 'Could not connect to Twiggy.');
    } finally {
      setBusy(false);
      setPending('');
    }
  }
  useEffect(() => {
    if (!('BroadcastChannel' in window)) return;
    accountEvents = new BroadcastChannel('twiggy-account');
    accountEvents.onmessage = () => window.location.reload();
    return () => {
      accountEvents?.close();
      accountEvents = undefined;
    };
  }, []);
  useEffect(() => {
    void run(async () => {
      try {
        const profile = await api<Profile>('profile');
        setUser(profile);
        if (profile.pendingCart) open('restore');
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return;
        throw e;
      }
      await refresh();
    });
  }, []);
  useEffect(() => {
    if ((turns.at(-1)?.dishes?.length || turns.at(-1)?.restaurants?.length) && !pending) {
      end.current?.parentElement?.querySelector('article:last-of-type')?.scrollIntoView({ block: 'start' });
    } else end.current?.scrollIntoView({ block: 'end' });
  }, [turns, pending]);
  useEffect(() => {
    if (!user || busy) return;
    let current = true;
    const sync = () => {
      if (document.hidden) return;
      void api<Cart>('cart')
        .then((next) => {
          if (current) setCart(next);
        })
        .catch(() => {});
    };
    window.addEventListener('focus', sync);
    return () => {
      current = false;
      window.removeEventListener('focus', sync);
    };
  }, [user, busy]);
  useEffect(() => {
    if ((panel !== 'orders' && panel !== 'track') || !user) return;
    let current = true;
    setOrdersLoaded(false);
    const load = () =>
      api<{ orders: Order[] }>('orders')
        .then((data) => {
          if (current) {
            setOrders(data.orders);
            setOrdersLoaded(true);
          }
        })
        .catch(() => {
          if (current) {
            setOrdersLoaded(true);
            setError('Could not refresh orders.');
          }
        });
    void load();
    const timer = setInterval(load, 12000);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [panel, user]);

  async function guest(p: Profile) {
    await api('guest', { city: p.city, diet: p.diet, allergens: p.allergens, budget: p.defaultBudget });
    setUser(await api<Profile>('profile'));
  }
  function send(text: string, label?: string) {
    if (busy || !text.trim()) return;
    open();
    setStep('');
    setPending(label ?? text);
    void run(async () => {
      if (!user) await guest(defaults);
      setMessage(current => current === message ? '' : current);
      const data = await api<Reply>('chat', {
        message: text,
        conversation_id: active?.id,
        version: active?.version,
      }, setStep);
      setReview(data.checkout);
      if (data.checkout?.stage === 'login_required') open('gate');
      setSwitchPending(!!data.switchPending);
      setActive({ id: data.conversation_id, version: data.version, title: active?.title ?? text });
      setTurns((old) => [
        ...old,
        {
          user: label ?? text,
          restaurants: data.restaurants,
          sort: data.sort,
          assistant: data.reply,
          orderId: data.checkout?.order_id,
          trace: data.trace,
          servingCount: data.servingCount,
          dishes: data.showsDishes ? data.recommendations : undefined,
        },
      ]);
      setPending('');
      await refresh();
    });
  }
  function history(summary: Summary) {
    void run(async () => {
      const chat = await api<Summary & { messages: Turn[] }>('history', { id: summary.id });
      reset();
      setActive(chat);
      setTurns(chat.messages);
      await refresh();
    });
  }
  function cancelOrder(orderId: string) {
    if (confirm('Cancel this order?'))
      void run(async () => {
        await api('cancel', { id: orderId });
        setOrders((await api<{ orders: Order[] }>('orders')).orders);
      });
  }
  async function afterAuth(result: Transfer) {
    clear();
    setTransfer(result);
    setUser(await api<Profile>('profile'));
    await refresh();
    if (result.pendingCart) {
      open('restore');
      return;
    }
    if (!result.restored) return;
    // Never replay the guest's yes or send their conversation/confirmation ID.
    const data = await api<Reply>('chat', { message: 'checkout' }, setStep);
    setActive({ id: data.conversation_id, version: data.version, title: 'Checkout' });
    setReview(data.checkout);
    setTurns([{ user: 'Review restored cart', assistant: data.reply, trace: data.trace }]);
    await refresh();
  }
  function restore(choice: 'merge' | 'replace' | 'keep', delivery?: { city: string; address: string }) {
    void run(async () => afterAuth(await api<Transfer>('restore', { choice, delivery })));
  }
  const guestCity = profile.guestCity;
  const replaceSavedCart = !!cart.items.length && cart.restaurant_id !== profile.guestRestaurant;
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const account = { email: data.get('email'), password: data.get('password') };
    const prefs = {
      city: String(data.get('city')),
      address: String(data.get('address')),
      allergens: data.getAll('allergens').map(String),
      diet: String(data.get('diet')),
      defaultBudget: Number(data.get('budget')),
    };
    void run(async () => {
      if (panel === 'preferences') {
        if (!user) await guest(prefs);
        setUser(await api<Profile>('update', prefs));
      } else {
        const result = await api<Transfer>(
          panel === 'signup' ? 'signup' : 'login',
          panel === 'signup' ? { ...prefs, ...account } : account,
        );
        return afterAuth(result);
      }
      reset();
      await refresh();
    });
  }

  const count = cart.items.reduce((n, i) => n + i.quantity, 0);
  const tracked = orders.find((o) => o.order_id === trackedId);
  const waiting = review?.stage === 'confirm' || review?.stage === 'extra';
  const checkoutPreview = review?.preview;
  const updating = checkoutPreview?.related?.decision === 'update';
  const login = panel === 'login';
  const accountName = user?.email ?? 'Guest session';
  const recent = (
    <>
      <button
        className="primary new"
        disabled={busy}
        onClick={() => {
          reset();
          field.current?.focus();
        }}
      >
        <Plus /> New order chat
      </button>
      <div className="label">
        <History /> Recent chats
      </div>
      <div className="recents">
        {chats.map((c) => (
          <button
            key={c.id}
            disabled={busy}
            className={active?.id === c.id ? 'selected' : ''}
            onClick={() => history(c)}
          >
            <MessageCircle />
            <span>{c.title}</span>
          </button>
        ))}
        {!chats.length && <p>Your order chats will appear here.</p>}
      </div>
      <div className="bottom">
        <button onClick={() => open('preferences')}>
          <SlidersHorizontal />
          Genie preferences
        </button>
        {panel === 'history' && (
          <button onClick={() => open('orders')}>
            <ReceiptText />
            My orders
          </button>
        )}
        <button className="account" aria-label="Account" disabled={busy}
          title={user?.email} onClick={() => open(user ? 'profile' : 'login')}>
          <span className="avatar">
            <UserRound />
          </span>
          <span>
            {user ? accountName : 'Sign in'}
            <small>{user?.email ? 'Signed in · ' + profile.city : user ? 'Sign in or create account' : 'Save your chats'}</small>
          </span>
          <ChevronRight />
        </button>
      </div>
    </>
  );
  const basket = (
    <>
      <div className="row basketTitle">
        <h2>
          <ShoppingBag />
          Your cart
        </h2>
        <span className="counter">{count}</span>
      </div>
      {user?.pendingCart && (
        <button className="link" disabled={busy} onClick={() => open('restore')}>Restore saved guest cart</button>
      )}
      {!count ? (
        <div className="empty">
          <Bag />
          <h3>Your cart is empty</h3>
          <p>Ask Genie for ideas or browse the menu to add a dish.</p>
          <button className="link" onClick={() => open('menu')}>
            Browse menu <ArrowRight />
          </button>
        </div>
      ) : (
        <div className="cartBody">
          {cart.restaurant_name && <strong>{cart.restaurant_name}</strong>}
          {cart.items.map((i) => (
            <div className="item" key={i.dish_id}>
              <strong className="dishLabel"><DishImage name={i.name} />{i.name}</strong>
              <div className="row">
                <span>{money(i.line_total)}</span>
                <div className="stepper">
                  <button
                    disabled={busy}
                    aria-label={'Decrease ' + i.name}
                    onClick={() => send('Decrease ' + i.dish_id + ' by 1')}
                  >
                    <Minus />
                  </button>
                  {i.quantity}
                  <button
                    disabled={busy}
                    aria-label={'Increase ' + i.name}
                    onClick={() => send('Increase ' + i.dish_id + ' by 1')}
                  >
                    <Plus />
                  </button>
                </div>
              </div>
            </div>
          ))}
          <p>
            <Clock3 /> Delivery in {cart.eta_mins} min
          </p>
          <h3 className="row">
            Total <span>{money(cart.total)}</span>
          </h3>
          {cart.total > profile.defaultBudget && (
            <p className="warning">Above your {money(profile.defaultBudget)} budget</p>
          )}
          <button className="primary" disabled={busy} onClick={() => send('checkout')}>
            Review order <ArrowRight />
          </button>
        </div>
      )}
    </>
  );
  const preferences = (
    <div className="box prefs">
      <div className="row">
        <h3>Genie preferences</h3>
        <button className="link" onClick={() => open('preferences')}>
          Edit
        </button>
      </div>
      <div className="tags">
        <span className="green">
          <Leaf />
          {diets[profile.diet]}
        </span>
        <span>
          <Wallet />
          {money(profile.defaultBudget)} budget
        </span>
        {profile.allergens.map((a) => (
          <span key={a}>No {a.replace('_', ' ')}</span>
        ))}
      </div>
      <p>
        <ShieldCheck />
        Genie checks your diet and allergens before adding dishes.
      </p>
    </div>
  );
  const errorBox = error && (
    <div role="alert">
      {error}
      <button aria-label="Dismiss" onClick={() => setError('')}>
        <X />
      </button>
    </div>
  );
  const titles = {
    gate: 'Your cart is saved',
    restore: 'Restore your guest cart',
    login: 'Welcome back',
    signup: 'Create your account',
    preferences: 'Genie preferences',
    menu: 'Browse menu',
    orders: 'My orders',
    track: 'Track order',
    cart: 'Order summary',
    history: 'Chats',
    profile: 'Your account',
  };
  return (
    <>
      <header>
        <button aria-label="Open chats" className="mobile" onClick={() => open('history')}>
          <Menu />
        </button>
        <button className="brand" disabled={busy} onClick={reset}>
          <Bowl />
          Twiggy <em>&amp;</em> Genie
        </button>
        <button className="location" onClick={() => open('preferences')}>
          <MapPin />
          <span>
            Deliver to <b>{profile.city}</b>
          </span>
          <ChevronDown />
        </button>
        <nav>
          <button onClick={() => open('menu')}>
            <Utensils />
            Browse menu
          </button>
          <button onClick={() => open('orders')}>
            <ReceiptText />
            Orders
          </button>
        </nav>
        <button className="mobile cartIcon" aria-label="Open cart" onClick={() => open('cart')}>
          <ShoppingBag />
          {count || ''}
        </button>
      </header>
      <main>
        <aside className="left">{recent}</aside>
        <section className="chat">
          <div className="feed" aria-live="polite">
            {!turns.length && !pending ? (
              <div className="welcome">
                <div className="seal">
                  <span />
                  <Bowl />
                  <span />
                </div>
                <h1>
                  What are you <em>craving</em> today?
                </h1>
                <p>Tell Genie what you're in the mood for, or pick a favourite.</p>
                <div className="gallery">
                  {cuisines.map(([name, image]) => (
                    <button key={name} disabled={busy} onClick={() => send('Browse menu for ' + name)}>
                      <img src={'/food/' + image + '.jpg'} alt="" />
                      <span>
                        {name}
                        <ArrowRight />
                      </span>
                    </button>
                  ))}
                </div>
                <div className="suggestions">
                  {suggestions.map(({ icon: Icon, text, prompt }) => (
                    <button key={text} disabled={busy} onClick={() => send(prompt)}>
                      <Icon />
                      {text}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="messages">
                {turns.map((turn, i) => (
                  <article key={i}>
                    <div className="bubble">{turn.user}</div>
                    <div className="speaker">
                      <Sparkles />
                      Genie
                      {i === turns.length - 1 && !pending && <ReadReply text={turn.assistant} />}
                    </div>
                    {!!turn.trace?.length && (
                      <details>
                        <summary>
                          What Genie did ({turn.trace.length} {turn.trace.length === 1 ? 'step' : 'steps'})
                        </summary>
                        {turn.trace.map((t, j) => (
                          <div key={j}>
                            {t.ok ? <Check /> : <X />}
                            {t.tool.replaceAll('_', ' ')}
                          </div>
                        ))}
                      </details>
                    )}
                    {turn.restaurants?.length ? (
                      <div className="directory">
                        <h3>Restaurants in {profile.city}</h3>
                        <p>{turn.sort === 'distance' ? 'Nearest first' : 'Fastest delivery first'} &middot; Open with matching dishes</p>
                        {turn.restaurants.map(r => (
                          <button key={r.restaurant_id} disabled={busy}
                            onClick={() => send('Show menu ' + r.restaurant_id, 'Show menu for ' + r.name)}>
                            <span>
                              <strong>{r.name}</strong>
                              <small>{r.cuisine} &middot; &#9733; {r.rating.toFixed(1)}
                                {r.distance_km !== undefined && ' / ' + r.distance_km.toFixed(1) + ' km'}
                                {' / from ' + r.eta_mins + ' min'}</small>
                            </span>
                            <span className="link">Menu <ChevronRight /></span>
                          </button>
                        ))}
                      </div>
                    ) : turn.dishes?.length ? (
                      <>
                        {new Set(turn.dishes.map(d => d.restaurant)).size === 1 &&
                          <h3 className="restaurantName">{turn.dishes[0].restaurant}</h3>}
                        <p>
                          {turn.assistant.includes('Which replacement')
                            ? 'Which replacement would you like?'
                            : turn.assistant.startsWith('Checkout paused.') || turn.assistant.split('\n')[0].includes('?') ? turn.assistant.split('\n')[0] : 'Here are your matches.'}
                        </p>
                        <div className="results">
                          {turn.dishes.map((d, j) => (
                            <div className="dish" key={d.dish_id}>
                              <DishImage name={d.name} />
                              <div>
                                <strong>
                                  {j + 1}. {d.name}
                                </strong>
                                <small>
                                  <b className="restaurantName">{d.restaurant}</b> &middot; {d.eta_mins} min
                                  {d.rating !== undefined && <> &middot; &#9733; {d.rating.toFixed(1)}</>}
                                </small>
                                <div className="row">
                                  <b>{money(d.price)}</b>
                                  {(i === turns.length - 1 || !turn.assistant.includes('Which replacement')) && (
                                    <button
                                      disabled={busy}
                                      onClick={() =>
                                        i !== turns.length - 1
                                          ? send('Add ' + d.dish_id, 'Add ' + d.name + ' from ' + d.restaurant)
                                          : send(
                                          (turn.assistant.includes('Which replacement') ? '' : 'Add ') +
                                            'option ' +
                                            (j + 1),
                                        )
                                      }
                                    >
                                      <Plus />
                                      {turn.assistant.includes('Which replacement') ? 'Swap' : turn.servingCount && turn.servingCount > 1 && i === turns.length - 1 ? 'Add ' + turn.servingCount : 'Add'}
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                        <small>Photos are illustrative.</small>
                      </>
                    ) : i === turns.length - 1 && checkoutPreview ? (
                      <div className="review">
                        <h3>{review?.stage === 'extra' ? 'Additional approval' : updating ? 'Review updated order with original items' : checkoutPreview.related ? 'Review separate order' : 'Review your order'}</h3>
                        {cart.restaurant_name && <strong>{cart.restaurant_name}</strong>}
                        {checkoutPreview.items.map((item) => (
                          <div className="row" key={item.dish_id}>
                            <span className="dishLabel">
                              <DishImage name={item.name} />
                              {item.quantity} &times; {item.name}
                            </span>
                            <b>{money(item.line_total)}</b>
                          </div>
                        ))}
                        <div className="row">
                          <strong>Total</strong>
                          <strong>{money(checkoutPreview.total)}</strong>
                        </div>
                        <p>
                          <MapPin /> {checkoutPreview.address}
                        </p>
                        <p>
                          <Clock3 /> Estimated delivery in {checkoutPreview.eta_mins} minutes
                        </p>
                        {checkoutPreview.warnings.map((w) => (
                          <p className="warning" key={w}>
                            {w}
                          </p>
                        ))}
                        <small>
                          Review expires at {new Date(checkoutPreview.expires_at).toLocaleTimeString('en-IN')}
                        </small>
                        <b>
                          {review?.stage === 'extra'
                            ? updating ? 'Approve these warnings and update your order?' : 'Approve these warnings and place your order?'
                            : updating ? 'Ready to update this order?' : 'Ready to place this order?'}
                        </b>
                      </div>
                    ) : (
                      <p className="answer">{turn.assistant}</p>
                    )}
                    {turn.orderId && !turns.slice(i + 1).some(later => later.orderId === turn.orderId) && (
                      <LiveOrder key={turn.orderId} id={turn.orderId} />
                    )}
                  </article>
                ))}
                {switchPending && !pending && (
                  <div className="actions">
                    <button className="primary" disabled={busy} onClick={() => send('Yes, switch restaurants')}>
                      Replace cart
                    </button>
                    <button disabled={busy} onClick={() => send('Keep my cart')}>Keep my cart</button>
                  </div>
                )}
                {review?.stage === 'login_required' && !pending && (
                  <button className="link" disabled={busy} onClick={() => open('gate')}>Log in or sign up to continue</button>
                )}
                {review?.stage === 'choice' && !pending && (
                  <div className="actions">
                    {review.canUpdate && <button disabled={busy} onClick={() => send('Update existing order')}>Update existing order</button>}
                    <button disabled={busy} onClick={() => send('Separate order')}>Separate order</button>
                    <button disabled={busy} onClick={() => send('Cancel')}>Keep cart</button>
                  </div>
                )}
                {waiting && !pending && (
                  <div className="actions">
                    <button className="primary" disabled={busy} onClick={() => send('yes')}>
                      {review?.stage === 'extra'
                        ? updating ? 'Approve warnings & update order' : 'Approve warnings & place order'
                        : review?.preview?.requires.length
                          ? 'Continue to warnings'
                          : updating ? 'Yes, update order' : 'Yes, place order'}
                    </button>
                    <button disabled={busy} onClick={() => send('cancel')}>
                      Cancel
                    </button>
                  </div>
                )}
                {review?.stage === 'placed' && (
                  <button className="link" onClick={() => track(review.order_id)}>
                    Track order <ArrowRight />
                  </button>
                )}
                {pending && (
                  <>
                    <div className="bubble">{pending}</div>
                    <div className="speaker">
                      <Sparkles />
                      {!user ? 'Connecting to Twiggy. The first visit can take up to a minute…'
                        : step ? 'Working on ' + step.replaceAll('_', ' ') + '...' : 'Checking with Twiggy...'}
                    </div>
                  </>
                )}
              </div>
            )}
            <div ref={end} />
          </div>
          <footer>
            {!panel && errorBox}
            {suggestion && !busy && <button type="button" className="link" onClick={() => {
              setMessage(suggestion);
              field.current?.focus();
            }}>Did you mean “{suggestion}”?</button>}
            <form
              className="composer"
              onSubmit={(e) => {
                e.preventDefault();
                send(message.trim());
              }}
            >
              <Dictate key={active?.id ?? 'new'} local={speechPack.local} disabled={busy} onError={setError}
                onText={(text, previous) => {
                  // This callback captures the draft at microphone start. Manual edits win.
                  const draft = (speech: string) => [message, speech].filter(Boolean).join(' ').slice(0, 1500);
                  setMessage(current => current === draft(previous) ? draft(text) : current);
                  field.current?.focus();
                }} />
              <input
                aria-label="Message Genie"
                ref={field}
                placeholder={fresh ? hint || 'Try asking for something spicy under ₹300' : 'Ask Genie for recommendations…'}
                maxLength={1500}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
              />
              <button aria-label="Send message" disabled={busy || !message.trim()}>
                <ArrowUp />
              </button>
            </form>
            <small>
              {user
                ? 'Simulated orders \u00b7 Review your cart before confirming.'
                : 'Start as a guest or sign in to save your chats.'}
            </small>
          </footer>
        </section>
        <aside className="right">
          <div className="box">{basket}</div>
          {preferences}
        </aside>
      </main>

      {panel && (
        <Dialog title={titles[panel]} close={() => open()}>
          {errorBox}
          {panel === 'gate' && (
            <div className="gate">
              <p>{turns.at(-1)?.assistant}</p>
              <div className="actions">
                <button className="primary" disabled={busy} onClick={() => open('login')}>Log In</button>
                <button className="secondary" disabled={busy} onClick={() => open('signup')}>Sign Up</button>
              </div>
              <button className="link" onClick={() => open()}>Continue browsing</button>
            </div>
          )}
          {panel === 'restore' && guestCity && (
            <form className="settings" onSubmit={e => {
              e.preventDefault();
              const address = String(new FormData(e.currentTarget).get('address')).trim();
              if (!address) return setError('Enter your delivery address in ' + guestCity + '.');
              restore(replaceSavedCart ? 'replace' : 'merge', { city: guestCity, address });
            }}>
              <p>Your guest cart is in {guestCity}. Your account delivers to {profile.city}.</p>
              {replaceSavedCart && <p>Switching will replace your cart from {cart.restaurant_name} ({money(cart.total)}).</p>}
              {transfer?.reason && !transfer.conflict && <p>{transfer.reason}</p>}
              <label>
                Delivery address in {guestCity}
                <input name="address" required maxLength={200} autoComplete="street-address" />
              </label>
              <button className="primary" disabled={busy}>
                Save {guestCity} address and {replaceSavedCart ? 'replace account cart' : 'restore cart'}
              </button>
              <button type="button" className="link" disabled={busy} onClick={() => restore('keep')}>
                Keep {profile.city} and discard guest cart
              </button>
            </form>
          )}
          {panel === 'restore' && !guestCity && (
            <>
              <p>{transfer?.conflict
                ? 'Your account has a cart from another restaurant. Which cart would you like to keep?'
                : transfer?.reason || 'Your guest cart is saved separately. Try restoring it to your account.'}</p>
              {cart.restaurant_name && <p>Account cart · {cart.restaurant_name} · {money(cart.total)}</p>}
              <button className="primary" disabled={busy} onClick={() => restore(transfer?.conflict ? 'replace' : 'merge')}>
                {transfer?.conflict ? 'Replace account cart with guest cart' : 'Retry restore'}
              </button>
              <button className="link" disabled={busy} onClick={() => restore('keep')}>Keep account cart and discard guest cart</button>
              <button className="link" disabled={busy} onClick={() => open('preferences')}>Edit delivery preferences</button>
            </>
          )}
          {panel === 'history' && recent}
          {panel === 'cart' && (
            <>
              {basket}
              {preferences}
            </>
          )}
          {panel === 'menu' && (
            <>
              <form
                className="search"
                onSubmit={(e) => {
                  e.preventDefault();
                  const q = String(new FormData(e.currentTarget).get('q')).trim();
                  send('Browse menu' + (q ? ' for ' + q : ''));
                }}
              >
                <Search />
                <input
                  autoFocus
                  maxLength={100}
                  name="q"
                  placeholder="Dish, cuisine or restaurant"
                  aria-label="Search menu"
                />
                <button disabled={busy}>Search</button>
              </form>
              <div className="suggestions">
                {['Paneer', 'Biryani', 'Dosa', 'Jeera Rice', 'Dal', 'Naan', 'Pizza', 'Chaat'].map((q) => (
                  <button disabled={busy} key={q} onClick={() => send('Browse menu for ' + q)}>
                    {q}
                  </button>
                ))}
              </div>
              <button className="primary" disabled={busy} onClick={() => send('Browse menu')}>
                See nearby restaurants <ArrowRight />
              </button>
            </>
          )}
          {panel === 'track' && (
            !tracked ? (
              <p>
                {ordersLoaded
                  ? 'This order was not found. Open My orders for your order history.'
                  : 'Loading order details…'}
              </p>
            ) : (
              <div className="trackOrder">
                {tracked.items.map((item) => (
                  <div className="trackDish" key={item.dish_id}>
                    <DishImage name={item.name} />
                    <div className="trackDishInfo">
                      <div className="row">
                        <strong>{item.name}</strong>
                        <b>{money(item.line_total)}</b>
                      </div>
                      {item.quantity > 1 && (
                        <small>{item.quantity} × {money(item.price)} each</small>
                      )}
                    </div>
                  </div>
                ))}
                <div className="trackMeta">
                  <div className="trackRestaurant">
                    <span className="trackIcon"><Utensils /></span>
                    <div>
                      <strong className="restaurantName">{tracked.restaurant}</strong>
                      <div className="orderNo">
                        <span>Order no.</span>
                        <b>{tracked.order_id}</b>
                      </div>
                    </div>
                  </div>
                  <div className="trackStatus">
                    <LiveOrder id={tracked.order_id} status={tracked.status} />
                    <p className="trackEta">
                      <Timer /> Estimated delivery in {tracked.eta_mins} min
                    </p>
                  </div>
                  <dl className="trackDetails">
                    <div>
                      <dt>Order total</dt>
                      <dd>{money(tracked.total)}</dd>
                    </div>
                    <div>
                      <dt>Deliver to</dt>
                      <dd>{profile.address}</dd>
                    </div>
                    {tracked.created_at && (
                      <div>
                        <dt>Placed</dt>
                        <dd>
                          {new Date(tracked.created_at).toLocaleString('en-IN', {
                            dateStyle: 'medium',
                            timeStyle: 'short',
                          })}
                        </dd>
                      </div>
                    )}
                  </dl>
                  {['PLACED', 'ACCEPTED'].includes(tracked.status) && (
                    <div className="trackFooter">
                      <button
                        className="trackCancel"
                        disabled={busy}
                        onClick={() => cancelOrder(tracked.order_id)}
                      >
                        Cancel order
                      </button>
                      <small>You can cancel before preparation starts.</small>
                    </div>
                  )}
                </div>
              </div>
            )
          )}
          {panel === 'orders' && (
            <>
              {!orders.length && <p>No orders to show yet.</p>}
              {orders.map((o) => (
                <div className="order" key={o.order_id}>
                  <div className="row">
                    <strong>{o.restaurant}</strong>
                    <b>{money(o.total)}</b>
                  </div>
                  {o.items.map((i) => (
                    <p className="dishLabel" key={i.dish_id}>
                      <DishImage name={i.name} />{i.quantity} &times; {i.name}
                    </p>
                  ))}
                  <small>{o.order_id}</small>
                  <div className="row">
                    <b>{o.status.replaceAll('_', ' ')}</b>
                    {['PLACED', 'ACCEPTED'].includes(o.status) && (
                      <button
                        className="link"
                        disabled={busy}
                        onClick={() => cancelOrder(o.order_id)}
                      >
                        Cancel order
                      </button>
                    )}
                  </div>
                </div>
              ))}
              <button className="link" onClick={() => open('menu')}>
                Browse menu <ArrowRight />
              </button>
            </>
          )}
          {panel === 'profile' && (
            <>
              <div className="identity">
                <span className="avatar"><UserRound /></span>
                <div>
                  <small>{profile.email ? 'Signed in as' : 'Browsing as a guest'}</small>
                  <strong>{profile.email || 'Guest session'}</strong>
                </div>
              </div>
              <dl className="profileDetails">
                <dt>Deliver to</dt><dd>{profile.address} · {profile.city}</dd>
                <dt>Diet</dt><dd>{diets[profile.diet]}</dd>
                <dt>Allergens</dt><dd>{profile.allergens.map(a => a.replace('_', ' ')).join(', ') || 'None selected'}</dd>
                <dt>Budget</dt><dd>{money(profile.defaultBudget)}</dd>
              </dl>
              {!profile.email && <p className="authNote">Sign in to bring your cart with you. Guest chats stay separate.</p>}
              <button className="primary" onClick={() => open('preferences')}>
                Edit preferences
              </button>
              {!profile.email && (
                <button className="link" onClick={() => open('login')}>
                  Sign in or create account
                </button>
              )}
              <button
                className="link"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await api('logout');
                    clear();
                  })
                }
              >
                Sign out
              </button>
            </>
          )}
          {['signup', 'login', 'preferences'].includes(panel) && (
            <form className="settings" key={panel} onSubmit={submit}>
              {panel === 'preferences' && speechPack.control}
              {panel !== 'preferences' && (
                <>
                  <div className="authTabs">
                    <button type="button" aria-pressed={login} disabled={busy} onClick={() => open('login')}>
                      Log in
                    </button>
                    <button type="button" aria-pressed={!login} disabled={busy} onClick={() => open('signup')}>
                      Create an account
                    </button>
                  </div>
                  <p className="authNote">{user && !user.email
                    ? 'We’ll restore your guest cart and ask you to review it before ordering. Guest chats stay separate.'
                    : login ? 'Access your saved chats, orders and delivery preferences.' : 'Set up your own delivery profile and order history.'}</p>
                  <label>
                    Email
                    <input name="email" type="email" autoComplete="username" placeholder="you@example.com" required />
                  </label>
                  <div>
                    <label htmlFor="account-password">Password</label>
                    <div className="passwordField">
                      <input id="account-password" name="password"
                        type={visiblePassword ? 'text' : 'password'}
                        minLength={login ? 1 : 15} maxLength={login ? undefined : 256}
                        required autoComplete={login ? 'current-password' : 'new-password'} />
                      <button type="button" aria-label={visiblePassword ? 'Hide passphrase' : 'Show passphrase'}
                        onClick={() => setVisiblePassword(value => !value)}>
                        {visiblePassword ? <EyeOff /> : <Eye />}
                      </button>
                    </div>
                    {!login && <small>Use at least 15 characters. A few unrelated words work well.</small>}
                  </div>
                </>
              )}
              {!login && (
                <>
                  <label>
                    Delivery city
                    <select
                      name="city"
                      defaultValue={profile.city}
                      onChange={(e) => {
                        const address = e.currentTarget.form?.elements.namedItem(
                          'address',
                        ) as HTMLInputElement;
                        address.value = e.target.value + ' City Centre';
                      }}
                    >
                      {['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai'].map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Delivery address
                    <input name="address" required maxLength={200} defaultValue={profile.address} />
                  </label>
                  <label>
                    Diet
                    <select name="diet" defaultValue={profile.diet}>
                      {Object.entries(diets).map(([key, label]) => (
                        <option value={key} key={key}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Default budget (&#8377;)
                    <input
                      name="budget"
                      type="number"
                      required
                      min={1}
                      defaultValue={profile.defaultBudget}
                    />
                  </label>
                  <fieldset>
                    <legend>Allergens to avoid</legend>
                    {['peanut', 'tree_nut', 'gluten', 'soy', 'dairy', 'egg', 'shellfish'].map((a) => (
                      <label key={a}>
                        <input
                          name="allergens"
                          type="checkbox"
                          defaultChecked={profile.allergens.includes(a)}
                          value={a}
                        />
                        {a.replace('_', ' ')}
                      </label>
                    ))}
                  </fieldset>
                </>
              )}
              <button className="primary" disabled={busy}>
                {login ? 'Sign in' : panel === 'signup' ? 'Create account' : 'Save preferences'}
              </button>
            </form>
          )}
        </Dialog>
      )}
    </>
  );
}
