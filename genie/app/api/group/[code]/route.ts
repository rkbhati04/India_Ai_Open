import type { NextRequest } from 'next/server';
import { mcpEndpoint } from '../../../../server/twiggy';

type Ctx = { params: Promise<{ code: string }> };

export async function GET(_req: NextRequest, { params }: Ctx) {
  const { code } = await params;
  const upstream = await fetch(new URL('/api/group/' + encodeURIComponent(code), mcpEndpoint()), {
    cache: 'no-store',
  });
  const data = await upstream.json().catch(() => ({ error: 'Group order unavailable' }));
  return Response.json(data, { status: upstream.status });
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const { code } = await params;
  const body = await req.json().catch(() => ({}));
  const upstream = await fetch(
    new URL('/api/group/' + encodeURIComponent(code) + '/items', mcpEndpoint()),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
    },
  );
  const data = await upstream.json().catch(() => ({ error: 'Could not add item' }));
  return Response.json(data, { status: upstream.status });
}

export async function PUT(req: NextRequest, { params }: Ctx) {
  const { code } = await params;
  const token = req.cookies.get('twiggy_session')?.value;
  if (!token) return Response.json({ error: 'Only the host can import this group order.' }, { status: 401 });
  const upstream = await fetch(
    new URL('/api/group/' + encodeURIComponent(code) + '/import', mcpEndpoint()),
    {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token },
      cache: 'no-store',
    },
  );
  const data = await upstream.json().catch(() => ({ error: 'Could not import group order' }));
  return Response.json(data, { status: upstream.status });
}
