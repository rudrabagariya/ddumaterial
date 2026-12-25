CREATE INDEX IF NOT EXISTS idx_files_parent ON files (parent);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_files_type ON files (type);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_comments_file_created ON comments (file_id, created_at DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_starred_user_at ON starred_files (user_id, starred_at DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_starred_file ON starred_files (file_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_donations_status_at ON donations (status, submitted_at DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_donations_user_status ON donations (user_id, status);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_feedback_status_at ON feedback (status, submitted_at DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_recently_viewed_user_at ON recently_viewed (user_id, viewed_at DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_recently_viewed_at ON recently_viewed (viewed_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_user_last_active ON user (last_active_at);

