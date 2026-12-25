/**
 * Google Apps Script Web App Bridge for DDU MATERIAL
 *
 * Setup:
 * 1. Create two folders in your Google Drive:
 *    - "Pending Uploads" (keep PRIVATE - only you)
 *    - "Approved Uploads" (files moved here on approval)
 * 2. Open https://script.google.com -> New Project -> Paste this entire file.
 * 3. Replace PENDING_FOLDER_ID, APPROVED_FOLDER_ID, and BRIDGE_SECRET below.
 * 4. Click Deploy -> New deployment -> Type: Web app
 *    - Execute as: Me
 *    - Who has access: Anyone
 * 5. Copy the Web App URL into Cloudflare Pages env var: APPS_SCRIPT_URL
 *    and your chosen secret into Cloudflare Pages secret: APPS_SCRIPT_SECRET
 */

const PENDING_FOLDER_ID = 'REPLACE_WITH_PENDING_FOLDER_ID';
const APPROVED_FOLDER_ID = 'REPLACE_WITH_APPROVED_FOLDER_ID';
const BRIDGE_SECRET = 'REPLACE_WITH_A_LONG_RANDOM_SECRET';

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse({ success: false, error: 'Empty request body' });
    }

    const data = JSON.parse(e.postData.contents);

    if (!data.secret || data.secret !== BRIDGE_SECRET) {
      return jsonResponse({ success: false, error: 'Unauthorized' });
    }

    if (data.action === 'uploadPending') {
      if (!data.fileBase64 || !data.fileName) {
        return jsonResponse({ success: false, error: 'Missing file data' });
      }

      const bytes = Utilities.base64Decode(data.fileBase64);
      const mimeType = data.mimeType || 'application/pdf';
      const blob = Utilities.newBlob(bytes, mimeType, data.fileName);

      const pendingFolder = DriveApp.getFolderById(PENDING_FOLDER_ID);
      const file = pendingFolder.createFile(blob);

      // Keep pending files private until approved by admin
      file.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);

      const fileId = file.getId();
      return jsonResponse({
        success: true,
        fileId: fileId,
        viewUrl: 'https://drive.google.com/file/d/' + fileId + '/view'
      });
    }

    if (data.action === 'approveFile') {
      if (!data.fileId) {
        return jsonResponse({ success: false, error: 'Missing fileId' });
      }

      const file = DriveApp.getFileById(data.fileId);
      if (data.newName) {
        file.setName(data.newName);
      }

      const approvedFolder = DriveApp.getFolderById(APPROVED_FOLDER_ID);
      file.moveTo(approvedFolder);
      file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

      const fileId = file.getId();
      return jsonResponse({
        success: true,
        fileId: fileId,
        viewUrl: 'https://drive.google.com/file/d/' + fileId + '/view'
      });
    }

    if (data.action === 'rejectFile') {
      if (!data.fileId) {
        return jsonResponse({ success: false, error: 'Missing fileId' });
      }

      const file = DriveApp.getFileById(data.fileId);
      file.setTrashed(true);
      return jsonResponse({ success: true });
    }

    return jsonResponse({ success: false, error: 'Unknown action: ' + data.action });
  } catch (err) {
    return jsonResponse({ success: false, error: String(err) });
  }
}

