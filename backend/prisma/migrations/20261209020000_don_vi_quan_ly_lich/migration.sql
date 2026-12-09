-- Quyền nhập lịch học chính khóa theo cờ trên đơn vị thay vì so tên "Phòng Đào tạo".
ALTER TABLE "organization" ADD COLUMN "manages_schedule" BOOLEAN NOT NULL DEFAULT false;
UPDATE "organization" SET "manages_schedule" = true WHERE "name" = 'Phòng Đào tạo';
