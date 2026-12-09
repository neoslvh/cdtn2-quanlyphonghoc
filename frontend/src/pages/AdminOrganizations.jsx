import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Form, Input, Modal, Popconfirm, Select, Space, Switch, Table, Tag, message } from 'antd';
import { api } from '../api';

export const ORG_TYPE = { REQUESTER_UNIT: 'Đơn vị đăng ký', APPROVAL_UNIT: 'Đơn vị duyệt', FACILITY_UNIT: 'Đơn vị cơ sở vật chất' };
const typeOptions = Object.entries(ORG_TYPE).map(([value, label]) => ({ value, label }));

// Danh mục đơn vị do quản trị viên quản lý. Đơn vị đã có người dùng hoặc phiếu chỉ ngừng hoạt động, không xóa.
export default function AdminOrganizations() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();

  const load = useCallback(() => {
    setLoading(true);
    api('/admin/organizations')
      .then((d) => { setItems(d.items); setError(null); })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);
  useEffect(load, [load]);

  const open = (org) => {
    form.resetFields();
    form.setFieldsValue(org.id ? org : { type: 'REQUESTER_UNIT', managesSchedule: false, active: true });
    setEditing(org);
  };
  const save = async (v) => {
    setSaving(true);
    try {
      if (editing.id) await api(`/organizations/${editing.id}`, { method: 'PATCH', body: v });
      else await api('/organizations', { method: 'POST', body: v });
      message.success(editing.id ? 'Đã cập nhật đơn vị' : 'Đã thêm đơn vị');
      setEditing(null);
      load();
    } catch (err) {
      const fields = (err.details || []).filter((d) => d.field).map((d) => ({ name: d.field, errors: [d.message] }));
      if (fields.length) form.setFields(fields);
      else message.error(err.message);
    } finally {
      setSaving(false);
    }
  };
  const run = async (fn, done) => {
    try {
      await fn();
      message.success(done);
      load();
    } catch (err) {
      message.error(err.message);
    }
  };

  return (
    <>
      <section className="app-band">
        <h1>Đơn vị</h1>
        <p>Đơn vị đăng ký dùng phòng, đơn vị duyệt và đơn vị cơ sở vật chất. Đơn vị ngừng hoạt động không còn hiện trong các biểu mẫu.</p>
      </section>
      <div className="app-content">
        {error && <Alert type="error" showIcon title={error} style={{ marginBottom: 16 }} />}
        <div className="panel">
          <div className="form-row" style={{ alignItems: 'center' }}>
            <h2 style={{ margin: 0 }}>Danh sách đơn vị</h2>
            <div style={{ flex: 1 }} />
            <Button type="primary" style={{ flex: '0 0 auto' }} onClick={() => open({})}>Thêm đơn vị</Button>
          </div>
          <Table
            rowKey="id"
            size="middle"
            loading={loading}
            dataSource={items}
            pagination={false}
            scroll={{ x: 760 }}
            style={{ marginTop: 12 }}
            columns={[
              { title: 'Tên đơn vị', dataIndex: 'name', render: (v, o) => <>{v}{o.managesSchedule && <Tag color="blue" style={{ marginLeft: 8 }}>Quản lý lịch học</Tag>}</> },
              { title: 'Loại', dataIndex: 'type', width: 190, render: (v) => ORG_TYPE[v] || v },
              { title: 'Trạng thái', dataIndex: 'active', width: 150, render: (v) => (v ? <Tag color="green">Hoạt động</Tag> : <Tag>Ngừng hoạt động</Tag>) },
              {
                title: 'Thao tác',
                width: 230,
                render: (_, o) => (
                  <Space size={0} wrap>
                    <Button type="link" size="small" onClick={() => open(o)}>Sửa</Button>
                    <Button type="link" size="small" onClick={() => run(() => api(`/organizations/${o.id}`, { method: 'PATCH', body: { active: !o.active } }), o.active ? 'Đã ngừng hoạt động' : 'Đã mở lại')}>
                      {o.active ? 'Ngừng hoạt động' : 'Mở lại'}
                    </Button>
                    {!o.inUse && (
                      <Popconfirm title={`Xóa ${o.name}?`} description="Đơn vị chưa có người dùng hay phiếu nào." okText="Xóa" cancelText="Hủy" onConfirm={() => run(() => api(`/organizations/${o.id}`, { method: 'DELETE' }), 'Đã xóa đơn vị')}>
                        <Button type="link" size="small" danger>Xóa</Button>
                      </Popconfirm>
                    )}
                  </Space>
                ),
              },
            ]}
          />
          <p className="note">Đơn vị đã có người dùng hoặc phiếu không xóa được và không đổi được loại, chỉ ngừng hoạt động. Người duyệt thuộc đơn vị bật "Quản lý lịch học" được nhập thời khóa biểu chính khóa.</p>
        </div>
      </div>

      <Modal title={editing?.id ? `Sửa ${editing.name}` : 'Thêm đơn vị'} open={Boolean(editing)} onCancel={() => setEditing(null)} onOk={() => form.submit()} okText="Lưu" cancelText="Hủy" confirmLoading={saving} destroyOnHidden>
        <Form form={form} layout="vertical" requiredMark={false} onFinish={save}>
          <Form.Item label="Tên đơn vị" name="name" rules={[{ required: true, whitespace: true, message: 'Nhập tên đơn vị' }, { max: 150, message: 'Tối đa 150 ký tự' }]}>
            <Input placeholder="Khoa Luật" />
          </Form.Item>
          <Form.Item label="Loại đơn vị" name="type" rules={[{ required: true, message: 'Chọn loại đơn vị' }]}>
            <Select options={typeOptions} disabled={Boolean(editing?.inUse)} />
          </Form.Item>
          <Form.Item label="Quản lý lịch học chính khóa" name="managesSchedule" valuePropName="checked">
            <Switch />
          </Form.Item>
          <Form.Item label="Đang hoạt động" name="active" valuePropName="checked">
            <Switch />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
