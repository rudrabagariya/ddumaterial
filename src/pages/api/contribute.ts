import type { APIRoute } from 'astro';
import { drizzle } from 'drizzle-orm/d1';
import { and, count, eq } from 'drizzle-orm';
import { donationsTable } from '../../db/schema';
import { getNodeById } from '../../lib/files';
import { env } from 'cloudflare:workers';
import { generateIdFromEntropySize } from 'lucia';

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'image/png',
  'image/jpeg',
  'image/webp'
]);

const MAX_BYTES = 20 * 1024 * 1024; // 20 MB binary limit

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function extractDriveId(url: string): string | null {
  const pathMatch = url.match(/\/d\/([a-zA-Z0-9_-]+)/);
  if (pathMatch?.[1]) return pathMatch[1];
  const queryMatch = url.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  return queryMatch?.[1] || null;
}

export const POST: APIRoute = async ({ request, locals }) => {
  const user = locals.user;
  if (!user) {
    return new Response(JSON.stringify({ error: 'Please log in to contribute materials.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  try {
    const body = await request.json();
    const mode = body.mode === 'link' ? 'link' : 'upload';
    const materialName = (body.materialName || '').toString().trim();
    const targetFolderId = (body.targetFolderId || '').toString().trim();
    const description = (body.description || '').toString().trim().slice(0, 500);
    const isAnonymous = Boolean(body.anonymous);
    const rawContributor = (body.contributorName || '').toString().trim().slice(0, 80);
    const contributorName = isAnonymous ? 'Anonymous' : (rawContributor || user.name);

    if (!materialName || materialName.length > 150) {
      return new Response(JSON.stringify({ error: 'Material name is required (max 150 characters).' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    if (!targetFolderId) {
      return new Response(JSON.stringify({ error: 'Please select a destination folder.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const folderNode = await getNodeById(env.DB as any, targetFolderId);
    if (!folderNode || folderNode.type !== 'folder') {
      return new Response(JSON.stringify({ error: 'Selected destination folder does not exist.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const db = drizzle(env.DB as any);

    // Rate limit pending uploads per user to prevent Drive/DB spam
    const pendingCountRes = await db.select({ total: count(donationsTable.id) })
      .from(donationsTable)
      .where(and(eq(donationsTable.userId, user.id), eq(donationsTable.status, 'pending')))
      .all();

    if ((pendingCountRes[0]?.total || 0) >= 5) {
      return new Response(JSON.stringify({
        error: 'You already have 5 pending submissions awaiting review. Please wait until they are reviewed.'
      }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    let driveLink = '';
    let driveFileId: string | null = null;
    let fileSize: string | null = null;
    let mimeType: string | null = null;

    if (mode === 'upload') {
      if (!env.APPS_SCRIPT_URL || !env.APPS_SCRIPT_SECRET) {
        return new Response(JSON.stringify({
          error: 'Direct file upload is not configured yet on the server. Please use the Google Drive Link option or ask the admin to configure APPS_SCRIPT_URL.'
        }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' }
        });
      }

      const fileBase64 = (body.fileBase64 || '').toString();
      const rawMime = (body.mimeType || 'application/pdf').toString();
      const originalFileName = (body.originalFileName || `${materialName}.pdf`).toString().slice(0, 180);
      const byteSize = Number(body.byteSize || 0);

      if (!fileBase64) {
        return new Response(JSON.stringify({ error: 'Please select a file to upload.' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' }
        });
      }

      if (!ALLOWED_MIME_TYPES.has(rawMime)) {
        return new Response(JSON.stringify({
          error: 'Unsupported file type. Allowed: PDF, Word (.doc/.docx), PowerPoint (.ppt/.pptx), and PNG/JPG/WebP images.'
        }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' }
        });
      }

      const estimatedBytes = byteSize > 0 ? byteSize : Math.floor((fileBase64.length * 3) / 4);
      if (estimatedBytes > MAX_BYTES) {
        return new Response(JSON.stringify({
          error: 'File exceeds the 20 MB upload limit. Please use the Google Drive Link option for larger files.'
        }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' }
        });
      }

      // Preserve extension from original filename if possible
      const extMatch = originalFileName.match(/(\.[a-zA-Z0-9]+)$/);
      const ext = extMatch ? extMatch[1] : '.pdf';
      const uploadName = materialName.toLowerCase().endsWith(ext.toLowerCase())
        ? materialName
        : `${materialName}${ext}`;

      const scriptRes = await fetch(env.APPS_SCRIPT_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          secret: env.APPS_SCRIPT_SECRET,
          action: 'uploadPending',
          fileName: uploadName,
          mimeType: rawMime,
          fileBase64
        })
      });

      const scriptData: any = await scriptRes.json().catch(() => null);
      if (!scriptRes.ok || !scriptData?.success || !scriptData?.fileId) {
        console.error('Apps Script upload failed:', scriptData);
        return new Response(JSON.stringify({
          error: scriptData?.error || 'Failed to upload file to staging storage. Please try again.'
        }), {
          status: 502,
          headers: { 'Content-Type': 'application/json' }
        });
      }

      driveFileId = scriptData.fileId;
      driveLink = scriptData.viewUrl || `https://drive.google.com/file/d/${driveFileId}/view`;
      fileSize = formatFileSize(estimatedBytes);
      mimeType = rawMime;
    } else {
      driveLink = (body.driveLink || '').toString().trim();
      if (!/^https:\/\/(drive|docs)\.google\.com\//i.test(driveLink)) {
        return new Response(JSON.stringify({
          error: 'Please enter a valid Google Drive URL (starting with https://drive.google.com/).'
        }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      driveFileId = extractDriveId(driveLink);
      fileSize = (body.fileSize || '').toString().trim().slice(0, 30) || null;
      mimeType = 'application/pdf';
    }

    await db.insert(donationsTable).values({
      id: generateIdFromEntropySize(10),
      userId: user.id,
      materialName,
      driveLink,
      driveFileId,
      targetFolderId,
      contributorName,
      fileSize,
      mimeType,
      description: description || null,
      status: 'pending',
      submittedAt: Date.now()
    });

    return new Response(JSON.stringify({
      success: true,
      message: 'Material submitted! It will appear on the site once reviewed by the admin.'
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  } catch (err: any) {
    console.error('Contribute API error:', err);
    return new Response(JSON.stringify({ error: 'Unexpected error while submitting material.' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    });
  }
};

