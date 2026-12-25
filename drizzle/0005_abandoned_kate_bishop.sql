ALTER TABLE `files` ADD `contributor_name` text;
--> statement-breakpoint
ALTER TABLE `donations` ADD `drive_file_id` text;--> statement-breakpoint
ALTER TABLE `donations` ADD `target_folder_id` text;--> statement-breakpoint
ALTER TABLE `donations` ADD `contributor_name` text;--> statement-breakpoint
ALTER TABLE `donations` ADD `file_size` text;--> statement-breakpoint
ALTER TABLE `donations` ADD `mime_type` text;