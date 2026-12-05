import { ArrowLeftOutlined, FileDoneOutlined, LockOutlined, ScanOutlined, TeamOutlined, UserOutlined } from '@ant-design/icons';
import { Navigate, useNavigate } from 'react-router-dom';
import { Hero } from '../components/layout/Hero';
import { Button, Form, Input, SectionCard } from '../components/ui';
import { request } from '../lib/api';
import { useAction } from '../lib/hooks';
import { saveStaff, staffInfo, token } from '../lib/session';

export function StaffLogin() {
  const navigate = useNavigate();
  const { busy, act } = useAction();
  if (token('staff') && staffInfo()) return <Navigate to="/staff" replace />;

  return (
    <div className="landing">
      <Hero
        staff
        title="Exam staff console"
        text="For authorised board employees only."
        points={[
          [<TeamOutlined />, 'Follow registrations and fee payments'],
          [<FileDoneOutlined />, 'Allot seats and release admit cards'],
          [<ScanOutlined />, 'Check scanned sheets and publish marks'],
        ]}
      />
      <div className="landing__form">
        <SectionCard>
          <h2 className="form-title">Staff sign in</h2>
          <p className="muted">Use the account given by the board.</p>
          <Form
            layout="vertical"
            onFinish={(body) =>
              act(async () => {
                saveStaff(await request('/application/admin/sessions', { body }));
                navigate('/staff');
              })
            }
          >
            <Form.Item name="username" label="Username" rules={[{ required: true, message: 'Enter your username' }]}>
              <Input size="large" prefix={<UserOutlined />} autoComplete="username" />
            </Form.Item>
            <Form.Item name="password" label="Password" rules={[{ required: true, message: 'Enter your password' }]}>
              <Input.Password size="large" prefix={<LockOutlined />} autoComplete="current-password" />
            </Form.Item>
            <Button type="primary" size="large" htmlType="submit" loading={busy} block>
              Sign in
            </Button>
          </Form>
        </SectionCard>
        <Button type="link" icon={<ArrowLeftOutlined />} onClick={() => navigate('/')}>
          Back to applicant page
        </Button>
      </div>
    </div>
  );
}
