CREATE TABLE `employee_records` (
	`id` varchar(36) NOT NULL,
	`organizationId` int NOT NULL,
	`identifierHash` varchar(128) NOT NULL,
	`status` enum('active','inactive','unknown') NOT NULL DEFAULT 'unknown',
	`lastSeenAt` timestamp,
	`source` varchar(64) NOT NULL,
	`rawRecordId` varchar(36),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `employee_records_id` PRIMARY KEY(`id`),
	CONSTRAINT `employee_org_identifier_unique` UNIQUE(`organizationId`,`identifierHash`)
);
--> statement-breakpoint
CREATE TABLE `invoices` (
	`id` varchar(36) NOT NULL,
	`organizationId` int NOT NULL,
	`vendorId` varchar(36) NOT NULL,
	`subscriptionId` varchar(36),
	`invoiceNumber` varchar(255) NOT NULL,
	`amountMinor` int NOT NULL,
	`currency` varchar(3) NOT NULL,
	`invoiceDate` timestamp,
	`dueDate` timestamp,
	`rawRecordId` varchar(36),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `invoices_id` PRIMARY KEY(`id`),
	CONSTRAINT `invoice_org_number_unique` UNIQUE(`organizationId`,`invoiceNumber`)
);
--> statement-breakpoint
CREATE INDEX `employee_organization_idx` ON `employee_records` (`organizationId`,`status`);--> statement-breakpoint
CREATE INDEX `invoice_organization_idx` ON `invoices` (`organizationId`,`vendorId`);