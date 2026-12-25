import type { APIRoute } from 'astro';
import { drizzle } from 'drizzle-orm/d1';
import { eq } from 'drizzle-orm';
import { feedbackTable } from '../../../db/schema';
import { isAdmin } from '../../../lib/admin';
import { env } from 'cloudflare:workers';

const VALID_STATUSES = new Set(['new', 'reviewed', 'resolved']);

export const PATCH: APIRoute = async ({ request, locals }) => {
  if (!isAdmin(locals.user)) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  try {
    const body = await request.json();
    const { id, status } = body;

    if (!id || !VALID_STATUSES.has(status)) {
      return new Response(JSON.stringify({ error: 'Invalid id or status' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const db = drizzle(env.DB as any);
    await db.update(feedbackTable).set({ status }).where(eq(feedbackTable.id, id));

    return new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  } catch (error: any) {
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    });
  }
};

export const DELETE: APIRoute = async ({ request, locals }) => {
  if (!isAdmin(locals.user)) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  try {
    const body = await request.json();
    const { id } = body;
    if (!id) {
      return new Response(JSON.stringify({ error: 'Missing feedback id' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const db = drizzle(env.DB as any);
    await db.delete(feedbackTable).where(eq(feedbackTable.id, id));

    return new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  } catch (error: any) {
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    });
  }
};

