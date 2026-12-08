import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { Alert, Button, DatePicker, Form, Input, InputNumber, Result, Select, Tag, Upload, message } from 'antd';
import dayjs from 'dayjs';
import { api } from '../api';
import { useAuth } from '../auth';
import { CompetingAlert, ConflictAlert, StepsView, fmtRange } from '../components';
import { CAMPUSES, EQUIPMENT, REQUEST_STATUS, ROOM_TYPE } from '../constants';

// WF-03: phiếu đề xuất sử dụng phòng (FR-07). Lưu nháp chỉ kiểm tra định dạng, gửi mới kiểm tra toàn bộ quy tắc ở máy chủ.
// Có tham số id trên đường dẫn thì là sửa một phiếu nháp đã lưu (SCRUM-14). Phòng chọn ngay trong phiếu: danh sách chỉ gồm
// phòng còn trống theo giờ và số người đã nhập, lọc thêm theo cơ sở và loại phòng, không phải sang trang tra cứu.
export default function RequestForm() {
  const { id } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const { state } = useLocation();
  const [form] = Form.useForm();
  const [orgs, setOrgs] = useState([]);
  const [rooms, setRooms] = useState([]);
  const [freeRooms, setFreeRooms] = useState(null);
  const [roomsLoading, setRoomsLoading] = useState(false);
  const [roomsError, setRoomsError] = useState(null);
  const [files, setFiles] = useState([]);
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(null);
  const autoFilledRoomId = useRef(null);
  const watchedCount = Form.useWatch('participantCount', form);
  const roomId = Form.useWatch('roomId', form);
  const equipmentValues = Form.useWatch('equipment', form) || [];
  const range = Form.useWatch('range', form);
  const campus = Form.useWatch('campus', form);
  const roomType = Form.useWatch('roomType', form);
  const timed = Boolean(range?.[0] && range?.[1] && range[1].isSame(range[0], 'day') && range[1].isAfter(range[0]));
  const from = timed ? range[0].format() : '';
  const to = timed ? range[1].format() : '';

  // Phòng còn trống theo giờ, số người, cơ sở, loại phòng. Chưa chọn giờ thì là mọi phòng đang dùng được. Chờ 300ms sau lần
  // nhập cuối mới gọi; khi máy chủ báo điều kiện sai (ví dụ kết thúc sau 21:30) thì hiện lý do, không hiện danh sách cũ.
  useEffect(() => {
    const q = new URLSearchParams({ pageSize: 100 });
    if (from) {
      q.set('from', from);
      q.set('to', to);
    }
    if (watchedCount > 0) q.set('capacity', watchedCount);
    if (campus) q.set('campus', campus);
    if (roomType) q.set('roomType', roomType);
    let live = true;
    setRoomsLoading(true);
    const timer = setTimeout(() => {
      api(`/rooms/available?${q}`)
        .then((d) => { if (live) { setFreeRooms(d.items); setRoomsError(null); } })
        .catch((e) => {
          if (!live) return;
          // Điều kiện sai (400) thì không có phòng nào hợp lệ. Lỗi mạng, lỗi máy chủ thì giữ danh sách cũ và báo rõ.
          if (e.status === 400) {
            setFreeRooms([]);
            setRoomsError(e.details?.[0]?.message || e.message);
          } else {
            setRoomsError('Không tải được danh sách phòng trống, danh sách đang hiện có thể chưa cập nhật.');
            message.error(e.message);
          }
        })
        .finally(() => live && setRoomsLoading(false));
    }, 300);
    return () => { live = false; clearTimeout(timer); };
  }, [from, to, watchedCount, campus, roomType]);

  useEffect(() => {
    api('/organizations').then((d) => setOrgs(d.items)).catch((e) => setError(e));
    api('/rooms').then((d) => setRooms(d.items)).catch((e) => setError(e));
  }, []);
  useEffect(() => {
    if (!id) return;
    api(`/requests/${id}`)
      .then(({ request: r }) => {
        if (r.status !== 'DRAFT') return navigate(`/requests/${id}`, { replace: true });
        autoFilledRoomId.current = r.room.id;
        setDraft(r);
        setFiles(r.attachments.map((a) => ({ uid: a.id, name: a.fileName, status: 'done', uploaded: true })));
        form.setFieldsValue({
          organizationId: r.organizationId,
          roomId: r.room.id,
          purpose: r.purpose,
          range: [dayjs(r.startAt), dayjs(r.endAt)],
          participantCount: r.participantCount,
          equipment: r.equipment.map(({ itemType, quantity, otherDescription }) => ({ itemType, quantity, otherDescription: otherDescription || undefined })),
        });
      })
      .catch((e) => setError(e));
  }, [id, form, navigate]);
  useEffect(() => {
    if (!orgs.length || id) return;
    form.setFieldValue('organizationId', orgs.find((o) => o.id === user.organization?.id)?.id);
  }, [orgs, form, user, id]);

  const initial = {
    roomId: state?.roomId,
    range: state?.startAt ? [dayjs(state.startAt), dayjs(state.endAt)] : undefined,
    participantCount: state?.participantCount,
    equipment: [],
  };
  const room = rooms.find((r) => r.id === roomId);
  // Phòng đang chọn luôn có trong danh sách, kể cả khi không còn trống theo điều kiện mới, để người dùng thấy và đổi.
  const staleRoom = Boolean(room && freeRooms && !freeRooms.some((r) => r.id === room.id));
  const roomOptions = [
    ...(staleRoom ? [{ value: room.id, label: `${room.code} · ${room.name} · ${room.capacity} chỗ (không còn phù hợp)` }] : []),
    ...(freeRooms || rooms.filter((r) => r.status === 'AVAILABLE')).map((r) => ({ value: r.id, label: `${r.code} · ${r.name} · ${r.capacity} chỗ · ${r.campus}` })),
  ];
  const roomEquipment = room?.equipment || {};
  const availableEquipmentTypes = Object.keys(roomEquipment).filter((type) => roomEquipment[type] > 0);
  const usedEquipmentTypes = new Set(equipmentValues.map((item) => item?.itemType));
  const remainingEquipmentTypes = [
    ...availableEquipmentTypes.filter((type) => !usedEquipmentTypes.has(type)),
    ...(!usedEquipmentTypes.has('OTHER') ? ['OTHER'] : []),
  ];

  // Khi đổi sang một phòng khác, thêm sẵn từng loại thiết bị hiện có để người dùng chỉ cần điều chỉnh số lượng cần dùng.
  useEffect(() => {
    if (!room || autoFilledRoomId.current === room.id || (id && !draft)) return;
    const currentEquipment = form.getFieldValue('equipment') || [];
    const equipment = currentEquipment.length
      ? currentEquipment
        .filter((item) => item?.itemType === 'OTHER' || roomEquipment[item?.itemType] > 0)
        .map((item) => item.itemType === 'OTHER' ? item : { ...item, quantity: Math.min(item.quantity || 1, roomEquipment[item.itemType]) })
      : Object.entries(roomEquipment)
        .filter(([, quantity]) => quantity > 0)
        .map(([itemType]) => ({ itemType, quantity: 1 }));
    form.setFieldValue('equipment', equipment);
    autoFilledRoomId.current = room.id;
  }, [room, roomEquipment, id, draft, form]);

  const payload = (v) => ({
    organizationId: v.organizationId,
    roomId: v.roomId,
    purpose: v.purpose,
    startAt: v.range?.[0]?.format(),
    endAt: v.range?.[1]?.format(),
    participantCount: v.participantCount,
    equipment: (v.equipment || []).filter(Boolean).map(({ itemType, quantity, otherDescription }) => ({ itemType, quantity: quantity || 1, ...(itemType === 'OTHER' ? { otherDescription } : {}) })),
  });

  const showFieldErrors = (err) => {
    const map = { startAt: 'range', endAt: 'range' };
    const fields = (err.details || []).filter((d) => d.field).map((d) => ({ name: (map[d.field] || d.field).split('.').map((p) => (/^\d+$/.test(p) ? Number(p) : p)), errors: [d.message] }));
    if (fields.length) form.setFields(fields);
    return fields.length > 0;
  };

  // Lưu bản nháp (tạo mới hoặc sửa), rồi tải các tệp đính kèm chưa tải lên.
  const save = async (values) => {
    const body = payload(values);
    const d = draft ? await api(`/requests/${draft.id}`, { method: 'PATCH', body }) : await api('/requests', { method: 'POST', body });
    let current = d.request;
    setDraft(current);
    for (const f of files.filter((x) => !x.uploaded)) {
      const fd = new FormData();
      fd.append('file', f.originFileObj);
      current = (await api(`/requests/${current.id}/attachments`, { method: 'POST', body: fd })).request;
      f.uploaded = true;
      setDraft(current);
    }
    return current;
  };

  const run = async (action) => {
    setError(null);
    let values;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    setBusy(true);
    try {
      const saved = await save(values);
      if (action === 'draft') {
        message.success(`Đã lưu nháp ${saved.code}`);
      } else {
        const d = await api(`/requests/${saved.id}/submit`, { method: 'POST' });
        setSent(d.request);
      }
    } catch (err) {
      if (!showFieldErrors(err)) setError(err);
    } finally {
      setBusy(false);
    }
  };

  if (sent) {
    const [color, label] = REQUEST_STATUS[sent.status];
    return (
      <div className="app-content">
        <Result
          status="success"
          title={`Đã gửi yêu cầu ${sent.code}`}
          subTitle={<>Trạng thái: <Tag color={color}>{label}</Tag> Phòng {sent.room.code}, {fmtRange(sent.startAt, sent.endAt)}</>}
          extra={[
            <Button key="view" type="primary" onClick={() => navigate(`/requests/${sent.id}`)}>Xem yêu cầu</Button>,
            <Button key="new" onClick={() => { form.resetFields(); setDraft(null); setFiles([]); setSent(null); navigate('/requests/new'); }}>Tạo phiếu khác</Button>,
          ]}
        />
        <CompetingAlert items={sent.competing} />
        <div className="panel">
          <h2>Tiến độ duyệt</h2>
          <StepsView steps={sent.steps} />
        </div>
      </div>
    );
  }

  return (
    <>
      <section className="app-band">
        <h1>{draft && id ? `Sửa phiếu ${draft.code}` : 'Phiếu đề xuất sử dụng phòng'}</h1>
        <p>Điền thông tin, lưu nháp để làm tiếp sau hoặc gửi để các đơn vị duyệt.</p>
      </section>
      <div className="app-content">
        {error && (error.code === 'ROOM_CONFLICT' ? <ConflictAlert error={error} /> : <Alert type="error" showIcon title={error.message} style={{ marginBottom: 16 }} />)}
        <Form form={form} layout="vertical" requiredMark={false} initialValues={initial} disabled={busy}>
          <div className="panel">
            <h2>1. Thông tin chung</h2>
            <div className="form-row">
              <Form.Item label="Đơn vị đăng ký" name="organizationId" rules={[{ required: true, message: 'Chọn đơn vị' }]} className="grow2">
                <Select size="large" showSearch={{ optionFilterProp: 'label' }} placeholder="Chọn khoa hoặc phòng ban" options={orgs.map((o) => ({ value: o.id, label: o.name }))} />
              </Form.Item>
              <Form.Item label="Người đề xuất">
                <Input size="large" value={user.fullName} readOnly />
              </Form.Item>
            </div>
            <div className="form-row">
              <Form.Item
                label="Thời gian sử dụng"
                name="range"
                className="grow2"
                rules={[{ required: true, message: 'Chọn thời gian' }, { validator: (_, v) => (!v || v[1].isSame(v[0], 'day') ? Promise.resolve() : Promise.reject(new Error('Bắt đầu và kết thúc phải cùng một ngày'))) }]}
              >
                <DatePicker.RangePicker showTime={{ format: 'HH:mm', minuteStep: 15 }} format="DD/MM/YYYY HH:mm" size="large" style={{ width: '100%' }} />
              </Form.Item>
              <Form.Item label="Số người tham dự" name="participantCount" rules={[{ required: true, message: 'Nhập số người' }]}>
                <InputNumber min={1} max={1000} size="large" style={{ width: '100%' }} />
              </Form.Item>
            </div>
            <Form.Item label="Mục đích sử dụng" name="purpose" rules={[{ required: true, message: 'Nhập mục đích' }, { max: 500, message: 'Tối đa 500 ký tự' }]}>
              <Input.TextArea rows={3} placeholder="Sinh hoạt chuyên đề, hội thảo, hoạt động của đơn vị..." />
            </Form.Item>
          </div>

          <div className="panel">
            <h2>2. Phòng</h2>
            <div className="form-row">
              <Form.Item label="Cơ sở" name="campus">
                <Select size="large" allowClear placeholder="Mọi cơ sở" options={CAMPUSES.map((c) => ({ value: c, label: c }))} />
              </Form.Item>
              <Form.Item label="Loại phòng" name="roomType">
                <Select size="large" allowClear placeholder="Mọi loại phòng" options={Object.entries(ROOM_TYPE).map(([value, label]) => ({ value, label }))} />
              </Form.Item>
            </div>
            <Form.Item
              label="Phòng đề xuất"
              name="roomId"
              rules={[{ required: true, message: 'Chọn phòng' }]}
              validateStatus={roomsError ? 'warning' : undefined}
              extra={roomsError || (roomsLoading ? 'Đang tìm phòng phù hợp...' : timed && freeRooms ? `${freeRooms.length} phòng còn trống trong khung giờ đã chọn` : 'Chọn thời gian sử dụng để chỉ hiện phòng còn trống')}
            >
              <Select size="large" showSearch={{ optionFilterProp: 'label' }} placeholder="Chọn phòng" loading={roomsLoading} options={roomsLoading ? roomOptions.filter((o) => o.value === roomId) : roomOptions} notFoundContent="Không có phòng phù hợp, thử đổi giờ hoặc bỏ bớt bộ lọc" />
            </Form.Item>
            {room && watchedCount > room.capacity ? <Alert type="warning" showIcon title={`Số người (${watchedCount}) vượt sức chứa của phòng ${room.code} (${room.capacity} chỗ).`} /> : null}
          </div>

          <div className="panel">
            <h2>3. Thiết bị đề xuất</h2>
            <Form.List name="equipment">
              {(fields, { add, remove }) => (
                <>
                  {fields.map(({ key, name }) => {
                    const itemType = equipmentValues[name]?.itemType;
                    const available = roomEquipment[itemType] || 0;
                    const usedTypes = new Set(equipmentValues.filter((_, index) => index !== name).map((item) => item?.itemType));
                    const equipmentOptions = [
                      ...Object.entries(roomEquipment).filter(([, quantity]) => quantity > 0).map(([value, quantity]) => ({ value, label: `${EQUIPMENT[value] || value} (có ${quantity})`, disabled: usedTypes.has(value) })),
                      { value: 'OTHER', label: EQUIPMENT.OTHER, disabled: usedTypes.has('OTHER') },
                    ];
                    const maxQuantity = itemType === 'OTHER' ? 50 : available || 1;
                    return (
                    <div className="form-row" key={key}>
                      <Form.Item name={[name, 'itemType']} rules={[{ required: true, message: 'Chọn thiết bị' }]} className="grow2">
                        <Select size="large" disabled={!room} placeholder="Loại thiết bị" options={equipmentOptions} />
                      </Form.Item>
                      <Form.Item name={[name, 'quantity']} initialValue={1} rules={[{ required: true, message: 'Nhập số lượng' }, { validator: (_, value) => !itemType || itemType === 'OTHER' || (value >= 1 && value <= available) ? Promise.resolve() : Promise.reject(new Error(`Tối đa ${available} thiết bị`)) }]}>
                        <InputNumber min={1} max={maxQuantity} disabled={!itemType} size="large" style={{ width: 100 }} aria-label="Số lượng" />
                      </Form.Item>
                      {itemType === 'OTHER' && <Form.Item name={[name, 'otherDescription']} rules={[{ required: true, message: 'Mô tả thiết bị' }]} className="grow2">
                        <Input size="large" placeholder="Mô tả thiết bị khác" />
                      </Form.Item>}
                      <Form.Item>
                        <Button size="large" onClick={() => remove(name)}>Xóa</Button>
                      </Form.Item>
                    </div>
                    );
                  })}
                  <Button disabled={!room || !remainingEquipmentTypes.length} onClick={() => add({ itemType: remainingEquipmentTypes[0], quantity: 1 })}>Thêm thiết bị</Button>
                </>
              )}
            </Form.List>
          </div>

          <div className="panel">
            <h2>4. Tài liệu đính kèm</h2>
            <Upload
              multiple
              fileList={files}
              beforeUpload={() => false}
              onChange={({ fileList }) => setFiles(fileList)}
              onRemove={(f) => !f.uploaded}
              accept=".pdf,.doc,.docx,.png,.jpg,.jpeg"
            >
              <Button>Chọn tệp</Button>
            </Upload>
            <p className="note">Hoạt động từ 200 người trở lên bắt buộc đính kèm văn bản phê duyệt của Ban Giám hiệu. Mỗi tệp tối đa 5 MB (PDF, Word hoặc ảnh).</p>
          </div>

          <div className="form-actions">
            <Button onClick={() => navigate(id ? `/requests/${id}` : '/')}>Hủy</Button>
            <Button onClick={() => run('draft')} loading={busy}>Lưu nháp</Button>
            <Button type="primary" onClick={() => run('submit')} loading={busy}>Gửi đề xuất</Button>
          </div>
        </Form>
      </div>
    </>
  );
}
