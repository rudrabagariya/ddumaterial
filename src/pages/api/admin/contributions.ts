import type { APIRoute } from 'astro';
import { drizzle } from 'drizzle-orm/d1';
import { eq } from 'drizzle-orm';
import { donationsTable, filesTable } from '../../../db/schema';
import { isAdmin } from '../../../lib/admin';
import { invalidateCache } from '../../../lib/files';
import { env } from 'cloudflare:workers';

export const POST: APIRoute = async ({ request, locals }) => {
  if (!isAdmin(locals.user)) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  try {
    const body = await request.json();
    const { id, action, materialName, targetFolderId, contributorName } = body;

    if (!id || (action !== 'approve' && action !== 'reject')) {
      return new Response(JSON.stringify({ error: 'Invalid request parameters' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const db = drizzle(env.DB as any);
    const donation = await db.select().from(donationsTable).where(eq(donationsTable.id, id)).get();

    if (!donation) {
      return new Response(JSON.stringify({ error: 'Contribution not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const hasBridge = Boolean(env.APPS_SCRIPT_URL && env.APPS_SCRIPT_SECRET);

    if (action === 'reject') {
      // Only trash staged Drive uploads created by our Apps Script (those have fileSize set)
      if (hasBridge && donation.driveFileId && donation.fileSize) {
        try {
          await fetch(env.APPS_SCRIPT_URL!, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              secret: env.APPS_SCRIPT_SECRET,
              action: 'rejectFile',
              fileId: donation.driveFileId
            })
          });
        } catch (err) {
          console.warn('Apps Script rejectFile failed (continuing DB rejection):', err);
        }
      }

      await db.update(donationsTable)
        .set({ status: 'rejected' })
        .where(eq(donationsTable.id, id));

      return new Response(JSON.stringify({ success: true, message: 'Submission rejected.' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    // Approve & Publish
    const finalName = (materialName || donation.materialName || '').toString().trim();
    const finalFolderId = (targetFolderId || donation.targetFolderId || '').toString().trim();
    const finalContributor = (contributorName !== undefined ? contributorName : donation.contributorName || '')
      .toString()
      .trim() || null;

    if (!finalName || !finalFolderId) {
      return new Response(JSON.stringify({ error: 'Material name and destination folder are required to approve.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    let finalFileId = donation.driveFileId || crypto.randomUUID();
    let finalUrl = donation.driveLink;

    // Move staged Drive file to Approved Uploads & make publicly viewable
    if (hasBridge && donation.driveFileId && donation.fileSize) {
      const scriptRes = await fetch(env.APPS_SCRIPT_URL!, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          secret: env.APPS_SCRIPT_SECRET,
          action: 'approveFile',
          fileId: donation.driveFileId,
          newName: finalName
        })
      });

      const scriptData: any = await scriptRes.json().catch(() => null);
      if (!scriptRes.ok || !scriptData?.success) {
        return new Response(JSON.stringify({
          error: scriptData?.error || 'Failed to move & publish file in Google Drive via Apps Script.'
        }), {
          status: 502,
          headers: { 'Content-Type': 'application/json' }
        });
      }

      finalFileId = scriptData.fileId || finalFileId;
      finalUrl = scriptData.viewUrl || finalUrl;
    }

    await db.insert(filesTable).values({
      id: finalFileId,
      type: 'file',
      name: finalName,
      parent: finalFolderId,
      url: finalUrl,
      size: donation.fileSize || null,
      mimeType: donation.mimeType || 'application/pdf',
      contributorName: finalContributor,
      addedAt: Date.now()
    });

    await db.update(donationsTable)
      .set({
        status: 'approved',
        materialName: finalName,
        targetFolderId: finalFolderId,
        contributorName: finalContributor
      })
      .where(eq(donationsTable.id, id));

    invalidateCache();

    return new Response(JSON.stringify({
      success: true,
      message: `Approved and published "${finalName}"!`
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  } catch (error: any) {
    console.error('Admin contributions error:', error);
    return new Response(JSON.stringify({ error: error.message || 'Internal Server Error' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    });
  }
};

