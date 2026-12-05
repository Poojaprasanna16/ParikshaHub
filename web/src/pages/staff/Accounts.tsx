import { UserAddOutlined } from '@ant-design/icons';
import { useState } from 'react';
import { Alert, Button, DataTable, Form, Input, Modal, PageHeader, SectionCard, Select, Switch, Tag } from '../../components/ui';
import { useAction, useLoad } from '../../lib/hooks';
import { DEPARTMENT_NAMES } from '../../lib/session';
import { staff } from './data';

const ACCESS: Record<string, string> = {
  applications: 'See applications and fee payments',
  allocation: 'Allot seats and release admit cards',
  evaluation: 'Scan sheets, publish answer keys, review',
  publication: 'Check marks and publish results',
};

export function Accounts() {
  const { data, error, loading, reload } = useLoad(() => staff<any[]>('/application/admin/staff'));
  const { busy, act } = useAction();
  const [adding, setAdding] = useState(false);
  const [form] = Form.useForm();

  const create = (values: object) =>
    act(async () => {
      await staff('/application/admin/staff', values);
      setAdding(false);
      form.resetFields();
      await reload();
    }, 'Account created');

  return (
    <div className="stack">
      <PageHeader
        title="Staff accounts"
        subtitle="Only the administrator can create accounts. A disabled person loses access within an hour."
        extra={
          <Button type="primary" icon={<UserAddOutlined />} onClick={() => setAdding(true)}>
            Add staff
          </Button>
        }
      />
      {error && <Alert type="error" title={error} />}
      <SectionCard>
        <DataTable
          rowKey="username"
          loading={loading}
          dataSource={data ?? []}
          columns={[
            { title: 'Username', dataIndex: 'username' },
            { title: 'Name', dataIndex: 'name' },
            { title: 'Department', dataIndex: 'department', render: (d: string) => <Tag color="blue">{DEPARTMENT_NAMES[d]}</Tag> },
            { title: 'Can', dataIndex: 'department', key: 'can', render: (d: string) => ACCESS[d] },
            {
              title: 'Active',
              dataIndex: 'active',
              render: (active: boolean, row: any) => (
                <Switch
                  checked={active}
                  loading={busy}
                  onChange={(value) =>
                    act(async () => {
                      await staff(`/application/admin/staff/${row.username}/active`, { active: value });
                      await reload();
                    }, value ? 'Account enabled' : 'Account disabled')
                  }
                />
              ),
            },
          ]}
        />
      </SectionCard>
      <Modal title="New staff account" open={adding} onCancel={() => setAdding(false)} onOk={() => form.submit()} okText="Create" confirmLoading={busy}>
        <Form form={form} name="staff" layout="vertical" onFinish={create}>
          <Form.Item name="name" label="Full name" rules={[{ required: true, min: 2, message: 'Enter the name' }]}>
            <Input />
          </Form.Item>
          <Form.Item
            name="username"
            label="Username"
            rules={[{ required: true, pattern: /^[a-z][a-z0-9._-]{2,30}$/, message: '3 or more small letters, digits, dots or hyphens' }]}
          >
            <Input autoComplete="off" />
          </Form.Item>
          <Form.Item name="department" label="Department" rules={[{ required: true, message: 'Choose a department' }]}>
            <Select options={Object.keys(ACCESS).map((value) => ({ value, label: DEPARTMENT_NAMES[value] }))} />
          </Form.Item>
          <Form.Item name="password" label="Temporary password" rules={[{ required: true, min: 8, message: 'At least 8 characters' }]}>
            <Input.Password autoComplete="new-password" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
