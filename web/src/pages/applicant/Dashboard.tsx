import { CreditCardOutlined, EnvironmentOutlined, IdcardOutlined, NumberOutlined } from '@ant-design/icons';
import { Link, useNavigate } from 'react-router-dom';
import { Alert, Button, Col, Descriptions, PageHeader, Row, SectionCard, Spin, StatCards, StatusTag, Steps } from '../../components/ui';
import { request } from '../../lib/api';
import { useAction, useLoad } from '../../lib/hooks';
import { getWindow, when } from '../../lib/settings';
import { getCard, getMe, getResult } from './data';

export function Dashboard() {
  const { data, error, reload } = useLoad(
    async () => {
      const [me, card, marks, window] = await Promise.all([getMe(), getCard(), getResult().catch(() => ({ published: false })), getWindow()]);
      return { me, card, marks, window };
    },
    [],
    4000,
  );
  const { busy, act } = useAction();
  const navigate = useNavigate();

  if (!data) return error ? <Alert type="error" title={error} /> : <Spin />;
  const { me, card, marks, window } = data;
  const applied = me.feeStatus !== 'not_applied';
  const confirmed = me.feeStatus === 'paid' || me.feeStatus === 'waived';
  const seated = Boolean(card.centre);
  const done = [true, applied, confirmed, seated, card.state === 'ready' && !card.trial, marks.published];
  const current = done.indexOf(false) === -1 ? done.length : done.indexOf(false);

  const pay = () =>
    act(async () => {
      const { outcome } = await request('/application/applications/me/pay', { as: 'applicant', method: 'POST' });
      await reload();
      if (outcome === 'pending') throw new Error('The bank has not answered yet. You will not be charged twice; check again shortly.');
      if (outcome === 'failed') throw new Error('Payment failed. You can try again.');
    }, 'Payment received');

  return (
    <div className="stack">
      <PageHeader title={`Welcome, ${me.name}`}  />
      <StatCards
        items={[
          { label: 'Application number', value: me.applicationNo, icon: <NumberOutlined />, tone: 'navy' },
          { label: 'Fee', value: <StatusTag value={me.feeStatus} />, icon: <CreditCardOutlined />, tone: confirmed ? 'success' : 'warning' },
          { label: 'Centre', value: card.centre ?? 'Not yet', icon: <EnvironmentOutlined /> },
          { label: 'Admit card', value: card.state === 'ready' ? (card.trial ? 'Trial only' : `Version ${card.version}`) : 'Not ready', icon: <IdcardOutlined /> },
        ]}
      />
      <SectionCard title="Your progress">
        <Steps
          current={current}
          responsive
          items={['Registered', 'Applied', 'Fee settled', 'Seat allotted', 'Admit card', 'Marks'].map((title) => ({ title }))}
        />
      </SectionCard>

      {!applied && (
        <SectionCard title="Open examinations">
          <div className="exam">
            <div>
              <h3>Saptagiri State Recruitment Examination</h3>
              <p className="muted">Written exam, 150 questions. Fee ₹500, free for SC, ST and PWD.</p>
              {window.closesAt && <p className="muted">{window.open ? 'Last date' : 'Closed on'}: {when(window.closesAt)}</p>}
            </div>
            <Button type="primary" size="large" disabled={!window.open} onClick={() => navigate('/me/apply')}>
              Apply now
            </Button>
          </div>
        </SectionCard>
      )}

      {me.feeStatus === 'unpaid' && (
        <Alert
          type="warning"
          showIcon
          title="Pay ₹500 to complete your application"
          description="It is safe to press again if the bank is slow: you cannot be charged twice."
          action={
            <Button type="primary" loading={busy} onClick={pay}>
              Pay ₹500
            </Button>
          }
        />
      )}
      {card.state === 'ready' && (
        <Alert
          type={card.trial ? 'warning' : 'success'}
          showIcon
          title={card.trial ? 'A trial admit card is available. It is not valid for the exam.' : 'Your admit card is ready'}
          action={<Link to="/me/admit-card">Open admit card</Link>}
        />
      )}

      <Row gutter={[16, 16]}>
        <Col span={24}>
          <SectionCard title={applied ? 'Application details' : 'Your details'}>
            <Descriptions
              column={{ xs: 1, md: 2 }}
              items={[
                { label: 'Name', children: me.name },
                { label: 'Date of birth', children: me.dateOfBirth },
                { label: 'Phone', children: me.phone },
                { label: 'Email', children: me.email ?? 'Not given' },
                ...(applied
                  ? [
                      { label: 'Category', children: me.category },
                      { label: 'District choices', children: me.districtPreferences!.join(', ') },
                      { label: 'Applied on', children: new Date(me.appliedAt!).toLocaleString() },
                      { label: 'Ground floor', children: me.needsGroundFloor ? 'Yes' : 'No' },
                      { label: 'Scribe', children: me.needsScribe ? 'Yes' : 'No' },
                    ]
                  : []),
              ].map((item, key) => ({ key, ...item }))}
            />
          </SectionCard>
        </Col>
      </Row>
    </div>
  );
}
