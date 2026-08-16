CREATE TABLE `approval_lifecycle_settings` (
	`id` varchar(36) NOT NULL,
	`organizationId` int NOT NULL,
	`scheduleCronTaskUid` varchar(65),
	`escalationHours` int NOT NULL DEFAULT 72,
	`enabled` boolean NOT NULL DEFAULT true,
	`lastProcessedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `approval_lifecycle_settings_id` PRIMARY KEY(`id`),
	CONSTRAINT `approval_lifecycle_organization_unique` UNIQUE(`organizationId`)
);
--> statement-breakpoint
CREATE TABLE `approval_votes` (
	`id` varchar(36) NOT NULL,
	`organizationId` int NOT NULL,
	`approvalRequestId` varchar(36) NOT NULL,
	`approverUserId` int NOT NULL,
	`decision` enum('approved','rejected') NOT NULL,
	`comments` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `approval_votes_id` PRIMARY KEY(`id`),
	CONSTRAINT `approval_vote_actor_unique` UNIQUE(`approvalRequestId`,`approverUserId`)
);
--> statement-breakpoint
ALTER TABLE `approval_requests` ADD `policyId` varchar(36);--> statement-breakpoint
ALTER TABLE `approval_requests` ADD `parentApprovalId` varchar(36);--> statement-breakpoint
ALTER TABLE `approval_requests` ADD `requiredApprovals` int DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `approval_requests` ADD `escalatedAt` timestamp;--> statement-breakpoint
ALTER TABLE `approval_requests` ADD CONSTRAINT `approval_escalation_parent_unique` UNIQUE(`parentApprovalId`);--> statement-breakpoint
CREATE INDEX `approval_lifecycle_task_idx` ON `approval_lifecycle_settings` (`scheduleCronTaskUid`);--> statement-breakpoint
CREATE INDEX `approval_vote_organization_idx` ON `approval_votes` (`organizationId`,`approvalRequestId`);