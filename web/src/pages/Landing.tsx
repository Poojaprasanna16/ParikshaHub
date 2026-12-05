import { BarChartOutlined, CreditCardOutlined, EnvironmentOutlined, FormOutlined, IdcardOutlined } from '@ant-design/icons';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { Brand } from '../components/layout/Brand';
import { AntApp, Button, Checkbox, Col, Form, Input, InputNumber, Row, SectionCard, Select, Tabs } from '../components/ui';
import { request } from '../lib/api';
import { useAction } from '../lib/hooks';
import { signIn, token } from '../lib/session';

const STEPS = [
  [<FormOutlined />, 'Apply with three district choices'],
  [<CreditCardOutlined />, 'Pay the fee once, never twice'],
  [<EnvironmentOutlined />, 'Get a centre, shift and seat'],
  [<IdcardOutlined />, 'Download your admit card'],
  [<BarChartOutlined />, 'See your marks and why they changed'],
] as const;

export function Landing() {
  const navigate = useNavigate();
  if (token('applicant')) return <Navigate to="/me" replace />;
  const enter = (value: string) => {
    signIn('applicant', value);
    navigate('/me');
  };

  return (
    <div className="landing">
      <div className="landing__hero">
        <Brand light />
        <div>
          <h1>Saptagiri State Recruitment Examination</h1>
          <p>From application to marks, in one place. This is a demonstration for a fictional board: do not enter real personal data.</p>
        </div>
        <ul className="landing__steps">
          {STEPS.map(([icon, text]) => (
            <li key={text}>
              {icon}
              {text}
            </li>
          ))}
        </ul>
      </div>
      <div className="landing__form">
        <SectionCard>
          <Tabs
            items={[
              { key: 'in', label: 'Sign in', children: <SignIn done={enter} /> },
              { key: 'up', label: 'New application', children: <Apply done={enter} /> },
            ]}
          />
        </SectionCard>
        <Link to="/staff/login">Exam staff sign in</Link>
      </div>
    </div>
  );
}

function SignIn({ done }: { done: (token: string) => void }) {
  const { busy, act } = useAction();
  return (
    <Form layout="vertical" onFinish={(body) => act(async () => done((await request('/application/sessions', { body })).token))}>
      <Form.Item name="applicationNo" label="Application number" rules={[{ required: true }]}>
        <Input size="large" placeholder="SSRB0000001" />
      </Form.Item>
      <Form.Item name="password" label="Password" rules={[{ required: true }]}>
        <Input.Password size="large" />
      </Form.Item>
      <Button type="primary" size="large" htmlType="submit" loading={busy} block>
        Sign in
      </Button>
    </Form>
  );
}

function Apply({ done }: { done: (token: string) => void }) {
  const { busy, act } = useAction();
  const { modal } = AntApp.useApp();

  const submit = ({ d1, d2, d3, ...fields }: any) =>
    act(async () => {
      const created = await request('/application/applications', {
        body: { ...fields, districtPreferences: [d1, d2, d3] },
      });
      modal.success({
        title: 'Application received',
        content: `Your application number is ${created.applicationNo}. Note it down: you need it to sign in again.`,
        onOk: () => done(created.token),
      });
    });

  return (
    <Form
      layout="vertical"
      onFinish={submit}
      initialValues={{ category: 'GEN', d1: 1, d2: 2, d3: 3, needsGroundFloor: false, needsScribe: false }}
    >
      <Row gutter={12}>
        <Col xs={24} sm={12}>
          <Form.Item name="name" label="Full name" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
        </Col>
        <Col xs={24} sm={12}>
          <Form.Item name="identityNumber" label="Identity number (made up)" rules={[{ required: true, min: 6, max: 20 }]}>
            <Input />
          </Form.Item>
        </Col>
        <Col xs={24} sm={12}>
          <Form.Item name="dateOfBirth" label="Date of birth" rules={[{ required: true }]}>
            <Input type="date" />
          </Form.Item>
        </Col>
        <Col xs={24} sm={12}>
          <Form.Item name="phone" label="Phone" rules={[{ required: true, pattern: /^\d{10}$/, message: 'Enter 10 digits' }]}>
            <Input maxLength={10} />
          </Form.Item>
        </Col>
        <Col xs={24} sm={12}>
          <Form.Item name="password" label="Password" rules={[{ required: true, min: 8 }]}>
            <Input.Password />
          </Form.Item>
        </Col>
        <Col xs={24} sm={12}>
          <Form.Item name="category" label="Category" extra="SC, ST and PWD pay no fee">
            <Select options={['GEN', 'OBC', 'SC', 'ST', 'PWD'].map((value) => ({ value }))} />
          </Form.Item>
        </Col>
        {[1, 2, 3].map((n) => (
          <Col span={8} key={n}>
            <Form.Item
              name={`d${n}`}
              label={`District ${n}`}
              dependencies={['d1', 'd2', 'd3']}
              rules={[
                { required: true },
                ({ getFieldValue }) => ({
                  validator: (_, value) =>
                    [1, 2, 3].filter((m) => m !== n).some((m) => getFieldValue(`d${m}`) === value)
                      ? Promise.reject(new Error('Choose different districts'))
                      : Promise.resolve(),
                }),
              ]}
            >
              <InputNumber min={1} max={30} style={{ width: '100%' }} />
            </Form.Item>
          </Col>
        ))}
      </Row>
      <Form.Item name="needsGroundFloor" valuePropName="checked" noStyle>
        <Checkbox>I need a ground-floor seat</Checkbox>
      </Form.Item>
      <Form.Item name="needsScribe" valuePropName="checked">
        <Checkbox>I need a scribe</Checkbox>
      </Form.Item>
      <Button type="primary" size="large" htmlType="submit" loading={busy} block>
        Submit application
      </Button>
    </Form>
  );
}
