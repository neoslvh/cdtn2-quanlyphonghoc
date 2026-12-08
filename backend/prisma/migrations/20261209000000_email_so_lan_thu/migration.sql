-- FR-14: đếm số lần gửi email lỗi. Thư lỗi đủ 5 lần thì thôi gửi để không chặn các thông báo mới phía sau.
ALTER TABLE "notification" ADD COLUMN "email_attempts" INTEGER NOT NULL DEFAULT 0;
