-- Thời điểm hệ thống đã nhắc nhân viên cơ sở vật chất về phòng quá giờ kết thúc mà chưa nhận trả, mỗi biên bản chỉ nhắc một lần.
ALTER TABLE "usage_handover" ADD COLUMN "overdue_notified_at" TIMESTAMPTZ;
