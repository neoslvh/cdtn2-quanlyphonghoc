-- Lượt quét gửi email lọc thư chưa gửi và đã đến giờ gửi lại.
CREATE INDEX "notification_emailed_at_email_next_attempt_at_idx" ON "notification"("emailed_at", "email_next_attempt_at");
