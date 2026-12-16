CREATE INDEX `comment_reactions_pull_request_id_idx` ON `comment_reactions` (`pull_request_id`);--> statement-breakpoint
CREATE INDEX `comments_github_id_idx` ON `comments` (`github_id`);