-- FR-20 bảo trì (SCRUM-25), theo bảng maintenance_ticket của ERD v4.1. Mỗi báo hỏng có tối đa một phiếu bảo trì.
CREATE TABLE "maintenance_ticket" (
    "id" UUID NOT NULL,
    "incident_id" UUID NOT NULL,
    "equipment_id" UUID NOT NULL,
    "created_by" UUID NOT NULL,
    "status" VARCHAR(20) NOT NULL,
    "started_at" TIMESTAMPTZ,
    "completed_at" TIMESTAMPTZ,
    "note" TEXT,

    CONSTRAINT "maintenance_ticket_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "maintenance_ticket_status_valid" CHECK ("status" IN ('IN_PROGRESS', 'DONE')),
    CONSTRAINT "maintenance_ticket_done_has_time" CHECK (("status" = 'DONE') = ("completed_at" IS NOT NULL))
);
CREATE UNIQUE INDEX "maintenance_ticket_incident_id_key" ON "maintenance_ticket"("incident_id");
ALTER TABLE "maintenance_ticket" ADD CONSTRAINT "maintenance_ticket_incident_id_fkey" FOREIGN KEY ("incident_id") REFERENCES "incident_report"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "maintenance_ticket" ADD CONSTRAINT "maintenance_ticket_equipment_id_fkey" FOREIGN KEY ("equipment_id") REFERENCES "equipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "maintenance_ticket" ADD CONSTRAINT "maintenance_ticket_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Báo cáo thống kê (SCRUM-27) đếm báo hỏng theo khoảng thời gian.
CREATE INDEX "incident_report_created_at_idx" ON "incident_report"("created_at");
