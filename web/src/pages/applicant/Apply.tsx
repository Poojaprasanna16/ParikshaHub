import { UploadOutlined } from '@ant-design/icons';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Alert, AntApp, Button, Checkbox, Col, Descriptions, Form, PageHeader, Result, Row, SectionCard, Select, Spin, Upload } from '../../components/ui';
import { request } from '../../lib/api';
import { useAction, useLoad } from '../../lib/hooks';
import { getWindow, when } from '../../lib/settings';
import { getMe } from './data';

const DISTRICTS = Array.from({ length: 30 }, (_, i) => ({ value: i + 1, label: `District ${i + 1}` }));
const ORDER = ['First choice', 'Second choice', 'Third choice'];

export function Apply() {
  const { data: me, error } = useLoad(getMe);
  const { data: window } = useLoad(getWindow);
  const { busy, act } = useAction();
  const navigate = useNavigate();
  const { message } = AntApp.useApp();
  const [photo, setPhoto] = useState<File>();
  const [preview, setPreview] = useState<string>();
  useEffect(() => {
    if (!photo) return setPreview(undefined);
    const url = URL.createObjectURL(photo);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);
  if (!me || !window) return error ? <Alert type="error" title={error} /> : <Spin />;

  if (me.feeStatus !== 'not_applied') {
    return (
      <SectionCard>
        <Result status="success" title="You have already applied" extra={<Link to="/me">Go to my dashboard</Link>} />
      </SectionCard>
    );
  }

  if (!window.open) {
    return (
      <SectionCard>
        <Result status="warning" title="Applications are closed" subTitle={`The last date was ${when(window.closesAt!)}.`} extra={<Link to="/me">Go to my dashboard</Link>} />
      </SectionCard>
    );
  }

  const submit = ({ d1, d2, d3, ...rest }: any) =>
    act(async () => {
      if (!photo) throw new Error('Upload your photo before submitting');
      // The photo goes first: if it fails nothing is submitted, and the application cannot be edited later.
      await request('/examops/me/photo', { as: 'applicant', method: 'PUT', file: photo });
      await request('/application/applications/me', {
        as: 'applicant',
        body: { ...rest, districtPreferences: [d1, d2, d3] },
      });
      navigate('/me');
    }, 'Application submitted');

  return (
    <div className="stack">
      <PageHeader title="Apply for the exam" subtitle="Saptagiri State Recruitment Examination. Check carefully: this cannot be edited later." />
      <SectionCard title="Your details">
        <Descriptions
          column={{ xs: 1, md: 2 }}
          items={[
            { key: 'n', label: 'Name', children: me.name },
            { key: 'a', label: 'Application number', children: me.applicationNo },
            { key: 'd', label: 'Date of birth', children: me.dateOfBirth },
            { key: 'p', label: 'Mobile number', children: me.phone },
            { key: 'e', label: 'Email', children: me.email ?? 'Not given' },
          ]}
        />
      </SectionCard>
      <SectionCard title="Exam choices and photo">
        <Form layout="vertical" onFinish={submit} initialValues={{ needsGroundFloor: false, needsScribe: false }}>
          <Row gutter={12}>
            <Col xs={24} md={12}>
              <Form.Item name="category" label="Category" extra="SC, ST and PWD pay no fee" rules={[{ required: true, message: 'Choose your category' }]}>
                <Select placeholder="Choose" options={['GEN', 'OBC', 'SC', 'ST', 'PWD'].map((value) => ({ value }))} />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            {ORDER.map((label, i) => (
              <Col xs={24} sm={8} key={label}>
                <Form.Item
                  name={`d${i + 1}`}
                  label={label}
                  dependencies={['d1', 'd2', 'd3']}
                  rules={[
                    { required: true, message: 'Choose a district' },
                    ({ getFieldValue }) => ({
                      validator: (_, value) =>
                        value && [1, 2, 3].some((n) => n !== i + 1 && getFieldValue(`d${n}`) === value)
                          ? Promise.reject(new Error('Choose three different districts'))
                          : Promise.resolve(),
                    }),
                  ]}
                >
                  <Select placeholder="District" showSearch optionFilterProp="label" options={DISTRICTS} />
                </Form.Item>
              </Col>
            ))}
          </Row>

          <p>
            <strong>Photo</strong> <span className="muted">(required; JPEG or PNG, up to 1 MB. It is printed on your admit card.)</span>
          </p>
          <div className="need">
            <Upload
              accept="image/jpeg,image/png"
              showUploadList={false}
              beforeUpload={(file) => {
                if (!['image/jpeg', 'image/png'].includes(file.type)) message.error('Use a JPEG or PNG photo');
                else if (file.size > 1024 * 1024) message.error('The photo must be 1 MB or smaller');
                else setPhoto(file);
                return false;
              }}
            >
              <Button icon={<UploadOutlined />}>{photo ? 'Choose a different photo' : 'Choose photo'}</Button>
            </Upload>
            {preview && <img src={preview} alt="Your photo" style={{ display: 'block', marginTop: 12, width: 120, height: 150, objectFit: 'cover', borderRadius: 8, border: '1px solid #d9d9d9' }} />}
          </div>

          <p>
            <strong>Disability support</strong> <span className="muted">(optional; tick any that apply, or neither)</span>
          </p>
          <div className="need">
            <Form.Item name="needsGroundFloor" valuePropName="checked" noStyle>
              <Checkbox>I need a ground-floor seat</Checkbox>
            </Form.Item>
            <small>For people who cannot easily climb stairs.</small>
          </div>
          <div className="need">
            <Form.Item name="needsScribe" valuePropName="checked" noStyle>
              <Checkbox>I need a scribe</Checkbox>
            </Form.Item>
            <small>A scribe is a helper who writes the answers you tell them, if you cannot write or see the paper.</small>
          </div>

          <Button type="primary" size="large" htmlType="submit" loading={busy}>
            Submit application
          </Button>
        </Form>
      </SectionCard>
    </div>
  );
}
