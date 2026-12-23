import type { NextRequest } from 'next/server';
import { setTimeout as pause } from 'node:timers/promises';
import { mcpEndpoint } from '../../../server/twiggy';

export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get('order');
  const token = req.cookies.get('twiggy_session')?.value;
  if (!token) return new Response(null, { status: 401 });
  if (!id || !/^ORD_[a-f0-9-]{36}$/i.test(id)) return new Response(null, { status: 400 });
  const abort = new AbortController();
  const signal = AbortSignal.any([req.signal, abort.signal, AbortSignal.timeout(55000)]);
  const read = () => fetch(new URL('/api/orders/' + id, mcpEndpoint()), {
    signal, cache: 'no-store', redirect: 'error', headers: { Authorization: 'Bearer ' + token },
  });
  const first = await read();
  if (!first.ok) return new Response(null, { status: first.status });
  const stream = new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder();
      let previous = '';
      try {
        let res = first;
        while (res.ok && !signal.aborted) {
          const { order_id, status } = await res.json();
          if (order_id !== id || typeof status !== 'string') break;
          controller.enqueue(encoder.encode(status === previous ? ': alive\n\n' :
            'data: ' + JSON.stringify({ status }) + '\n\n'));
          if (status === 'DELIVERED' || status === 'CANCELLED') break;
          previous = status;
          await pause(5000, undefined, { signal });
          res = await read();
        }
      } catch {
        // EventSource reconnects after network loss or the bounded stream lifetime.
      } finally {
        if (!abort.signal.aborted) controller.close();
      }
    },
    cancel() { abort.abort(); },
  });
  return new Response(stream, { headers: {
    'Content-Type': 'text/event-stream', 'Cache-Control': 'private, no-store, no-transform',
    'X-Accel-Buffering': 'no',
  } });
}
