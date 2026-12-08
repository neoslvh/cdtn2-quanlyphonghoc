import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { Alert, Button, Descriptions, Input, Modal, Spin, Tag, message } from 'antd';
import { api, apiBlob } from '../api';
import { CompetingAlert, ConflictAlert, StepsView, fmtRange } from '../components';
import { EQUIPMENT, REQUEST_STATUS, canApprove } from '../constants';
import { useAuth } from '../auth';
import RequestUsage from './RequestUsage';

// Cuộn tới ô nhập mã QR trong khối Sử dụng phòng và đặt con trỏ vào đó. Chưa check-in được (chưa bàn giao, đã check-in)
// thì không có ô nhập: cuộn tới khối Sử dụng phòng để người dùng thấy lý do.
const focusCheckin = () => {
  const input = document.getElementById('checkin-qr');
  (input || document.getElementById('su-dung-phong'))?.scrollIntoView({ block: 'center' });
  input?.focus();
};

// Phiếu đã duyệt xong: nêu bước kế tiếp ở đầu trang cho người đăng ký, có nút check-in khi phòng đã bàn giao.
function ApprovedBanner({ r }) {
  const h = r.handover;
  const [text, action] = h?.returnedAt ? ['Đã trả phòng, phiếu đã hoàn tất.']
    : r.checkin ? ['Bạn đã check-in, đang sử dụng phòng. Thiết bị có sự cố thì báo hỏng ở khối Sử dụng phòng.']
    : h ? ['Phòng đã bàn giao. Check-in bằng mã QR dán tại phòng trong khung giờ đã duyệt.', <Button key="c" type="primary" onClick={focusCheckin}>Check-in</Button>]
    : ['Chờ nhân viên cơ sở vật chất bàn giao phòng, sau đó check-in bằng mã QR dán tại phòng.'];
  return <Alert type="success" showIcon style={{ marginBottom: 16 }} className="no-print" title="Phiếu đã được duyệt" description={text} action={action} />;
}

// Chi tiết một yêu cầu: thông tin, tiến độ duyệt và các thao tác còn được phép theo trạng thái (FR-09, SCRUM-14, SCRUM-15).
// Nháp được sửa, gửi, hủy. Đang duyệt chỉ hủy được. Đã duyệt xong, từ chối hoặc đã hủy chỉ xem (FR-09).
export default function RequestDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const { hash } = useLocation();
  // Người duyệt vào chi tiết từ trang duyệt yêu cầu nên quay về đó.
  const back = canApprove(user) ? '/approvals' : '/requests';
  const [r, setR] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');

  const load = useCallback(() => {
    api(`/requests/${id}`).then((d) => setR(d.request)).catch((e) => setError(e));
  }, [id]);
  useEffect(load, [load]);
  // Mở từ nút Check-in ở Trang chủ (#checkin): đưa thẳng tới ô nhập mã QR khi phiếu đã tải.
  const loaded = Boolean(r);
  useEffect(() => { if (loaded && hash === '#checkin') focusCheckin(); }, [loaded, hash]);

  if (!r) {
    return (
      <div className="app-content">
        {error ? <Alert type="error" showIcon title={error.status === 404 ? 'Không tìm thấy yêu cầu.' : error.message} action={<Link to={back}>Về danh sách</Link>} /> : <Spin />}
      </div>
    );
  }

  const owner = user.role === 'REQUESTER';
  const canCancel = owner && ['DRAFT', 'PENDING'].includes(r.status);
  const [color, label] = REQUEST_STATUS[r.status];

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      setR((await api(`/requests/${r.id}/submit`, { method: 'POST' })).request);
      message.success(`Đã gửi yêu cầu ${r.code}`);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  // FR-15: phiếu PDF do máy chủ dựng, có đủ thông tin và các cấp duyệt, tên tệp là mã phiếu.
  const downloadPdf = async () => {
    setBusy(true);
    setError(null);
    try {
      const url = URL.createObjectURL(await apiBlob(`/requests/${r.id}/pdf`));
      Object.assign(document.createElement('a'), { href: url, download: `${r.code}.pdf` }).click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  // Mở đúng PDF do máy chủ dựng để bản in có cùng mẫu với tệp tải về.
  // Mở tab trước khi await để không bị trình duyệt chặn popup sau thao tác bất đồng bộ.
  const openPdfForPrint = async () => {
    const pdfWindow = window.open('', '_blank');
    setBusy(true);
    setError(null);
    try {
      const url = URL.createObjectURL(await apiBlob(`/requests/${r.id}/pdf`));
      if (!pdfWindow) {
        Object.assign(document.createElement('a'), { href: url, download: `${r.code}.pdf` }).click();
        message.warning('Trình duyệt đã chặn tab PDF. Phiếu đã được tải xuống để bạn mở và in.');
      } else {
        pdfWindow.location.replace(url);
      }
      // Giữ URL đủ lâu để trình xem PDF của trình duyệt tải xong trước khi giải phóng bộ nhớ.
      setTimeout(() => URL.revokeObjectURL(url), 5 * 60 * 1000);
    } catch (err) {
      pdfWindow?.close();
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  const cancel = async () => {
    setBusy(true);
    try {
      setR((await api(`/requests/${r.id}/cancel`, { method: 'POST', body: { reason: reason.trim() || undefined } })).request);
      setCancelling(false);
      setReason('');
      message.success(`Đã hủy yêu cầu ${r.code}`);
    } catch (err) {
      setCancelling(false);
      setError(err);
      load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <section className="app-band">
        <p className="print-only">TRƯỜNG ĐẠI HỌC VĂN LANG</p>
        <h1><span className="print-only">PHIẾU ĐỀ XUẤT SỬ DỤNG PHÒNG </span>Yêu cầu {r.code}</h1>
        <p><Tag color={color}>{label}</Tag> Phòng {r.room.code}, {fmtRange(r.startAt, r.endAt)}</p>
      </section>
      <div className="app-content">
        {error && (error.code === 'ROOM_CONFLICT' ? <ConflictAlert error={error} /> : <Alert type="error" showIcon title={error.message} style={{ marginBottom: 16 }} />)}
        {r.cancelReason && <Alert type="warning" showIcon title={`Lý do hủy: ${r.cancelReason}`} style={{ marginBottom: 16 }} />}
        {owner && r.status === 'APPROVED' && <ApprovedBanner r={r} />}
        <CompetingAlert items={r.competing} forApprover={canApprove(user)} />
        <div className="panel">
          <h2>Thông tin yêu cầu</h2>
          <Descriptions column={{ xs: 1, md: 2 }} size="small" bordered>
            <Descriptions.Item label="Đơn vị đăng ký">{r.organizationName || '-'}</Descriptions.Item>
            <Descriptions.Item label="Người đề xuất">{r.requesterName}</Descriptions.Item>
            <Descriptions.Item label="Phòng">{r.room.code} · {r.room.name} · {r.room.capacity} chỗ</Descriptions.Item>
            <Descriptions.Item label="Số người tham dự">{r.participantCount}</Descriptions.Item>
            <Descriptions.Item label="Mục đích" span={2}>{r.purpose}</Descriptions.Item>
            <Descriptions.Item label="Thiết bị" span={2}>
              {r.equipment.length ? r.equipment.map((e) => <Tag key={e.itemType}>{EQUIPMENT[e.itemType]}{e.itemType === 'OTHER' ? `: ${e.otherDescription}` : ''} x{e.quantity}</Tag>) : 'Không đề xuất thiết bị'}
            </Descriptions.Item>
            <Descriptions.Item label="Tài liệu đính kèm" span={2}>{r.attachments.length ? r.attachments.map((a) => a.fileName).join(', ') : 'Không có'}</Descriptions.Item>
          </Descriptions>
        </div>
        <div className="panel">
          <h2>Tiến độ duyệt</h2>
          <StepsView steps={r.steps} />
        </div>
        <RequestUsage r={r} owner={owner} onChange={setR} />
        <p className="print-only">In lúc {new Date().toLocaleString('vi-VN')} từ Hệ thống quản lý phòng học và thiết bị.</p>
        <div className="form-actions">
          <Button onClick={() => navigate(back)}>Về danh sách</Button>
          {/* FR-15: mở đúng PDF do backend dựng, không in bố cục HTML của trang chi tiết. */}
          {r.status === 'APPROVED' && <Button loading={busy} onClick={openPdfForPrint}>Mở / In phiếu PDF</Button>}
          {r.status === 'APPROVED' && <Button type="primary" loading={busy} onClick={downloadPdf}>Tải phiếu PDF</Button>}
          {owner && r.status === 'DRAFT' && <Button onClick={() => navigate(`/requests/${r.id}/edit`)}>Sửa</Button>}
          {canCancel && <Button danger onClick={() => setCancelling(true)}>Hủy yêu cầu</Button>}
          {owner && r.status === 'DRAFT' && <Button type="primary" loading={busy} onClick={submit}>Gửi đề xuất</Button>}
        </div>
      </div>
      <Modal title={`Hủy yêu cầu ${r.code}`} open={cancelling} onCancel={() => setCancelling(false)} onOk={cancel} okText="Hủy yêu cầu" okButtonProps={{ danger: true }} cancelText="Quay lại" confirmLoading={busy} destroyOnHidden>
        <p>Yêu cầu sẽ chuyển sang Đã hủy và không khôi phục được.</p>
        <Input.TextArea rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Lý do hủy (không bắt buộc)" aria-label="Lý do hủy" />
      </Modal>
    </>
  );
}
