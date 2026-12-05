import { Link, useNavigate } from 'react-router-dom';
import { Brand } from '../components/layout/Brand';
import { Button, Form, Input, SectionCard } from '../components/ui';
import { request } from '../lib/api';
import { useAction } from '../lib/hooks';
import { signIn } from '../lib/session';

export function StaffLogin() {
  const navigate = useNavigate();
  const { busy, act } = useAction();
  return (
    <div className="center-page">
      <SectionCard title={<Brand />}>
        <h3>Exam staff sign in</h3>
        <Form
          layout="vertical"
          initialValues={{ username: 'admin' }}
          onFinish={(body) =>
            act(async () => {
              signIn('staff', (await request('/application/admin/sessions', { body })).token);
              navigate('/staff');
            })
          }
        >
          <Form.Item name="username" label="Username" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="password" label="Password" rules={[{ required: true }]}>
            <Input.Password />
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={busy} block>
            Sign in
          </Button>
        </Form>
        <p>
          <Link to="/">Back to applicant page</Link>
        </p>
      </SectionCard>
    </div>
  );
}
