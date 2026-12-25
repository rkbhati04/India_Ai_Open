import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { mcpEndpoint, viewCart, InvalidToken } from '../../../../server/twiggy';
import { POST as chat } from '../../chat/route';

const headers = { 'Cache-Control': 'private, no-store' };
const json = (data: unknown, status = 200) => NextResponse.json(data, { headers, status });
const cookie = 'twiggy_session';

// A sleeping backend may return a gateway page before it accepts requests.
// Retry only the health read, never the account or commerce operation.
async function readyForGuest(signal: AbortSignal) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(65000)]);
  for (const delay of [0, 1500, 3500, 7000, 12000, 16000, 18000]) {
    if (deadline.aborted) return false;
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    if (deadline.aborted) return false;
    try {
      const res = await fetch(new URL('/health', mcpEndpoint()), {
        cache: 'no-store', redirect: 'error', signal: deadline,
      });
      if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
        return (await res.json()).ok === true;
      }
      await res.body?.cancel();
      if (res.status === 429 || res.status < 500) return false;
    } catch { /* Stop on cancellation, otherwise allow the next health check. */ }
  }
  return false;
}

// A tab marker is never a credential. The HTTP-only cookie still authenticates every request.
function marker(token: string) {
  return token ? createHash('sha256').update('twiggy-tab:' + token).digest('hex').slice(0, 32) : 'anonymous';
}

async function revoke(token: string, signal: AbortSignal) {
  const result = await fetch(new URL('/api/auth/logout', mcpEndpoint()), {
    method: 'POST', headers: { Authorization: 'Bearer ' + token },
    cache: 'no-store', redirect: 'error', signal,
  });
  if (!result.ok && result.status !== 401) throw new Error('Could not revoke session');
}

function session(req: NextRequest, token = '') {
  const res = json({ ok: true });
  res.headers.set('X-Twiggy-Session', marker(token));
  res.cookies.set(cookie, token, {
    httpOnly: true,
    sameSite: 'strict',
    path: '/',
    secure: req.nextUrl.protocol === 'https:' || req.headers.get('x-forwarded-proto') === 'https',
    ...(token ? {} : { maxAge: 0 }),
  });
  return res;
}

// Only expose the operations needed by the browser. Checkout always goes through the host.
export async function POST(req: NextRequest, context: { params: Promise<{ action: string }> }) {
  const { action } = await context.params;
  const origin = req.headers.get('origin');
  if (
    !origin ||
    !URL.canParse(origin) ||
    new URL(origin).host !== req.headers.get('host') ||
    req.headers.get('x-twiggy') !== 'web'
  )
    return json({ error: 'Invalid origin' }, 403);
  const token = req.cookies.get(cookie)?.value;
  const expected = req.headers.get('x-twiggy-session');
  if (expected && expected !== marker(token ?? '')) {
    return json({ error: 'Account changed in another tab. Reload to continue.' }, 412);
  }
  if (action === 'logout') {
    try {
      if (token) await revoke(token, req.signal);
      return session(req);
    } catch {
      return json({ error: 'Sign-out did not finish. Please try again.' }, 503);
    }
  }
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object') return json({ error: 'Invalid input' }, 400);
  const auth = ['login', 'signup', 'guest'].includes(action);
  if (!token && !auth) {
    const res = json({ error: 'Sign in to continue.' }, 401);
    res.headers.set('X-Twiggy-Session', marker(''));
    return res;
  }
  const opts = {
    'Content-Type': 'application/json',
    ...(!auth && token ? { Authorization: 'Bearer ' + token } : {}),
  };
  try {
    if (action === 'guest' && !(await readyForGuest(req.signal))) {
      return json({ error: 'The ordering service is still starting or unavailable. Try again in a minute.' }, 503);
    }
    if (action === 'chat')
      return await chat(
        new Request(req.url, {
          method: 'POST',
          headers: { ...opts, Accept: req.headers.get('accept') ?? 'application/json' },
          body: JSON.stringify(body),
          signal: req.signal,
        }),
      );
    if (action === 'cart') return json(await viewCart(token!, req.signal));
    const paths: Record<string, string> = {
      signup: 'auth/signup',
      login: 'auth/login',
      guest: 'eval/token',
      profile: 'profile',
      update: 'profile',
      orders: 'orders',
      chats: 'conversations',
    };
    if (action === 'history' && z.uuid().safeParse(body.id).success)
      paths.history = 'conversations/' + body.id;
    if (action === 'cancel' && typeof body.id === 'string' && /^ORD_[a-f0-9-]{36}$/i.test(body.id)) {
      paths.cancel = 'orders/' + body.id + '/cancel';
    }
    if (!Object.hasOwn(paths, action)) return json({ error: 'Unknown action' }, 404);
    const method = auth || action === 'cancel' ? 'POST' : action === 'update' ? 'PATCH' : 'GET';
    const payload = action === 'cancel' ? {} : body;
    const response = await fetch(new URL('/api/' + paths[action], mcpEndpoint()), {
      method,
      headers: opts,
      cache: 'no-store',
      redirect: 'error',
      signal: req.signal,
      body: method === 'GET' ? undefined : JSON.stringify(payload),
    });
    const data = await response.json();
    if (!response.ok) return json({ error: data.error || 'Request failed' }, response.status);
    if (auth) {
      const nextToken = z.string().min(1).parse(data.token);
      if (token && token !== nextToken) await revoke(token, req.signal);
      return session(req, nextToken);
    }
    const result = json(data);
    if (action === 'profile' && token) result.headers.set('X-Twiggy-Session', marker(token));
    return result;
  } catch (err) {
    return err instanceof InvalidToken
      ? json({ error: 'Please sign in again.' }, 401)
      : json({ error: 'Twiggy is unavailable. Please try again shortly.' }, 502);
  }
}
