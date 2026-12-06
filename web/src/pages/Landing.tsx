import {
  BarChartOutlined,
  CreditCardOutlined,
  FormOutlined,
  IdcardOutlined,
  SafetyCertificateOutlined,
  UserAddOutlined,
} from '@ant-design/icons';
import { Navigate, useNavigate } from 'react-router-dom';
import { Hero } from '../components/layout/Hero';
import { Alert, AntApp, Button, Col, Form, Input, Row, SectionCard, Tabs } from '../components/ui';
import { request } from '../lib/api';
import { useAction, useLoad } from '../lib/hooks';
import { getWindow, when } from '../lib/settings';
import { signIn, token } from '../lib/session';

export function Landing() {
  const navigate = useNavigate();
  const { data: window } = useLoad(getWindow, [], 30000);
  if (token('applicant')) return <Navigate to="/me" replace />;
  const enter = (value: string) => {
    signIn('applicant', value);
    navigate('/me');
  };

  return (
    <div className="landing">
      <Hero
        title="Saptagiri State Recruitment Examination"
        points={[
          [<UserAddOutlined />, 'Register once with your details'],
          [<FormOutlined />, 'Apply for the exam with three district choices'],
          [<CreditCardOutlined />, 'Pay the fee once, never twice'],
          [<IdcardOutlined />, 'Download your admit card'],
          [<BarChartOutlined />, 'See your marks and why they changed'],
        ]}
      />
      <div className="landing__form">
        <SectionCard>
          <Tabs
            items={[
              { key: 'in', label: 'Sign in', children: <SignIn done={enter} /> },
              {
                key: 'up',
                label: 'New user? Register',
                children: window && !window.open ? (
                  <Alert type="warning" showIcon title="Applications are closed" description={`The last date was ${when(window.closesAt!)}. If you already registered, sign in.`} />
                ) : (
                  <>
                    {window?.closesAt && <Alert type="info" showIcon style={{ marginBottom: 16 }} title={`Applications close on ${when(window.closesAt)}`} />}
                    <Register done={enter} />
                  </>
                ),
              },
            ]}
          />
        </SectionCard>
        <Button size="large" icon={<SafetyCertificateOutlined />} onClick={() => navigate('/staff/login')}>
          Exam staff sign in
        </Button>
      </div>
    </div>
  );
}

function SignIn({ done }: { done: (token: string) => void }) {
  const { busy, act } = useAction();
  return (
    <Form name="signin" layout="vertical" onFinish={(body) => act(async () => done((await request('/application/sessions', { body })).token))}>
      <Form.Item name="applicationNo" label="Application number" rules={[{ required: true, message: 'Enter your application number' }]}>
        <Input size="large" placeholder="SSRB0000001" />
      </Form.Item>
      <Form.Item name="password" label="Password" rules={[{ required: true, message: 'Enter your password' }]}>
        <Input.Password size="large" />
      </Form.Item>
      <Button type="primary" size="large" htmlType="submit" loading={busy} block>
        Sign in
      </Button>
    </Form>
  );
}

/** Latest date of birth that makes someone 18 today. The server checks again. */
function adultBefore() {
  const date = new Date();
  date.setFullYear(date.getFullYear() - 18);
  return date.toISOString().slice(0, 10);
}

function Register({ done }: { done: (token: string) => void }) {
  const { busy, act } = useAction();
  const { modal } = AntApp.useApp();
  const latest = adultBefore();

  const submit = ({ confirmPassword, ...body }: Record<string, string>) =>
    act(async () => {
      const created = await request('/application/registrations', { body });
      modal.success({
        title: 'Registration complete',
        content: `Your application number is ${created.applicationNo}. We have also emailed it to you. Note it down: you need it to sign in again. Next, apply for the exam.`,
        onOk: () => done(created.token),
      });
    });

  return (
    <Form name="register" layout="vertical" onFinish={submit}>
      <Form.Item
        name="name"
        label="Full name"
        rules={[
          { required: true, message: 'Enter your name' },
          { pattern: /^\p{L}[\p{L} .'-]{1,99}$/u, message: 'Use letters only (spaces, dots and hyphens allowed)' },
        ]}
      >
        <Input />
      </Form.Item>
      <Form.Item
        name="aadhaarNumber"
        label="Aadhaar card number"
        normalize={(v: string) => v.replace(/\D/g, '')}
        rules={[
          { required: true, message: 'Enter the Aadhaar number' },
          { pattern: /^[2-9]\d{11}$/, message: '12 digits, not starting with 0 or 1' },
        ]}
      >
        <Input inputMode="numeric" maxLength={12} placeholder="234567890123" />
      </Form.Item>
      <Row gutter={12}>
        <Col xs={24} sm={12}>
          <Form.Item
            name="dateOfBirth"
            label="Date of birth"
            rules={[
              { required: true, message: 'Enter your date of birth' },
              {
                validator: (_, v: string) =>
                  !v || v <= latest ? Promise.resolve() : Promise.reject(new Error('You must be at least 18')),
              },
            ]}
          >
            <Input type="date" max={latest} />
          </Form.Item>
        </Col>
        <Col xs={24} sm={12}>
          <Form.Item
            name="phone"
            label="Mobile number"
            normalize={(v: string) => v.replace(/\D/g, '')}
            rules={[
              { required: true, message: 'Enter your mobile number' },
              { pattern: /^[6-9]\d{9}$/, message: '10 digits starting with 6 to 9' },
            ]}
          >
            <Input inputMode="numeric" maxLength={10} />
          </Form.Item>
        </Col>
        <Col xs={24}>
          <Form.Item
            name="email"
            label="Email address"
            extra="Your application number and admit card notices are sent here."
            normalize={(v: string) => v.trim().toLowerCase()}
            rules={[
              { required: true, message: 'Enter your email address' },
              { type: 'email', message: 'Enter a valid email address' },
            ]}
          >
            <Input type="email" autoComplete="email" />
          </Form.Item>
        </Col>
        <Col xs={24} sm={12}>
          <Form.Item name="password" label="Password" rules={[{ required: true, min: 8, message: 'At least 8 characters' }]}>
            <Input.Password />
          </Form.Item>
        </Col>
        <Col xs={24} sm={12}>
          <Form.Item
            name="confirmPassword"
            label="Confirm password"
            dependencies={['password']}
            rules={[
              { required: true, message: 'Type the password again' },
              ({ getFieldValue }) => ({
                validator: (_, v) =>
                  !v || v === getFieldValue('password') ? Promise.resolve() : Promise.reject(new Error('Passwords do not match')),
              }),
            ]}
          >
            <Input.Password />
          </Form.Item>
        </Col>
      </Row>
      <Button type="primary" size="large" htmlType="submit" loading={busy} block>
        Register
      </Button>
    </Form>
  );
}
