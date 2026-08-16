ALTER TABLE `recommendations` ADD `generatedBy` varchar(160);--> statement-breakpoint
CREATE TABLE `recommendation_feedback` (
	`id` varchar(36) NOT NULL,
	`recommendationId` varchar(36) NOT NULL,
	`organizationId` int NOT NULL,
	`userId` int NOT NULL,
	`decision` enum('accepted','rejected') NOT NULL,
	`comment` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `recommendation_feedback_id` PRIMARY KEY(`id`),
	CONSTRAINT `one_feedback_per_user_per_recommendation` UNIQUE(`recommendationId`,`userId`)
);--> statement-breakpoint
CREATE TABLE `llm_invocations` (
	`id` varchar(36) NOT NULL,
	`organizationId` int NOT NULL,
	`entityType` varchar(40) NOT NULL,
	`entityId` varchar(36) NOT NULL,
	`purpose` varchar(40) NOT NULL,
	`model` varchar(80) NOT NULL,
	`source` enum('model','deterministic_fallback') NOT NULL,
	`promptTokens` int,
	`completionTokens` int,
	`latencyMs` int,
	`cacheHit` boolean NOT NULL DEFAULT false,
	`fallbackReason` varchar(191),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `llm_invocations_id` PRIMARY KEY(`id`)
);--> statement-breakpoint
ALTER TABLE `recommendation_feedback` ADD CONSTRAINT `recommendation_feedback_recommendation_fk` FOREIGN KEY (`recommendationId`) REFERENCES `recommendations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `recommendation_feedback` ADD CONSTRAINT `recommendation_feedback_organization_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `recommendation_feedback` ADD CONSTRAINT `recommendation_feedback_user_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `llm_invocations` ADD CONSTRAINT `llm_invocations_organization_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `recommendation_feedback_recommendation_idx` ON `recommendation_feedback` (`recommendationId`);--> statement-breakpoint
CREATE INDEX `llm_invocations_org_created_idx` ON `llm_invocations` (`organizationId`,`createdAt`);
