import type { APIRoute } from 'astro';
import { searchNodes } from '../../lib/files';
import { env } from 'cloudflare:workers';

export const GET: APIRoute = async ({ request }) => {
  const url = new URL(request.url);
  const query = url.searchParams.get('q')?.trim() || '';
  const sem = url.searchParams.get('sem') || 'all';

  if (!query) {
    return new Response(JSON.stringify([]), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  const results = await searchNodes(env.DB as any, query, sem, 30);

  return new Response(JSON.stringify(results), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  });
};
