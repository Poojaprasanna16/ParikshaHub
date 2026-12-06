import { DownloadOutlined } from '@ant-design/icons';
import { useEffect, useState } from 'react';
import { Alert, Button, Col, Descriptions, PageHeader, Row, SectionCard, Spin, Tag } from '../../components/ui';
import { download, imageUrl } from '../../lib/api';
import { useAction, useLoad } from '../../lib/hooks';
import { getCard } from './data';

const WHERE = {
  'not-confirmed': ['warning', 'Complete your fee payment first. If you have just paid, wait a few seconds.'],
  'awaiting-allocation': ['info', 'Your application is confirmed. Seats are not allotted yet.'],
  generating: ['info', 'Your seat is fixed and your admit card is being prepared.'],
  ready: ['success', 'Your admit card is ready.'],
} as const;

/** Shows the photo the applicant uploaded, so they can see it was saved. */
function SavedPhoto({ has, stamp }: { has: boolean; stamp: number }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!has) return setUrl(undefined);
    let made: string | undefined;
    imageUrl('/examops/me/photo', 'applicant').then((u) => {
      made = u;
      setUrl(u);
    }, () => setUrl(undefined));
    return () => {
      if (made) URL.revokeObjectURL(made);
    };
  }, [has, stamp]);
  return url ? (
    <div style={{ textAlign: 'center', marginBottom: 12 }}>
      <img src={url} alt="Your uploaded photo" style={{ width: 120, height: 150, objectFit: 'cover', borderRadius: 8, border: '1px solid #d9d9d9' }} />
      <div style={{ marginTop: 6 }}>
        <Tag color="success">Photo uploaded</Tag>
      </div>
    </div>
  ) : (
    <Alert type="warning" showIcon style={{ marginBottom: 12 }} title="No photo uploaded yet. Your admit card needs one." />
  );
}

export function AdmitCard() {
  const { data: card, error } = useLoad(getCard, [], 3000);
  const { busy, act } = useAction();
  const stamp = 0;
  if (!card) return error ? <Alert type="error" title={error} /> : <Spin />;
  const [type, text] = WHERE[card.state];

  return (
    <div className="stack">
      <PageHeader title={card.trial ? 'Trial admit card' : 'Admit card'} subtitle={card.trial ? 'For checking only.' : 'Bring a printed copy to the centre.'} />
      {card.trial && (
        <Alert
          type="warning"
          showIcon
          title="This is a trial admit card"
          description="Staff are testing admit cards. This card is not valid for the exam and will be withdrawn. Your real admit card will appear here later."
        />
      )}
      <Alert type={type} showIcon title={card.trial ? 'Your seat is shown below for checking only.' : text} />
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={14}>
          <SectionCard
            title={card.trial ? 'Your seat (trial)' : 'Your seat'}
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
                { label: 'Centre', children: card.centre ? `${card.centreName} (centre ${card.centre})` : '—' },
                { label: 'District', children: card.districtName ?? '—' },
                { label: 'Shift', children: card.shift ?? '—' },
                { label: 'Seat', children: card.seat ?? '—' },
                { label: 'Card version', children: card.trial ? 'Trial' : (card.version ?? '—') },
              ].map((item, key) => ({ key, ...item }))}
            />
          </SectionCard>
        </Col>
        <Col xs={24} lg={10}>
          <SectionCard title="Photo">
            <SavedPhoto has={Boolean(card.hasPhoto)} stamp={stamp} />
            <p className="muted">This is the photo you gave in your application. It is printed on your admit card.</p>
          </SectionCard>
        </Col>
      </Row>
    </div>
  );
}
