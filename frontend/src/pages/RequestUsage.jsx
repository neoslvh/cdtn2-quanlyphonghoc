import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Descriptions, Form, Input, Modal, Select, Tag, Upload, message } from 'antd';
import { BrowserQRCodeReader } from '@zxing/browser';
import dayjs from 'dayjs';
import { api, isApiPending } from '../api';
import { PendingApi } from '../components';
import { EQUIPMENT_STATUS, EQUIPMENT_TYPE } from '../constants';

const at = (v) => (v ? dayjs(v).format('HH:mm DD/MM/YYYY') : null);
// Danh sách thiết bị trong biên bản bàn giao, nhận trả (FR-17): mã tài sản kèm tình trạng lúc đó.
const items = (list) => list.map((e) => <Tag key={e.assetCode} color={EQUIPMENT_STATUS[e.status]?.[0]}>{e.assetCode} · {EQUIPMENT_STATUS[e.status]?.[1] || e.status}</Tag>);

// Quét QR qua ZXing để hỗ trợ cả Safari iPhone, Chrome Android và máy tính.
// BarcodeDetector chỉ có trên một số trình duyệt nên không dùng làm cách quét duy nhất.
// Luôn ưu tiên camera sau, không cho chọn camera: người dùng chỉ cần hướng vào mã. Không quét được thì bấm Nhập mã.
function QrScanner({ open, onResult, onClose, onManual, afterClose }) {
  // Hộp thoại gắn thẻ video sau khi effect mở chạy; giữ thẻ trong state để chỉ mở camera khi thẻ đã có.
  // Không có thẻ thì ZXing tự tạo thẻ video ẩn, camera vẫn bật nhưng khung xem trước đen.
  const [video, setVideo] = useState(null);
  const [error, setError] = useState(null);
  // Giữ hàm nhận kết quả trong ref để camera không bị mở lại mỗi lần trang cha vẽ lại.
  const done = useRef(onResult);
  done.current = onResult;
  useEffect(() => {
    if (!open) {
      setError(null);
      return undefined;
    }
    if (!video) return undefined;
    let controls;
    let stopped = false;
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('Trình duyệt này không cho phép mở camera. Bấm Nhập mã để nhập mã in dưới hình QR.');
        }
        const reader = new BrowserQRCodeReader();
        controls = await reader.decodeFromConstraints(
          { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } },
          video,
          (result) => {
            if (result && !stopped) {
              stopped = true;
              controls?.stop();
              done.current(result.getText());
            }
          },
        );
      } catch (e) {
        if (!stopped) {
          setError(e.name === 'NotAllowedError'
            ? 'Chưa được cấp quyền dùng camera. Cho phép Camera trong cài đặt trình duyệt rồi thử lại, hoặc bấm Nhập mã.'
            : `Không mở được camera${e.message ? ` (${e.message})` : ''}. Bấm Nhập mã để nhập mã in dưới hình QR.`);
        }
      }
    })();
    return () => {
      stopped = true;
      controls?.stop();
    };
  }, [open, video]);
  return (
    <Modal title="Quét mã QR của phòng" open={open} onCancel={onClose} focusTriggerAfterClose={false} afterClose={afterClose} destroyOnHidden
      footer={<Button onClick={onManual}>Nhập mã</Button>}>
      {error ? <Alert type="warning" showIcon title={error} /> : (
        <>
          <video ref={setVideo} className="qr-video" autoPlay muted playsInline />
          <p className="note">Hướng camera vào mã QR dán tại cửa phòng.</p>
        </>
      )}
    </Modal>
  );
}

// Báo hỏng thiết bị trong phòng đang sử dụng (FR-19): chọn thiết bị, mô tả, ảnh minh chứng tùy chọn.
// equipmentId chọn sẵn thiết bị khi mở từ trang mã QR của thiết bị (SRS mục 3.3).
export function IncidentModal({ r, open, onClose, equipmentId }) {
  const [form] = Form.useForm();
  const [items, setItems] = useState(null);
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => {
    if (!open) return;
    setError(null);
    setFiles([]);
    form.resetFields();
    if (equipmentId) form.setFieldsValue({ equipmentId });
    api(`/rooms/${r.room.id}`)
      .then((d) => setItems(d.room.equipmentItems || []))
      .catch(() => setItems([]));
  }, [open, r, form, equipmentId]);

  const send = async (v) => {
    setBusy(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append('requestId', r.id);
      fd.append('equipmentId', v.equipmentId);
      fd.append('description', v.description);
      if (files[0]) fd.append('image', files[0].originFileObj);
      await api('/incidents', { method: 'POST', body: fd });
      message.success('Đã gửi báo hỏng, nhân viên cơ sở vật chất sẽ xử lý');
      onClose();
    } catch (err) {
      const fields = (err.details || []).filter((d) => d.field && d.field !== 'requestId').map((d) => ({ name: d.field, errors: [d.message] }));
      if (fields.length) form.setFields(fields);
      else setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={`Báo hỏng thiết bị phòng ${r.room.code}`} open={open} onCancel={onClose} onOk={() => form.submit()} okText="Gửi báo hỏng" cancelText="Hủy" confirmLoading={busy} destroyOnHidden>
      {error && (isApiPending(error) ? <PendingApi what="báo hỏng thiết bị" jira="SCRUM-24" /> : <Alert type="error" showIcon title={error.message} style={{ marginBottom: 12 }} />)}
      <Form form={form} layout="vertical" requiredMark={false} onFinish={send}>
        <Form.Item label="Thiết bị" name="equipmentId" rules={[{ required: true, message: 'Chọn thiết bị bị hỏng' }]} extra={items && !items.length ? 'Chưa tải được danh sách thiết bị của phòng.' : null}>
          <Select
            loading={items === null}
            placeholder="Chọn thiết bị"
            options={(items || []).map((e) => ({ value: e.id, label: `${e.assetCode} · ${e.name} (${EQUIPMENT_TYPE[e.equipmentType] || e.equipmentType}, ${EQUIPMENT_STATUS[e.status]?.[1] || e.status})` }))}
          />
        </Form.Item>
        <Form.Item label="Mô tả sự cố" name="description" rules={[{ required: true, message: 'Mô tả tình trạng hỏng' }, { max: 1000, message: 'Tối đa 1000 ký tự' }]}>
          <Input.TextArea rows={3} placeholder="Máy chiếu không lên hình, micro bị rè..." />
        </Form.Item>
        <Form.Item label="Ảnh minh chứng (không bắt buộc)">
          <Upload maxCount={1} accept=".png,.jpg,.jpeg" fileList={files} beforeUpload={() => false} onChange={({ fileList }) => setFiles(fileList)}>
            <Button>Chọn ảnh</Button>
          </Upload>
        </Form.Item>
      </Form>
    </Modal>
  );
}

// Khối Sử dụng phòng trên trang chi tiết yêu cầu đã duyệt (WF-11): trạng thái bàn giao, check-in và báo hỏng.
// Thứ tự: nhân viên bàn giao, người đăng ký check-in bằng QR, báo hỏng nếu có sự cố, nhân viên nhận trả.
export default function RequestUsage({ r, owner, onChange }) {
  const [token, setToken] = useState('');
  const [scanning, setScanning] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  // Máy có camera thì mời quét trước; không có (máy tính bàn, trình duyệt chặn) thì chỉ để ô nhập mã.
  const [hasCamera, setHasCamera] = useState(false);
  // Bấm Nhập mã trong khung quét: đóng khung xong (hết hiệu ứng) mới đặt con trỏ vào ô nhập mã.
  const toInput = useRef(false);
  useEffect(() => {
    const media = navigator.mediaDevices;
    if (!media?.getUserMedia || !media.enumerateDevices) return;
    media.enumerateDevices().then((list) => setHasCamera(list.some((d) => d.kind === 'videoinput'))).catch(() => {});
  }, []);
  if (r.status !== 'APPROVED') return null;

  const checkin = async (qrToken) => {
    if (!qrToken.trim()) return setError({ message: 'Quét hoặc nhập mã QR dán tại phòng.' });
    setBusy(true);
    setError(null);
    try {
      onChange((await api(`/requests/${r.id}/checkin`, { method: 'POST', body: { qrToken: qrToken.trim() } })).request);
      message.success('Check-in thành công');
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const h = r.handover;
  const returned = Boolean(h?.returnedAt);
  const canCheckin = Boolean(h) && !returned && !r.checkin;
  const canReport = Boolean(r.checkin) && !returned;
  return (
    <div className="panel no-print" id="su-dung-phong">
      <h2>Sử dụng phòng</h2>
      <Descriptions column={1} size="small" bordered>
        <Descriptions.Item label="Bàn giao">{h ? `${at(h.handedOverAt)}${h.handedOverBy ? `, ${h.handedOverBy}` : ''}${h.conditionNote ? `. ${h.conditionNote}` : ''}` : 'Chưa bàn giao'}</Descriptions.Item>
        {h?.items?.length > 0 && <Descriptions.Item label="Thiết bị lúc bàn giao">{items(h.items)}</Descriptions.Item>}
        <Descriptions.Item label="Nhận trả">{h?.returnedAt ? `${at(h.returnedAt)}${h.returnedBy ? `, ${h.returnedBy}` : ''}${h.returnNote ? `. ${h.returnNote}` : ''}` : 'Chưa nhận trả'}</Descriptions.Item>
        {h?.returnItems?.length > 0 && <Descriptions.Item label="Thiết bị lúc nhận trả">{items(h.returnItems)}</Descriptions.Item>}
        <Descriptions.Item label="Check-in">{r.checkin ? `Đã check-in lúc ${at(r.checkin.checkedInAt)}` : 'Chưa check-in'}</Descriptions.Item>
      </Descriptions>
      {owner && (
        <>
          {error && (isApiPending(error) ? <PendingApi what="check-in bằng QR" jira="SCRUM-23" /> : <Alert type="error" showIcon title={error.message} style={{ margin: '12px 0' }} />)}
          {!h && <Alert type="info" showIcon style={{ margin: '12px 0' }} title="Phòng chưa được bàn giao" description="Nhân viên cơ sở vật chất bàn giao phòng xong thì mới check-in được bằng mã QR dán tại phòng." />}
          {canCheckin && (
            <div style={{ marginTop: 12 }}>
              {hasCamera && <Button size="large" type="primary" block onClick={() => setScanning(true)}>Quét QR</Button>}
              <p className="note">{hasCamera ? 'Hoặc nhập mã in dưới hình QR:' : 'Máy này không có camera. Nhập mã in dưới hình QR dán tại cửa phòng:'}</p>
              <div className="form-row">
                <Input id="checkin-qr" size="large" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Mã QR dán tại phòng" aria-label="Mã QR phòng" onPressEnter={() => checkin(token)} />
                <Button size="large" type={hasCamera ? 'default' : 'primary'} style={{ flex: '0 0 auto' }} loading={busy} onClick={() => checkin(token)}>Xác nhận check-in</Button>
              </div>
            </div>
          )}
          <p className="note">Thứ tự sử dụng phòng: nhận bàn giao, check-in đúng phòng trong khung giờ đã duyệt, báo hỏng nếu thiết bị có sự cố, cuối cùng trả phòng cho nhân viên cơ sở vật chất. Báo hỏng được sau khi đã check-in và trước khi trả phòng.</p>
          {canReport && <Button onClick={() => setReporting(true)}>Báo hỏng thiết bị</Button>}
          <QrScanner open={scanning} onClose={() => setScanning(false)} onResult={(v) => { setScanning(false); setToken(v); checkin(v); }}
            onManual={() => { toInput.current = true; setScanning(false); }}
            afterClose={() => { if (toInput.current) document.getElementById('checkin-qr')?.focus(); toInput.current = false; }} />
          <IncidentModal r={r} open={reporting} onClose={() => setReporting(false)} />
        </>
      )}
    </div>
  );
}
