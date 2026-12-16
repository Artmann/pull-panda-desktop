ALTER TABLE `checks` ADD `check_suite_id` integer;--> statement-breakpoint
-- Earlier syncs could insert the same check run again on every sync. Keep one
-- row per check run (a live one if there is one, else the newest) before the
-- unique index is created.
DELETE FROM `checks` WHERE `id` NOT IN (
  SELECT `id` FROM (
    SELECT `id`, ROW_NUMBER() OVER (
      PARTITION BY `pull_request_id`, `github_id`
      ORDER BY `deleted_at` IS NOT NULL, `synced_at` DESC, `id`
    ) AS `rank`
    FROM `checks`
  ) WHERE `rank` = 1
);--> statement-breakpoint
CREATE UNIQUE INDEX `checks_pull_request_id_github_id_idx` ON `checks` (`pull_request_id`,`github_id`);
