-- Tài khoản đang giữ mật khẩu tạm từ trước khi có hạn 72 giờ được tính hạn từ lúc triển khai,
-- để người dùng chưa kịp đổi mật khẩu không bị khóa ngay khi cập nhật hệ thống.
UPDATE "user" SET "password_changed_at" = now() WHERE "must_change_password" = true AND "password_changed_at" IS NULL;
