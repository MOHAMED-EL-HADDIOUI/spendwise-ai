CREATE TABLE `action_records` (
	`id` varchar(36) NOT NULL,
	`organizationId` int NOT NULL,
	`type` enum('send_email','cancel','downgrade','export','tenant_deletion') NOT NULL,
	`targetType` varchar(64) NOT NULL,
	`targetId` varchar(36) NOT NULL,
	`requestedByUserId` int NOT NULL,
	`approvedByUserId` int,
	`dryRun` boolean NOT NULL DEFAULT true,
	`status` enum('pending','dry_run','completed','failed','blocked') NOT NULL DEFAULT 'pending',
	`idempotencyKey` varchar(255) NOT NULL,
	`result` json,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`completedAt` timestamp,
	CONSTRAINT `action_records_id` PRIMARY KEY(`id`),
	CONSTRAINT `action_idempotency_unique` UNIQUE(`organizationId`,`idempotencyKey`)
);
--> statement-breakpoint
CREATE TABLE `approval_policies` (
	`id` varchar(36) NOT NULL,
	`organizationId` int NOT NULL,
	`actionType` enum('cancel','downgrade','send_email','export','tenant_deletion') NOT NULL,
	`maxAnnualValueMinor` int,
	`requiredRole` enum('owner','finance_admin','procurement_admin','approver','analyst','viewer') NOT NULL,
	`requiresTwoPersonApproval` boolean NOT NULL DEFAULT false,
	`sandboxRequired` boolean NOT NULL DEFAULT true,
	`isActive` boolean NOT NULL DEFAULT true,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `approval_policies_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `approval_requests` (
	`id` varchar(36) NOT NULL,
	`organizationId` int NOT NULL,
	`recommendationId` varchar(36) NOT NULL,
	`requesterUserId` int NOT NULL,
	`approverUserId` int,
	`requiredRole` enum('owner','finance_admin','procurement_admin','approver','analyst','viewer') NOT NULL,
	`decision` enum('pending','approved','rejected','expired') NOT NULL DEFAULT 'pending',
	`comments` text,
	`expiresAt` timestamp NOT NULL,
	`decidedAt` timestamp,
	`escalationLevel` int NOT NULL DEFAULT 0,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `approval_requests_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `audit_events` (
	`id` varchar(36) NOT NULL,
	`organizationId` int NOT NULL,
	`actorUserId` int,
	`eventType` varchar(128) NOT NULL,
	`entityType` varchar(64) NOT NULL,
	`entityId` varchar(36) NOT NULL,
	`beforeJson` json,
	`afterJson` json,
	`ipAddress` varchar(64),
	`traceId` varchar(128) NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `audit_events_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `contracts` (
	`id` varchar(36) NOT NULL,
	`organizationId` int NOT NULL,
	`subscriptionId` varchar(36) NOT NULL,
	`startDate` timestamp,
	`endDate` timestamp,
	`autoRenewal` boolean NOT NULL DEFAULT false,
	`noticeDeadline` timestamp,
	`documentKey` varchar(512),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	`deletedAt` timestamp,
	CONSTRAINT `contracts_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `findings` (
	`id` varchar(36) NOT NULL,
	`organizationId` int NOT NULL,
	`subscriptionId` varchar(36),
	`type` enum('unused','underutilized','duplicate','renewal','price_anomaly','auto_renewal_risk') NOT NULL,
	`severity` enum('low','medium','high','critical') NOT NULL,
	`evidence` json NOT NULL,
	`calculationInputs` json NOT NULL,
	`annualSavingsMinor` int NOT NULL,
	`currency` varchar(3) NOT NULL,
	`confidence` decimal(5,4) NOT NULL,
	`ruleVersion` varchar(64) NOT NULL,
	`status` enum('open','reviewing','accepted','dismissed','resolved') NOT NULL DEFAULT 'open',
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	`resolvedAt` timestamp,
	CONSTRAINT `findings_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `imports` (
	`id` varchar(36) NOT NULL,
	`organizationId` int NOT NULL,
	`type` enum('subscriptions','invoices','contracts','employees','usage') NOT NULL,
	`fileName` varchar(255) NOT NULL,
	`sourceKey` varchar(512),
	`status` enum('pending','processing','completed','failed') NOT NULL DEFAULT 'pending',
	`recordsRead` int NOT NULL DEFAULT 0,
	`recordsWritten` int NOT NULL DEFAULT 0,
	`errorSummary` text,
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`completedAt` timestamp,
	CONSTRAINT `imports_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `negotiation_threads` (
	`id` varchar(36) NOT NULL,
	`organizationId` int NOT NULL,
	`vendorId` varchar(36) NOT NULL,
	`subscriptionId` varchar(36) NOT NULL,
	`subject` varchar(512) NOT NULL,
	`status` enum('candidate','draft','review','approved','sent') NOT NULL DEFAULT 'candidate',
	`sandboxMode` boolean NOT NULL DEFAULT true,
	`expectedSavingsMinor` int NOT NULL DEFAULT 0,
	`currency` varchar(3) NOT NULL,
	`createdByUserId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `negotiation_threads_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `organization_members` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`userId` int NOT NULL,
	`role` enum('owner','finance_admin','procurement_admin','approver','analyst','viewer') NOT NULL,
	`status` enum('active','invited','suspended') NOT NULL DEFAULT 'active',
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `organization_members_id` PRIMARY KEY(`id`),
	CONSTRAINT `organization_member_unique` UNIQUE(`organizationId`,`userId`)
);
--> statement-breakpoint
CREATE TABLE `organizations` (
	`id` int AUTO_INCREMENT NOT NULL,
	`name` varchar(255) NOT NULL,
	`billingPlan` varchar(64) NOT NULL DEFAULT 'sandbox',
	`baseCurrency` varchar(3) NOT NULL DEFAULT 'EUR',
	`timezone` varchar(64) NOT NULL DEFAULT 'Europe/Paris',
	`status` enum('active','suspended','deleting') NOT NULL DEFAULT 'active',
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	`deletedAt` timestamp,
	CONSTRAINT `organizations_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `raw_source_records` (
	`id` varchar(36) NOT NULL,
	`organizationId` int NOT NULL,
	`importId` varchar(36) NOT NULL,
	`rowNumber` int NOT NULL,
	`rawPayload` json NOT NULL,
	`normalizedPayload` json,
	`processingStatus` enum('accepted','rejected','normalized') NOT NULL DEFAULT 'accepted',
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `raw_source_records_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `recommendations` (
	`id` varchar(36) NOT NULL,
	`organizationId` int NOT NULL,
	`findingId` varchar(36) NOT NULL,
	`actionType` enum('cancel','downgrade','consolidate','renegotiate','review') NOT NULL,
	`rationale` text NOT NULL,
	`assumptions` json NOT NULL,
	`annualSavingsMinor` int NOT NULL,
	`currency` varchar(3) NOT NULL,
	`ownerUserId` int,
	`dueAt` timestamp,
	`status` enum('draft','pending_approval','approved','rejected','executed') NOT NULL DEFAULT 'draft',
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `recommendations_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `subscriptions` (
	`id` varchar(36) NOT NULL,
	`organizationId` int NOT NULL,
	`vendorId` varchar(36) NOT NULL,
	`applicationName` varchar(255) NOT NULL,
	`category` varchar(120),
	`ownerName` varchar(255),
	`department` varchar(255),
	`seatsPurchased` int NOT NULL DEFAULT 0,
	`seatsAssigned` int NOT NULL DEFAULT 0,
	`unitPriceMinor` int NOT NULL,
	`billingCadence` enum('monthly','quarterly','annual') NOT NULL,
	`currency` varchar(3) NOT NULL,
	`status` enum('active','paused','cancelled','trial') NOT NULL DEFAULT 'active',
	`source` varchar(64) NOT NULL DEFAULT 'manual',
	`rawRecordId` varchar(36),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	`deletedAt` timestamp,
	CONSTRAINT `subscriptions_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `usage_snapshots` (
	`id` varchar(36) NOT NULL,
	`organizationId` int NOT NULL,
	`subscriptionId` varchar(36) NOT NULL,
	`periodStart` timestamp NOT NULL,
	`periodEnd` timestamp NOT NULL,
	`activeUsers` int NOT NULL DEFAULT 0,
	`totalUsers` int NOT NULL DEFAULT 0,
	`usageEvents` int NOT NULL DEFAULT 0,
	`lastActivityAt` timestamp,
	`source` varchar(64) NOT NULL,
	`ingestedAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `usage_snapshots_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `vendors` (
	`id` varchar(36) NOT NULL,
	`organizationId` int NOT NULL,
	`canonicalName` varchar(255) NOT NULL,
	`normalizedName` varchar(255) NOT NULL,
	`domains` json NOT NULL,
	`category` varchar(120),
	`contactEmail` varchar(320),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	`deletedAt` timestamp,
	CONSTRAINT `vendors_id` PRIMARY KEY(`id`),
	CONSTRAINT `vendor_org_normalized_unique` UNIQUE(`organizationId`,`normalizedName`)
);
--> statement-breakpoint
ALTER TABLE `users` MODIFY COLUMN `role` enum('user','admin','owner','finance_admin','procurement_admin','approver','analyst','viewer') NOT NULL DEFAULT 'viewer';--> statement-breakpoint
UPDATE `users` SET `role` = CASE WHEN `role` = 'admin' THEN 'owner' ELSE 'viewer' END WHERE `role` IN ('user', 'admin');--> statement-breakpoint
ALTER TABLE `users` MODIFY COLUMN `role` enum('owner','finance_admin','procurement_admin','approver','analyst','viewer') NOT NULL DEFAULT 'viewer';--> statement-breakpoint
CREATE INDEX `policy_organization_idx` ON `approval_policies` (`organizationId`,`actionType`);--> statement-breakpoint
CREATE INDEX `approval_organization_idx` ON `approval_requests` (`organizationId`,`decision`,`expiresAt`);--> statement-breakpoint
CREATE INDEX `audit_organization_idx` ON `audit_events` (`organizationId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `contract_subscription_idx` ON `contracts` (`organizationId`,`subscriptionId`);--> statement-breakpoint
CREATE INDEX `finding_organization_idx` ON `findings` (`organizationId`,`status`,`severity`);--> statement-breakpoint
CREATE INDEX `import_organization_idx` ON `imports` (`organizationId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `negotiation_organization_idx` ON `negotiation_threads` (`organizationId`,`status`);--> statement-breakpoint
CREATE INDEX `organization_member_user_idx` ON `organization_members` (`userId`);--> statement-breakpoint
CREATE INDEX `raw_import_idx` ON `raw_source_records` (`organizationId`,`importId`);--> statement-breakpoint
CREATE INDEX `recommendation_organization_idx` ON `recommendations` (`organizationId`,`status`);--> statement-breakpoint
CREATE INDEX `subscription_organization_idx` ON `subscriptions` (`organizationId`);--> statement-breakpoint
CREATE INDEX `subscription_vendor_idx` ON `subscriptions` (`organizationId`,`vendorId`);--> statement-breakpoint
CREATE INDEX `usage_subscription_idx` ON `usage_snapshots` (`organizationId`,`subscriptionId`,`periodEnd`);--> statement-breakpoint
CREATE INDEX `vendor_organization_idx` ON `vendors` (`organizationId`);
