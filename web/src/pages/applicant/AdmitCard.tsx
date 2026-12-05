import { DownloadOutlined, UploadOutlined } from '@ant-design/icons';
import { Alert, Button, Col, Descriptions, PageHeader, Row, SectionCard, Spin, Upload } from '../../components/ui';
import { download, request } from '../../lib/api';
import { useAction, useLoad } from '../../lib/hooks';
import { getCard } from './data';

const WHERE = {
  'not-confirmed': ['warning', 'Complete your fee payment first. If you have just paid, wait a few seconds.'],
  'awaiting-allocation': ['info', 'Your application is confirmed. Seats are not allotted yet.'],
  generating: ['info', 'Your seat is fixed and your admit card is being prepared.'],
  ready: ['success', 'Your admit card is ready.'],
} as const;

export function AdmitCard() {
  const { data: card, error, reload } = useLoad(getCard, [], 3000);
  const { busy, act } = useAction();
  if (!card) return error ? <Alert type="error" title={error} /> : <Spin />;
  const [type, text] = WHERE[card.state];

  return (
    <div className="stack">
      <PageHeader title="Admit card" subtitle="Bring a printed copy to the centre." />
      <Alert type={type} showIcon title={text} />
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={14}>
          <SectionCard
            title="Your seat"
            extra={
              <Button
                type="primary"
                icon={<DownloadOutlined />}
                disabled={card.state !== 'ready'}
                loading={busy}
                onClick={() => act(() => download('/examops/me/admit-card.pdf', 'applicant', 'admit-card.pdf'))}
              >
                Download PDF
              </Button>
            }
          >
            <Descriptions
              column={1}
              bordered
              items={[
                { label: 'Centre', children: card.centre ? `${card.centre} (district ${card.district})` : '—' },
                { label: 'Shift', children: card.shift ?? '—' },
                { label: 'Seat', children: card.seat ?? '—' },
                { label: 'Card version', children: card.version ?? '—' },
              ].map((item, key) => ({ key, ...item }))}
            />
          </SectionCard>
        </Col>
        <Col xs={24} lg={10}>
          <SectionCard title="Photo">
            <p className="muted">JPEG or PNG, up to 1 MB. If your card already exists, a new version replaces it and the old one stops being valid.</p>
            <Upload.Dragger
              accept="image/jpeg,image/png"
              showUploadList={false}
              beforeUpload={(file) => {
                act(async () => {
                  await request('/examops/me/photo', { as: 'applicant', method: 'PUT', file });
                  await reload();
                }, 'Photo saved');
                return false;
              }}
            >
              <p>
                <UploadOutlined style={{ fontSize: 28 }} />
              </p>
              <p>Click or drop your photo here</p>
            </Upload.Dragger>
          </SectionCard>
        </Col>
      </Row>
    </div>
  );
}
