/**
 * Data access layer for files — with automatic JSON fallback.
 * Tries D1 first. If D1 is unavailable (rate-limited, down, etc.),
 * silently falls back to the static materials.json file.
 */
import { drizzle } from 'drizzle-orm/d1';
import { filesTable } from '../db/schema';
import { eq, inArray } from 'drizzle-orm';
import materialsJson from '../data/materials.json';

export type FileNode = {
  id: string;
  type: 'file' | 'folder';
  name: string;
  parent: string;
  url: string | null;
  size: string | null;
  mimeType: string | null;
  contributorName: string | null;
  addedAt: number;
};

// Track whether we're in fallback mode (set per-request by middleware)
let _fallbackMode = false;
export function setFallbackMode(val: boolean) { _fallbackMode = val; }
export function isFallbackMode() { return _fallbackMode; }

// Reuse a single Collator instead of re-creating options on every sort comparison
const naturalCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const compareByName = (a: FileNode, b: FileNode) => naturalCollator.compare(a.name, b.name);

// Lazy-build flat array from materials.json ONLY when fallback mode is actually needed
let _flatJsonNodes: FileNode[] | null = null;
function getFallbackNodes(): FileNode[] {
  if (!_flatJsonNodes) {
    _flatJsonNodes = Object.values(materialsJson)
      .flat()
      .map((n: any) => ({
        id: n.id,
        type: n.type,
        name: n.name,
        parent: n.parent,
        url: n.url || null,
        size: n.size || null,
        mimeType: n.mimeType || null,
        contributorName: n.contributorName || null,
        addedAt: 0
      }));
  }
  return _flatJsonNodes;
}

export function invalidateCache() {
  // No-op now, kept for API compatibility
}

/** Get all files/folders */
export async function getAllNodes(DB: any): Promise<FileNode[]> {
  if (_fallbackMode) return getFallbackNodes();

  try {
    const db = drizzle(DB);
    return await db.select().from(filesTable).all() as FileNode[];
  } catch {
    _fallbackMode = true;
    return getFallbackNodes();
  }
}

/** Get root-level semester folders */
export async function getRootFolders(DB: any): Promise<FileNode[]> {
  if (_fallbackMode) {
    return getFallbackNodes()
      .filter(n => n.parent === 'root')
      .sort(compareByName);
  }

  try {
    const db = drizzle(DB);
    const results = await db.select().from(filesTable)
      .where(eq(filesTable.parent, 'root'))
      .all();
    return (results as FileNode[]).sort(compareByName);
  } catch {
    _fallbackMode = true;
    return getFallbackNodes()
      .filter(n => n.parent === 'root')
      .sort(compareByName);
  }
}

/** Get a single node by ID */
export async function getNodeById(DB: any, id: string): Promise<FileNode | undefined> {
  if (_fallbackMode) return getFallbackNodes().find(n => n.id === id);

  try {
    const db = drizzle(DB);
    const results = await db.select().from(filesTable)
      .where(eq(filesTable.id, id))
      .all();
      
    if (results && results.length > 0) {
      return results[0] as FileNode | undefined;
    }
    
    // If D1 query succeeds but returns empty (maybe rate limit allows 0-row reads),
    // check if the ID is a legacy JSON ID. If it is, force fallback mode!
    const jsonNode = getFallbackNodes().find(n => n.id === id);
    if (jsonNode) {
      _fallbackMode = true;
      return jsonNode;
    }
    
    return undefined;
  } catch {
    _fallbackMode = true;
    return getFallbackNodes().find(n => n.id === id);
  }
}

/** Get multiple nodes by IDs in a single batched query (avoids N+1 reads) */
export async function getNodesByIds(DB: any, ids: string[]): Promise<FileNode[]> {
  if (!ids || ids.length === 0) return [];
  const uniqueIds = Array.from(new Set(ids));

  if (_fallbackMode) {
    const idSet = new Set(uniqueIds);
    const byId = new Map(getFallbackNodes().filter(n => idSet.has(n.id)).map(n => [n.id, n]));
    return uniqueIds.map(id => byId.get(id)).filter(Boolean) as FileNode[];
  }

  try {
    const db = drizzle(DB);
    const results = await db.select().from(filesTable)
      .where(inArray(filesTable.id, uniqueIds))
      .all() as FileNode[];
    const byId = new Map(results.map(r => [r.id, r]));
    return uniqueIds.map(id => byId.get(id)).filter(Boolean) as FileNode[];
  } catch {
    _fallbackMode = true;
    const idSet = new Set(uniqueIds);
    const byId = new Map(getFallbackNodes().filter(n => idSet.has(n.id)).map(n => [n.id, n]));
    return uniqueIds.map(id => byId.get(id)).filter(Boolean) as FileNode[];
  }
}

/** Get direct children of a folder */
export async function getChildren(DB: any, parentId: string): Promise<FileNode[]> {
  if (_fallbackMode) {
    return getFallbackNodes()
      .filter(n => n.parent === parentId)
      .sort(compareByName);
  }

  try {
    const db = drizzle(DB);
    const results = await db.select().from(filesTable)
      .where(eq(filesTable.parent, parentId))
      .all();
    return (results as FileNode[]).sort(compareByName);
  } catch {
    _fallbackMode = true;
    return getFallbackNodes()
      .filter(n => n.parent === parentId)
      .sort(compareByName);
  }
}

/** Build breadcrumb trail for a folder */
export async function buildBreadcrumbs(DB: any, folderId: string): Promise<FileNode[]> {
  const breadcrumbs: FileNode[] = [];
  let currentId = folderId;
  
  while (currentId && currentId !== 'root') {
    const node = await getNodeById(DB, currentId);
    if (!node) break;
    breadcrumbs.unshift(node);
    currentId = node.parent;
  }
  
  return breadcrumbs;
}

/** Recursively get all child files of a folder (for ZIP downloads) */
export async function getAllChildFiles(DB: any, folderId: string): Promise<{ id: string; name: string }[]> {
  if (_fallbackMode) {
    const nodes = getFallbackNodes();
    const result: { id: string; name: string }[] = [];
    function collect(parentId: string) {
      const children = nodes.filter(n => n.parent === parentId);
      for (const child of children) {
        if (child.type === 'file') {
          result.push({ id: child.id, name: child.name });
        } else {
          collect(child.id);
        }
      }
    }
    collect(folderId);
    return result;
  }

  try {
    // Use recursive CTE to efficiently find all descendants without a full table scan
    const query = `
      WITH RECURSIVE descendants AS (
        SELECT id, name, type, parent FROM files WHERE parent = ?
        UNION ALL
        SELECT f.id, f.name, f.type, f.parent FROM files f
        INNER JOIN descendants d ON f.parent = d.id
      )
      SELECT id, name FROM descendants WHERE type = 'file';
    `;
    const stmt = DB.prepare(query).bind(folderId);
    const { results } = await stmt.all();
    return results as { id: string; name: string }[];
  } catch (error) {
    console.error('CTE failed, falling back to JSON:', error);
    _fallbackMode = true;
    
    const nodes = getFallbackNodes();
    const result: { id: string; name: string }[] = [];
    function collect(parentId: string) {
      const children = nodes.filter(n => n.parent === parentId);
      for (const child of children) {
        if (child.type === 'file') {
          result.push({ id: child.id, name: child.name });
        } else {
          collect(child.id);
        }
      }
    }
    collect(folderId);
    return result;
  }
}

/** Get all folders (lightweight query selecting only id, name, parent) */
export async function getAllFolders(DB: any): Promise<{ id: string; name: string; parent: string }[]> {
  if (_fallbackMode) {
    return getFallbackNodes()
      .filter(n => n.type === 'folder')
      .map(n => ({ id: n.id, name: n.name, parent: n.parent }))
      .sort((a, b) => naturalCollator.compare(a.name, b.name));
  }

  try {
    const db = drizzle(DB);
    const results = await db.select({
      id: filesTable.id,
      name: filesTable.name,
      parent: filesTable.parent
    }).from(filesTable)
      .where(eq(filesTable.type, 'folder'))
      .all();
    return results.sort((a, b) => naturalCollator.compare(a.name, b.name));
  } catch {
    _fallbackMode = true;
    return getFallbackNodes()
      .filter(n => n.type === 'folder')
      .map(n => ({ id: n.id, name: n.name, parent: n.parent }))
      .sort((a, b) => naturalCollator.compare(a.name, b.name));
  }
}

/** Search files and folders efficiently using SQL LIKE / CTE instead of full-table JS scan */
export async function searchNodes(DB: any, rawQuery: string, semFilter = 'all', limit = 50): Promise<FileNode[]> {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return [];

  const filterFallback = () => {
    const nodes = getFallbackNodes();
    let targetNodes = nodes;
    if (semFilter !== 'all') {
      const semPrefix = semFilter.replace('sem', 'sem-');
      const semRoot = nodes.find(n => n.parent === 'root' && n.name.toLowerCase().includes(semPrefix));
      if (semRoot) {
        const descendants = new Set<string>();
        const queue = [semRoot.id];
        while (queue.length > 0) {
          const parentId = queue.shift()!;
          descendants.add(parentId);
          nodes.filter(n => n.parent === parentId).forEach(n => queue.push(n.id));
        }
        targetNodes = nodes.filter(n => descendants.has(n.parent) || descendants.has(n.id));
      }
    }
    return targetNodes
      .filter(n => n.name && n.name.toLowerCase().includes(q))
      .slice(0, limit);
  };

  if (_fallbackMode) return filterFallback();

  try {
    const likePattern = `%${q}%`;

    if (semFilter !== 'all') {
      const semPrefix = `%${semFilter.replace('sem', 'sem-')}%`;
      const semStmt = DB.prepare(
        `SELECT id FROM files WHERE parent = 'root' AND lower(name) LIKE ? LIMIT 1`
      ).bind(semPrefix);
      const semRoot = await semStmt.first();

      if (semRoot?.id) {
        const cteSql = `
          WITH RECURSIVE descendants AS (
            SELECT * FROM files WHERE id = ?
            UNION ALL
            SELECT f.* FROM files f
            INNER JOIN descendants d ON f.parent = d.id
          )
          SELECT id, type, name, parent, url, size, mime_type AS mimeType, contributor_name AS contributorName, added_at AS addedAt
          FROM descendants
          WHERE lower(name) LIKE ?
          LIMIT ?
        `;
        const { results } = await DB.prepare(cteSql).bind(semRoot.id, likePattern, limit).all();
        return results as FileNode[];
      }
    }

    const sql = `
      SELECT id, type, name, parent, url, size, mime_type AS mimeType, contributor_name AS contributorName, added_at AS addedAt
      FROM files
      WHERE lower(name) LIKE ?
      LIMIT ?
    `;
    const { results } = await DB.prepare(sql).bind(likePattern, limit).all();
    return results as FileNode[];
  } catch (error) {
    console.error('searchNodes failed, falling back to JSON:', error);
    _fallbackMode = true;
    return filterFallback();
  }
}
