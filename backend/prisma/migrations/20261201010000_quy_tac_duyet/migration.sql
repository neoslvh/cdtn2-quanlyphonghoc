-- FR-12, FR-16: chuỗi duyệt sinh từ bảng quy tắc (SCRUM-17, SCRUM-21), theo bảng approval_rule của ERD v4.1.

-- BR-04: hoạt động sau 18:00 do Trung tâm Hỗ trợ Sinh viên xác nhận. Cơ sở dữ liệu đã có thì thêm đơn vị này nếu chưa có.
INSERT INTO "organization" ("id", "name", "type", "active")
SELECT gen_random_uuid(), 'Trung tâm Hỗ trợ Sinh viên', 'APPROVAL_UNIT', true
WHERE EXISTS (SELECT 1 FROM "organization")
  AND NOT EXISTS (SELECT 1 FROM "organization" WHERE "name" = 'Trung tâm Hỗ trợ Sinh viên');

CREATE TABLE "approval_rule" (
    "id" UUID NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "priority" INTEGER NOT NULL,
    "condition_json" JSONB NOT NULL,
    "target_org_id" UUID NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "approval_rule_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "approval_rule_priority_positive" CHECK ("priority" > 0)
);
CREATE UNIQUE INDEX "approval_rule_code_key" ON "approval_rule"("code");
ALTER TABLE "approval_rule" ADD CONSTRAINT "approval_rule_target_org_id_fkey" FOREIGN KEY ("target_org_id") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Ba quy tắc lấy từ BR-03 đến BR-05 của SRS. Cơ sở dữ liệu mới (chưa có đơn vị) thì seed tạo sau.
INSERT INTO "approval_rule" ("id", "code", "name", "priority", "condition_json", "target_org_id", "active")
SELECT gen_random_uuid(), r.code, r.name, r.priority, r.cond::jsonb, o.id, true
FROM (VALUES
    ('PDT_HANH_CHINH', 'Hoạt động từ 07:00 đến 18:00 do Phòng Đào tạo xác nhận', 10, '{"timeFrom":"07:00","timeTo":"18:00"}', 'Phòng Đào tạo'),
    ('TTHTSV_BUOI_TOI', 'Hoạt động sau 18:00 do Trung tâm Hỗ trợ Sinh viên xác nhận', 20, '{"timeFrom":"18:00","timeTo":"21:30"}', 'Trung tâm Hỗ trợ Sinh viên'),
    ('BGH_TU_200', 'Hoạt động từ 200 người cần Ban Giám hiệu phê duyệt', 30, '{"minParticipants":200}', 'Ban Giám hiệu')
) AS r(code, name, priority, cond, org)
JOIN "organization" o ON o."name" = r.org
ON CONFLICT ("code") DO NOTHING;
