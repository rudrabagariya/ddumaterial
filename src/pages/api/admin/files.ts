/**
 * Admin API for managing files in the D1 database.
 * POST   = Add a file/folder
 * DELETE = Remove a file/folder
 * PUT    = Rename a file/folder
 */
import type { APIRoute } from 'astro';
import { drizzle } from 'drizzle-orm/d1';
import { filesTable } from '../../../db/schema';
import { eq, inArray } from 'drizzle-orm';
import { env } from 'cloudflare:workers';
import { invalidateCache } from '../../../lib/files';

function isAdmin(locals: any): boolean {
  const user = locals.user;
  return user && user.email === env.ADMIN_EMAIL;
}

/** Add a new file or folder */
export const POST: APIRoute = async ({ request, locals }) => {
  if (!isAdmin(locals)) {
    return new Response('Unauthorized', { status: 403 });
  }

  const body = await request.json();
  const { id, type, name, parent, url, size, mimeType, contributorName } = body;

  if (!id || !type || !name || !parent) {
    return new Response(JSON.stringify({ error: 'Missing required fields: id, type, name, parent' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  const db = drizzle(env.DB as any);

  try {
    await db.insert(filesTable).values({
      id,
      type,
      name,
      parent,
      url: url || (type === 'file' ? `https://drive.google.com/file/d/${id}/view` : null),
      size: size || null,
      mimeType: mimeType || null,
      contributorName: contributorName || null,
      addedAt: Date.now()
    });

    invalidateCache();

    return new Response(JSON.stringify({ success: true, message: `Added ${type}: ${name}` }), {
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

/** Delete a file or folder (and all its children recursively) */
export const DELETE: APIRoute = async ({ request, locals }) => {
  if (!isAdmin(locals)) {
    return new Response('Unauthorized', { status: 403 });
  }

  const body = await request.json();
  const { id } = body;

  if (!id) {
    return new Response(JSON.stringify({ error: 'Missing required field: id' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  const db = drizzle(env.DB as any);

  console.log(`[DELETE API] Received request to delete ID: ${id}`);

  try {
    // Recursively find only the target node and its descendants via CTE (avoids full-table scan)
    const cteSql = `
      WITH RECURSIVE descendants AS (
        SELECT id FROM files WHERE id = ?
        UNION ALL
        SELECT f.id FROM files f
        INNER JOIN descendants d ON f.parent = d.id
      )
      SELECT id FROM descendants;
    `;
    const { results } = await (env.DB as any).prepare(cteSql).bind(id).all();
    const deleteIds = (results as { id: string }[]).map(r => r.id);

    for (let i = 0; i < deleteIds.length; i += 500) {
      const batch = deleteIds.slice(i, i + 500);
      await db.delete(filesTable).where(inArray(filesTable.id, batch));
    }

    console.log(`[DELETE API] Successfully deleted ${deleteIds.length} items.`);
    invalidateCache();

    return new Response(JSON.stringify({ 
      success: true, 
      message: `Deleted ${deleteIds.length} item(s)` 
    }), {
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

/** Edit a file or folder (rename, update URL/size/contributor, or move parent) */
export const PUT: APIRoute = async ({ request, locals }) => {
  if (!isAdmin(locals)) {
    return new Response('Unauthorized', { status: 403 });
  }

  const body = await request.json();
  const { id, name, url, size, parent, contributorName } = body;

  if (!id || !name || !String(name).trim()) {
    return new Response(JSON.stringify({ error: 'Missing required fields: id, name' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  const db = drizzle(env.DB as any);

  try {
    const existing = await db.select().from(filesTable).where(eq(filesTable.id, id)).get();
    if (!existing) {
      return new Response(JSON.stringify({ error: 'Item not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const updates: Record<string, any> = {
      name: String(name).trim()
    };

    if (parent !== undefined && parent !== null && String(parent).trim() !== '') {
      const targetParent = String(parent).trim();
      if (targetParent === id) {
        return new Response(JSON.stringify({ error: 'A folder cannot be moved inside itself.' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      // Prevent circular folder nesting when moving a folder
      if (existing.type === 'folder' && targetParent !== 'root') {
        const allFolders = await db.select({ id: filesTable.id, parent: filesTable.parent })
          .from(filesTable)
          .where(eq(filesTable.type, 'folder'))
          .all();
        const folderMap = new Map(allFolders.map(f => [f.id, f.parent]));
        let curr: string | undefined = targetParent;
        let safety = 0;
        while (curr && curr !== 'root' && safety < 50) {
          if (curr === id) {
            return new Response(JSON.stringify({ error: 'Cannot move a folder into one of its own subfolders.' }), {
              status: 400,
              headers: { 'Content-Type': 'application/json' }
            });
          }
          curr = folderMap.get(curr);
          safety++;
        }
      }
      updates.parent = targetParent;
    }

    if (existing.type === 'file') {
      if (url !== undefined) updates.url = url ? String(url).trim() : null;
      if (size !== undefined) updates.size = size ? String(size).trim() : null;
      if (contributorName !== undefined) updates.contributorName = contributorName ? String(contributorName).trim() : null;
    }

    await db.update(filesTable).set(updates).where(eq(filesTable.id, id));
    
    invalidateCache();

    return new Response(JSON.stringify({ success: true, message: `Updated: ${updates.name}` }), {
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
