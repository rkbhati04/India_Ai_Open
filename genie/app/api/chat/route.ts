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
  try {
    return Response.json(await askGenie(token, input.data, request.signal), { headers });
  } catch (error) {
    if (error instanceof InvalidToken) return unauthorized();
    if (error instanceof HistoryError) return Response.json({ error: error.message }, { status: error.status, headers });
    const status = APICallError.isInstance(error) && error.statusCode === 429 ? 429 : 502;
    return Response.json({ error: 'Genie unavailable' }, { status, headers });
  }
}
