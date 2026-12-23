import { chatBody, HistoryError } from '../../../server/conversation/state';
import { APICallError } from 'ai';
import { askGenie } from '../../../server/agent';
import { InvalidToken } from '../../../server/twiggy';

const headers = { 'Cache-Control': 'private, no-store' };

function unauthorized() {
  return Response.json({ error: 'Unauthorized' }, {
    status: 401, headers: { ...headers, 'WWW-Authenticate': 'Bearer' },
  });
}

export async function POST(request: Request) {
  const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return unauthorized();
  const input = chatBody.safeParse(await request.json().catch(() => null));
  if (!input.success) return Response.json({ error: 'Invalid message' }, { status: 400, headers });
  async function respond(progress?: (tool: string) => void) {
    try {
      return Response.json(await askGenie(token!, input.data!, request.signal, progress), { headers });
    } catch (error) {
      if (error instanceof InvalidToken) return unauthorized();
      if (error instanceof HistoryError) return Response.json({ error: error.message }, { status: error.status, headers });
      const status = APICallError.isInstance(error) && error.statusCode === 429 ? 429 : 502;
      const message = status === 429
        ? 'Genie has reached its request limit. Try Browse menu or wait a moment.'
        : 'Genie could not complete that request. Try Browse menu. If checking out, check Orders before retrying.';
      return Response.json({ error: message }, { status, headers });
    }
  }
  if (request.headers.get('accept') !== 'application/x-ndjson') return respond();
  let cancelled = false;
  const events = new ReadableStream({
    async start(controller) {
      const emit = (event: object) => {
        if (!cancelled) controller.enqueue(new TextEncoder().encode(JSON.stringify(event) + '\n'));
      };
      const result = await respond(tool => emit({ tool }));
      emit({ status: result.status, result: await result.json() });
      if (!cancelled) controller.close();
    },
    cancel() { cancelled = true; },
  });
  return new Response(events, { headers: { ...headers, 'Content-Type': 'application/x-ndjson', 'X-Accel-Buffering': 'no' } });
}
