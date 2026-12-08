-- FR-14: thời điểm đã gửi email cho thông báo. Thông báo có sẵn trước khi bật email coi như đã xử lý để không gửi dồn thư cũ.
ALTER TABLE "notification" ADD COLUMN "emailed_at" TIMESTAMPTZ;
UPDATE "notification" SET "emailed_at" = "created_at";

-- Tác vụ gửi email quét các thông báo chưa gửi theo thời điểm tạo.
CREATE INDEX "notification_unsent_idx" ON "notification"("created_at") WHERE "emailed_at" IS NULL;
