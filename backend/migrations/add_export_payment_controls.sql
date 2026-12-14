-- Allows admins to pause new payment submissions and cancel existing payment
-- records without deleting their transaction and review history.
ALTER TABLE `export_payment_settings`
  ADD COLUMN `payments_enabled` tinyint(1) NOT NULL DEFAULT 1 AFTER `qr_image_path`;

ALTER TABLE `export_payments`
  MODIFY COLUMN `status` enum('pending','approved','rejected','cancelled') NOT NULL DEFAULT 'pending';
