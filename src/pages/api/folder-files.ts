import type { APIRoute } from 'astro';
import { getAllChildFiles } from '../../lib/files';
import { env } from 'cloudflare:workers';

export const GET: APIRoute = async ({ request }) => {
  const url = new URL(request.url);
  const folderId = url.searchParams.get('id')?.trim();

  if (!folderId) {
    return new Response(JSON.stringify({ error: 'Missing folder id' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  try {
    const files = await getAllChildFiles(env.DB as any, folderId);
    return new Response(JSON.stringify({ files }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  } catch (error: any) {
    return new Response(JSON.stringify({ error: error.message || 'Failed to fetch folder files' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    });
  }
};

