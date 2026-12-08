-- Cấu hình hệ thống quản trị viên đổi được mà không sửa mã nguồn. BR-02: số ngày làm việc phải gửi yêu cầu trước, mặc định 3.
CREATE TABLE "system_setting" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "key" VARCHAR(50) NOT NULL,
    "value" JSONB NOT NULL,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "system_setting_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "system_setting_key_key" ON "system_setting"("key");

INSERT INTO "system_setting" ("key", "value") VALUES ('lead_workdays', '3');
