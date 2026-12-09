import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, Button, Checkbox, Empty, Form, Input, InputNumber, Select, Table, Tag } from 'antd';
import dayjs from 'dayjs';
import { api } from '../api';
import { useAuth } from '../auth';
import { CAMPUSES, EQUIPMENT, ROOM_TYPE } from '../constants';
import { nearestSlot } from '../slots';
import { SlotPicker } from '../components';
import RoomBookings from './RoomBookings';

const PICKABLE = ['MICROPHONE', 'PROJECTOR', 'AUDIO', 'AIR_CONDITIONER'];

// Mỗi loại thiết bị là một ô chọn kèm số lượng, kết quả gửi lên dạng MICROPHONE:2,PROJECTOR:1 theo API Contract.
function EquipmentPicker({ value = {}, onChange }) {
  const set = (type, qty) => {
    const next = { ...value };
    if (qty) next[type] = qty;
    else delete next[type];
    onChange(next);
  };
  return (
    <div className="equip-grid">
      {PICKABLE.map((type) => (
        <div key={type} className="equip-item">
          <Checkbox checked={Boolean(value[type])} onChange={(e) => set(type, e.target.checked ? 1 : 0)}>
            {EQUIPMENT[type]}
          </Checkbox>
          {value[type] ? <InputNumber size="small" min={1} max={20} value={value[type]} onChange={(n) => set(type, n || 1)} aria-label={`Số lượng ${EQUIPMENT[type]}`} /> : null}
        </div>
      ))}
    </div>
  );
}

const columns = (onPick, onSchedule, timed) => [

  { title: 'Mã phòng', dataIndex: 'code', width: 110, render: (v) => <b>{v}</b> },
  { title: 'Cơ sở', dataIndex: 'campus', width: 100 },
  { title: 'Loại', dataIndex: 'roomType', width: 110, render: (v) => ROOM_TYPE[v] },
  { title: 'Sức chứa', dataIndex: 'capacity', width: 90, align: 'right' },
  {
    title: 'Thiết bị sẵn có',
    dataIndex: 'equipment',
    render: (eq) => Object.entries(eq).map(([t, n]) => <Tag key={t}>{EQUIPMENT[t] || t} x{n}</Tag>),
  },
  ...(timed ? [{ title: 'Trạng thái', width: 110, render: () => <Tag color="green">Còn trống</Tag> }] : []),
  { title: 'Thao tác', width: 70, render: (_, room) => <Button type="link" size="small" onClick={() => onSchedule(room)}>Lịch</Button> },
  ...(onPick ? [{ title: 'Thao tác', width: 90, render: (_, room) => <Button type="primary" size="small" onClick={() => onPick(room)}>Chọn</Button> }] : []),
];

// WF-02: tra cứu phòng (FR-06). Mở trang là thấy mọi phòng đang dùng được; khung giờ, số người, cơ sở, loại phòng, thiết bị và
// từ khóa là bộ lọc, tự áp dụng sau 300ms kể từ lần nhập cuối. Có khung giờ thì chỉ còn phòng trống trong khung giờ đó.
export default function RoomSearch() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [form] = Form.useForm();
  const [state, setState] = useState({ loading: true, error: null, data: null, query: null });
  const [schedule, setSchedule] = useState(null);
  const timer = useRef(null);
  const seq = useRef(0);

  const search = useCallback(async (values, page = 1) => {
    const params = new URLSearchParams({ page, pageSize: 10 });
    const [from, to] = values.range || [];
    if (from && to) {
      params.set('from', from.format());
      params.set('to', to.format());
    }
    if (values.capacity) params.set('capacity', values.capacity);
    if (values.q?.trim()) params.set('q', values.q.trim());
    if (values.campus) params.set('campus', values.campus);
    if (values.roomType) params.set('roomType', values.roomType);
    const eq = Object.entries(values.equipment || {}).map(([t, n]) => `${t}:${n}`).join(',');
    if (eq) params.set('equipment', eq);
    const mine = ++seq.current;
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const data = await api(`/rooms/available?${params}`);
      if (mine === seq.current) setState({ loading: false, error: null, data, query: { values, page } });
    } catch (err) {
      if (mine !== seq.current) return;
      const fields = (err.details || []).filter((d) => d.field).map((d) => ({ name: d.field === 'from' || d.field === 'to' ? 'range' : d.field, errors: [d.message] }));
      if (fields.length) form.setFields(fields);
      setState({ loading: false, error: fields.length ? null : err.message, data: null, query: null });
    }
  }, [form]);
  const later = (values) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => search(values), 300);
  };
  useEffect(() => {
    search({});
    return () => clearTimeout(timer.current);
  }, [search]);

  const onValuesChange = (_, all) => {
    // Kiểm tra khung giờ ở giao diện trước, sai thì báo dưới ô, chưa gọi máy chủ và bỏ kết quả cũ (cả lượt đang chờ)
    // để bảng không hiện phòng của bộ lọc trước.
    // Kiểm tra trùng lúc với kiểm tra tự động của Form.Item thì antd từ chối kèm outOfDate mà không có lỗi trường nào:
    // khi đó vẫn tìm như bình thường.
    form.validateFields(['range']).then(() => later(all), (e) => {
      if (!e?.errorFields?.length) return later(all);
      clearTimeout(timer.current);
      seq.current += 1;
      setState({ loading: false, error: null, data: null, query: null });
    });
  };
  const pickNearest = () => {
    form.setFieldValue('range', nearestSlot());
    onValuesChange(null, form.getFieldsValue());
  };

  const pick = (room) => {
    const { range, capacity } = state.query.values;
    navigate('/requests/new', { state: { roomId: room.id, ...(range ? { startAt: range[0].format(), endAt: range[1].format() } : {}), participantCount: capacity } });
  };

  const rangeRule = {
    validator: (_, v) => {
      if (!v || !v[0] || !v[1]) return Promise.resolve();
      const [a, b] = v;
      if (!b.isAfter(a) || !b.isSame(a, 'day')) return Promise.reject(new Error('Giờ kết thúc phải sau giờ bắt đầu và trong cùng ngày'));
      if (b.hour() * 60 + b.minute() > 21 * 60 + 30) return Promise.reject(new Error('Giờ kết thúc không muộn hơn 21:30'));
      return Promise.resolve();
    },
  };
  const timed = Boolean(state.query?.values.range?.[0]);

  return (
    <>
      <section className="app-band">
        <h1>Tra cứu phòng</h1>
        <p>Danh sách hiện mọi phòng đang dùng được. Chọn khung giờ để chỉ còn phòng trống, không trùng lịch học chính khóa hay lượt đặt đã duyệt.</p>
      </section>
      <div className="app-content">
        <div className="panel">
          <h2>Bộ lọc</h2>
          <Form form={form} layout="vertical" requiredMark={false} onFinish={(v) => search(v)} onValuesChange={onValuesChange} initialValues={{ equipment: {} }}>
            <div className="form-row">
              <Form.Item label="Khung giờ sử dụng" name="range" rules={[rangeRule]} className="grow2" extra={<Button type="link" size="small" style={{ padding: 0 }} onClick={pickNearest}>Khung giờ gần nhất</Button>}>
                <SlotPicker disabledDate={(d) => d.isBefore(dayjs(), 'day')} />
              </Form.Item>
              <Form.Item label="Số người tham dự" name="capacity">
                <InputNumber min={1} max={1000} size="large" style={{ width: '100%' }} placeholder="80" />
              </Form.Item>
              <Form.Item label="Cơ sở" name="campus">
                <Select size="large" allowClear placeholder="Tất cả" options={CAMPUSES.map((c) => ({ value: c, label: c }))} />
              </Form.Item>
              <Form.Item label="Loại phòng" name="roomType">
                <Select size="large" allowClear placeholder="Tất cả" options={Object.entries(ROOM_TYPE).map(([value, label]) => ({ value, label }))} />
              </Form.Item>
            </div>
            <Form.Item label="Mã hoặc tên phòng" name="q">
              <Input size="large" allowClear placeholder="Ví dụ G.03 hoặc Trịnh Công Sơn" maxLength={50} />
            </Form.Item>
            <Form.Item label="Thiết bị cần có" name="equipment">
              <EquipmentPicker />
            </Form.Item>
            <div className="form-actions">
              <Button onClick={() => { form.resetFields(); clearTimeout(timer.current); search({}); }}>Xóa lọc</Button>
              <Button type="primary" htmlType="submit" loading={state.loading}>Tìm phòng</Button>
            </div>
          </Form>
        </div>

        {state.error && <Alert type="error" showIcon title={state.error} style={{ marginTop: 16 }} />}
        {state.data && (
          <div className="panel" style={{ marginTop: 16 }}>
            <h2>{timed ? `Phòng còn trống (${state.data.total})` : `Phòng đang dùng được (${state.data.total})`}</h2>
            <Table
              rowKey="id"
              size="middle"
              loading={state.loading}
              columns={columns(user.role === 'REQUESTER' ? pick : null, setSchedule, timed)}
              dataSource={state.data.items}
              scroll={{ x: 760 }}
              locale={{ emptyText: <Empty description="Không có phòng nào thỏa bộ lọc. Thử đổi khung giờ hoặc bỏ bớt điều kiện." /> }}
              pagination={{ current: state.data.page, pageSize: state.data.pageSize, total: state.data.total, showSizeChanger: false, onChange: (p) => search(state.query.values, p) }}
            />
            {user.role === 'REQUESTER' ? <p className="note">Bấm Chọn để lập phiếu đề xuất với phòng và khung giờ này.</p> : <p className="note">Chỉ tài khoản Người đăng ký mới lập được phiếu đề xuất.</p>}
          </div>
        )}
      </div>
      <RoomBookings room={schedule} onClose={() => setSchedule(null)} />
    </>
  );
}
