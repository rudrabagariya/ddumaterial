import { drizzle } from 'drizzle-orm/d1';
import { count, eq } from 'drizzle-orm';
import { donationsTable, feedbackTable } from '../db/schema';
import { env } from 'cloudflare:workers';

export function isAdmin(user: App.Locals['user']): boolean {
  const adminEmail = env.ADMIN_EMAIL;
  return Boolean(user && adminEmail && user.email === adminEmail);
}

export async function getAdminCounts(DB: any): Promise<{
  pendingContributions: number;
  openFeedback: number;
}> {
  try {
    const db = drizzle(DB);
    const [pendingRes, feedbackRes] = await Promise.all([
      db.select({ total: count(donationsTable.id) })
        .from(donationsTable)
        .where(eq(donationsTable.status, 'pending'))
        .all(),
      db.select({ total: count(feedbackTable.id) })
        .from(feedbackTable)
        .where(eq(feedbackTable.status, 'new'))
        .all()
    ]);

    return {
      pendingContributions: pendingRes[0]?.total || 0,
      openFeedback: feedbackRes[0]?.total || 0
    };
  } catch {
    return { pendingContributions: 0, openFeedback: 0 };
  }
}

