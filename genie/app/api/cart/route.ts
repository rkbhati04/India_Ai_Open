import { InvalidToken, viewCart } from '../../../server/twiggy';

const headers = { 'Cache-Control': 'private, no-store' };

function unauthorized() {
  return Response.json({ error: 'Unauthorized' }, {
    status: 401, headers: { ...headers, 'WWW-Authenticate': 'Bearer' },
  });
}

export async function GET(request: Request) {
  const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return unauthorized();
  try {
    return Response.json(await viewCart(token, request.signal), { headers });
  } catch (error) {
    if (error instanceof InvalidToken) return unauthorized();
    return Response.json({ error: 'Cart unavailable' }, { status: 502, headers });
  }
}
