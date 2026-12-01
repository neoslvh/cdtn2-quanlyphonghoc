import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert, Button, Drawer, Empty, Segmented, Spin, Tag } from 'antd';
import dayjs from 'dayjs';
import { api, isApiPending } from '../api';
import { useAuth } from '../auth';
import { PendingApi, fmtRange } from '../components';

// Tình trạng sử dụng của lượt đặt đã duyệt: chờ dùng, đã check-in, đã bàn giao, đã nhận trả.
const USAGE = { APPROVED: ['blue', 'Đã duyệt'], CHECKED_IN: ['cyan', 'Đã check-in'], HANDED_OVER: ['gold', 'Đang sử dụng'], RETURNED: ['green', 'Đã nhận trả'] };
// Thứ hai của tuần chứa ngày d (tuần tính từ thứ hai đến chủ nhật).
const mondayOf = (d) => d.startOf('day').subtract((d.day() + 6) % 7, 'day');

// Lịch của một phòng theo ngày hoặc tuần (FR-11, SCRUM-16): lượt đặt đã duyệt kèm tình trạng sử dụng và buổi học chính khóa,
// để biết phòng bận lúc nào trước khi lập phiếu hoặc bàn giao.
export default function RoomBookings({ room, onClose }) {
  const { user } = useAuth();
  const [mode, setMode] = useState('week');
  const [day, setDay] = useState(() => dayjs().startOf('day'));
  const [state, setState] = useState({ items: null, error: null });
  const from = mode === 'week' ? mondayOf(day) : day;
  const to = from.add(mode === 'week' ? 7 : 1, 'day');
  const step = mode === 'week' ? 7 : 1;
  // Người đăng ký chỉ mở được phiếu của mình nên chỉ nhân viên và quản trị viên có liên kết sang phiếu.
  const canOpen = ['ADMIN', 'FACILITY_STAFF'].includes(user.role);

  useEffect(() => {
    if (!room) return undefined;
    let ignore = false;
    setState({ items: null, error: null });
    const p = new URLSearchParams({ from: from.format(), to: to.format() });
    api(`/rooms/${room.id}/bookings?${p}`)
      .then((d) => { if (!ignore) setState({ items: d.items, error: null }); })
      .catch((error) => { if (!ignore) setState({ items: null, error }); });
    return () => { ignore = true; };
    // from, to suy ra từ mode và day.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room, mode, day]);

  const label = mode === 'week' ? `${from.format('DD/MM')} đến ${to.subtract(1, 'day').format('DD/MM/YYYY')}` : day.format('DD/MM/YYYY');
  return (
    <Drawer title={room ? `Lịch phòng ${room.code}` : ''} open={Boolean(room)} onClose={onClose} size={480} destroyOnHidden>
      <Segmented block value={mode} onChange={setMode} options={[{ value: 'day', label: 'Theo ngày' }, { value: 'week', label: 'Theo tuần' }]} style={{ marginBottom: 12 }} />
      <div className="week-nav">
        <Button onClick={() => setDay((d) => d.subtract(step, 'day'))} aria-label={mode === 'week' ? 'Tuần trước' : 'Ngày trước'}>{mode === 'week' ? 'Tuần trước' : 'Ngày trước'}</Button>
        <b>{label}</b>
        <Button onClick={() => setDay((d) => d.add(step, 'day'))} aria-label={mode === 'week' ? 'Tuần sau' : 'Ngày sau'}>{mode === 'week' ? 'Tuần sau' : 'Ngày sau'}</Button>
      </div>
      <Button type="link" size="small" onClick={() => setDay(dayjs().startOf('day'))} style={{ padding: 0, marginBottom: 8 }}>Về hôm nay</Button>
      {state.error && (isApiPending(state.error) ? <PendingApi what="lịch phòng" jira="SCRUM-16" /> : <Alert type="error" showIcon title={state.error.message} />)}
      {!state.error && !state.items && <Spin />}
      {state.items && !state.items.length && <Empty description={mode === 'week' ? 'Tuần này phòng trống, chưa có lượt đặt hay buổi học' : 'Ngày này phòng trống, chưa có lượt đặt hay buổi học'} />}
      {state.items && state.items.length > 0 && (
        <ul className="booking-list">
          {state.items.map((b) =>
            b.type === 'CLASS' ? (
              <li key={`c-${b.sessionId}`}>
                <b>{fmtRange(b.startAt, b.endAt)} <Tag color="purple">Lịch học</Tag></b>
                <span>{b.courseCode} {b.courseName} · Lớp {b.classCode}</span>
              </li>
            ) : (
              <li key={`b-${b.requestId}`}>
                <b>{fmtRange(b.startAt, b.endAt)} <Tag color={USAGE[b.usage]?.[0]}>{USAGE[b.usage]?.[1] || b.usage}</Tag></b>
                <span>{canOpen ? <Link to={`/requests/${b.requestId}`}>{b.requestCode}</Link> : b.requestCode} · {b.organizationName}{b.requesterName ? ` · ${b.requesterName}` : ''}</span>
                {b.purpose && <small>{b.purpose}</small>}
              </li>
            ),
          )}
        </ul>
      )}
      <p className="note">Gồm lượt đặt đã duyệt và buổi học chính khóa đang hiệu lực. Phiếu đang chờ duyệt chưa giữ phòng nên không hiện.</p>
    </Drawer>
  );
}
