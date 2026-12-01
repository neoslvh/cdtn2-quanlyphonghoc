-- FR-04 quản lý thiết bị (SCRUM-9): chỉ nhận bốn loại thiết bị gắn với phòng, và chỉ mục để lọc thiết bị theo phòng.
ALTER TABLE "equipment" ADD CONSTRAINT "equipment_type_valid" CHECK ("equipment_type" IN ('PROJECTOR', 'MICROPHONE', 'AUDIO', 'AIR_CONDITIONER'));
CREATE INDEX "equipment_room_id_idx" ON "equipment"("room_id");
