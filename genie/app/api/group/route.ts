import type { NextRequest } from 'next/server';
import { mcpEndpoint } from '../../../server/twiggy';

export async function POST(req: NextRequest) {
  const token = req.cookies.get('twiggy_session')?.value;
  if (!token) return Response.json({ error: 'Sign in first to start a group order.' }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const upstream = await fetch(new URL('/api/group', mcpEndpoint()), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify(body),
    cache: 'no-store',
  });
  const data = await upstream.json().catch(() => ({ error: 'Group order service unavailable' }));
  return Response.json(data, { status: upstream.status });
}
