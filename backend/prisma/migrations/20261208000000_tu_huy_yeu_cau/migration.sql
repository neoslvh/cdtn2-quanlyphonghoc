-- BR-07 theo SRS: yêu cầu đến giờ bắt đầu mà chưa duyệt xong bị hệ thống tự hủy (CANCELLED kèm lý do), không dùng trạng thái EXPIRED nữa.
UPDATE "usage_request" SET "status" = 'CANCELLED', "cancel_reason" = COALESCE("cancel_reason", 'Hệ thống tự hủy vì đến giờ bắt đầu sử dụng mà chưa được duyệt xong.'), "cancelled_at" = COALESCE("cancelled_at", "start_at") WHERE "status" = 'EXPIRED';
ALTER TABLE "usage_request" DROP CONSTRAINT "usage_request_status_valid";
ALTER TABLE "usage_request" ADD CONSTRAINT "usage_request_status_valid" CHECK ("status" IN ('DRAFT', 'PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'));
