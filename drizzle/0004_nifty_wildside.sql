ALTER TABLE `findings` ADD `dedupKey` varchar(160) NOT NULL;--> statement-breakpoint
UPDATE `findings` SET `dedupKey` = CONCAT('backfill:', `id`);--> statement-breakpoint
ALTER TABLE `findings` ADD CONSTRAINT `finding_dedup_key_unique` UNIQUE(`organizationId`,`dedupKey`);--> statement-breakpoint
ALTER TABLE `raw_source_records` ADD CONSTRAINT `raw_import_row_unique` UNIQUE(`organizationId`,`importId`,`rowNumber`);--> statement-breakpoint
ALTER TABLE `approval_lifecycle_settings` ADD CONSTRAINT `approval_lifecycle_settings_escalation_hours_positive` CHECK (`approval_lifecycle_settings`.`escalationHours` >= 1);--> statement-breakpoint
ALTER TABLE `approval_requests` ADD CONSTRAINT `approval_requests_required_approvals_positive` CHECK (`approval_requests`.`requiredApprovals` >= 1);--> statement-breakpoint
ALTER TABLE `approval_requests` ADD CONSTRAINT `approval_requests_escalation_level_non_negative` CHECK (`approval_requests`.`escalationLevel` >= 0);--> statement-breakpoint
ALTER TABLE `findings` ADD CONSTRAINT `findings_savings_non_negative` CHECK (`findings`.`annualSavingsMinor` >= 0);--> statement-breakpoint
ALTER TABLE `imports` ADD CONSTRAINT `imports_records_read_non_negative` CHECK (`imports`.`recordsRead` >= 0);--> statement-breakpoint
ALTER TABLE `imports` ADD CONSTRAINT `imports_records_written_non_negative` CHECK (`imports`.`recordsWritten` >= 0);--> statement-breakpoint
ALTER TABLE `invoices` ADD CONSTRAINT `invoices_amount_non_negative` CHECK (`invoices`.`amountMinor` >= 0);--> statement-breakpoint
ALTER TABLE `negotiation_threads` ADD CONSTRAINT `negotiation_threads_expected_savings_non_negative` CHECK (`negotiation_threads`.`expectedSavingsMinor` >= 0);--> statement-breakpoint
ALTER TABLE `recommendations` ADD CONSTRAINT `recommendations_savings_non_negative` CHECK (`recommendations`.`annualSavingsMinor` >= 0);--> statement-breakpoint
ALTER TABLE `subscriptions` ADD CONSTRAINT `subscriptions_unit_price_non_negative` CHECK (`subscriptions`.`unitPriceMinor` >= 0);--> statement-breakpoint
ALTER TABLE `subscriptions` ADD CONSTRAINT `subscriptions_seats_purchased_non_negative` CHECK (`subscriptions`.`seatsPurchased` >= 0);--> statement-breakpoint
ALTER TABLE `subscriptions` ADD CONSTRAINT `subscriptions_seats_assigned_non_negative` CHECK (`subscriptions`.`seatsAssigned` >= 0);--> statement-breakpoint
ALTER TABLE `usage_snapshots` ADD CONSTRAINT `usage_snapshots_active_users_non_negative` CHECK (`usage_snapshots`.`activeUsers` >= 0);--> statement-breakpoint
ALTER TABLE `usage_snapshots` ADD CONSTRAINT `usage_snapshots_total_users_non_negative` CHECK (`usage_snapshots`.`totalUsers` >= 0);--> statement-breakpoint
ALTER TABLE `usage_snapshots` ADD CONSTRAINT `usage_snapshots_usage_events_non_negative` CHECK (`usage_snapshots`.`usageEvents` >= 0);--> statement-breakpoint
ALTER TABLE `action_records` ADD CONSTRAINT `action_records_organization_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `action_records` ADD CONSTRAINT `action_records_requester_fk` FOREIGN KEY (`requestedByUserId`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `approval_lifecycle_settings` ADD CONSTRAINT `approval_lifecycle_settings_organization_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `approval_policies` ADD CONSTRAINT `approval_policies_organization_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `approval_requests` ADD CONSTRAINT `approval_requests_organization_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `approval_requests` ADD CONSTRAINT `approval_requests_recommendation_fk` FOREIGN KEY (`recommendationId`) REFERENCES `recommendations`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `approval_requests` ADD CONSTRAINT `approval_requests_requester_fk` FOREIGN KEY (`requesterUserId`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `approval_requests` ADD CONSTRAINT `approval_requests_policy_fk` FOREIGN KEY (`policyId`) REFERENCES `approval_policies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `approval_requests` ADD CONSTRAINT `approval_requests_parent_fk` FOREIGN KEY (`parentApprovalId`) REFERENCES `approval_requests`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `approval_votes` ADD CONSTRAINT `approval_votes_organization_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `approval_votes` ADD CONSTRAINT `approval_votes_request_fk` FOREIGN KEY (`approvalRequestId`) REFERENCES `approval_requests`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `approval_votes` ADD CONSTRAINT `approval_votes_approver_fk` FOREIGN KEY (`approverUserId`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `audit_events` ADD CONSTRAINT `audit_events_organization_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `contracts` ADD CONSTRAINT `contracts_organization_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `contracts` ADD CONSTRAINT `contracts_subscription_fk` FOREIGN KEY (`subscriptionId`) REFERENCES `subscriptions`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `employee_records` ADD CONSTRAINT `employee_records_organization_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `findings` ADD CONSTRAINT `findings_organization_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `findings` ADD CONSTRAINT `findings_subscription_fk` FOREIGN KEY (`subscriptionId`) REFERENCES `subscriptions`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `imports` ADD CONSTRAINT `imports_organization_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `imports` ADD CONSTRAINT `imports_user_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `invoices` ADD CONSTRAINT `invoices_organization_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `invoices` ADD CONSTRAINT `invoices_vendor_fk` FOREIGN KEY (`vendorId`) REFERENCES `vendors`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `invoices` ADD CONSTRAINT `invoices_subscription_fk` FOREIGN KEY (`subscriptionId`) REFERENCES `subscriptions`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `negotiation_threads` ADD CONSTRAINT `negotiation_threads_organization_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `negotiation_threads` ADD CONSTRAINT `negotiation_threads_vendor_fk` FOREIGN KEY (`vendorId`) REFERENCES `vendors`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `negotiation_threads` ADD CONSTRAINT `negotiation_threads_subscription_fk` FOREIGN KEY (`subscriptionId`) REFERENCES `subscriptions`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `negotiation_threads` ADD CONSTRAINT `negotiation_threads_user_fk` FOREIGN KEY (`createdByUserId`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `organization_members` ADD CONSTRAINT `organization_members_organization_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `organization_members` ADD CONSTRAINT `organization_members_user_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `raw_source_records` ADD CONSTRAINT `raw_source_records_organization_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `raw_source_records` ADD CONSTRAINT `raw_source_records_import_fk` FOREIGN KEY (`importId`) REFERENCES `imports`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `recommendations` ADD CONSTRAINT `recommendations_organization_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `recommendations` ADD CONSTRAINT `recommendations_finding_fk` FOREIGN KEY (`findingId`) REFERENCES `findings`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `subscriptions` ADD CONSTRAINT `subscriptions_organization_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `subscriptions` ADD CONSTRAINT `subscriptions_vendor_fk` FOREIGN KEY (`vendorId`) REFERENCES `vendors`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `usage_snapshots` ADD CONSTRAINT `usage_snapshots_organization_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `usage_snapshots` ADD CONSTRAINT `usage_snapshots_subscription_fk` FOREIGN KEY (`subscriptionId`) REFERENCES `subscriptions`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `vendors` ADD CONSTRAINT `vendors_organization_fk` FOREIGN KEY (`organizationId`) REFERENCES `organizations`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `finding_subscription_idx` ON `findings` (`organizationId`,`subscriptionId`);