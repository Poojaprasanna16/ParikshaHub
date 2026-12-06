import { CheckCircleOutlined, PlayCircleOutlined, TeamOutlined, UserDeleteOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { DonutChart } from '../../components/charts';
import { Alert, Button, Col, Flex, PageHeader, Popconfirm, Progress, Row, SectionCard, Spin, StatCards, Steps } from '../../components/ui';
import { useAction, useLoad } from '../../lib/hooks';
import { getWindow, when } from '../../lib/settings';
import { staff } from './data';

const COHORT = 'live';

export function Allocation() {
  const navigate = useNavigate();
  const { busy, act } = useAction();
  const window = useLoad(getWindow, [], 10000);
  const runs = useLoad(() => staff<any[]>('/examops/admin/allocation/runs'), [], 3000);

  const mine = (runs.data ?? []).filter((r) => r.cohort === COHORT);
  const latest = mine[0];
  const official = mine.find((r) => r.committed);
  const shown = official ?? latest;

  const result = useLoad(
    async () => (shown?.status === 'done' ? staff(`/examops/admin/allocation/runs/${shown.id}/verify`) : undefined),
    [shown?.id, shown?.status],
  );
  const cards = useLoad(() => staff(`/examops/admin/admit-cards/${COHORT}/report`), [], 3000);
  const v = result.data;
  const totalCards = cards.data ? cards.data.ready + cards.data.pending : 0;

  const step = official ? (totalCards && cards.data.pending === 0 ? 4 : 3) : v ? 2 : shown ? 1 : 0;

  if (!runs.data) return <Spin />;
  return (
    <div className="stack">
      <PageHeader
        title="Seats and admit cards"
        subtitle="Give every candidate a centre, shift and seat. You can try it as often as you like before making it final."
      />
      <SectionCard>
        <Steps current={step} items={['Run allocation', 'Check the result', 'Make it final', 'Admit cards ready'].map((title) => ({ title }))} />
      </SectionCard>

      {window.data && !official && (
        <Alert
          type={window.data.open ? 'warning' : 'success'}
          showIcon
          title={
            window.data.open
              ? 'Applications are still open. Anyone who applies after the seating is final gets no seat, so wait for the last date.'
              : `Applications closed on ${when(window.data.closesAt!)}. It is safe to allot seats.`
          }
        />
      )}

      <SectionCard
        title="1. Run allocation"
        extra={
          <Button
            type="primary"
            icon={<PlayCircleOutlined />}
            loading={busy}
            disabled={Boolean(official)}
            onClick={() =>
              act(async () => {
                await staff('/examops/admin/allocation/runs', { cohort: COHORT });
                await runs.reload();
              }, 'Started. The result appears below in a few seconds.')
            }
          >
            {shown ? 'Run again' : 'Run allocation'}
          </Button>
        }
      >
        {official ? (
          <span>The seating is final. It cannot be run again.</span>
        ) : shown ? (
          <span>
            {shown.status === 'queued' && 'Working…'}
            {shown.status === 'failed' && `It could not seat everyone: ${shown.error}`}
            {shown.status === 'done' && 'Finished. Check the result below.'}
          </span>
        ) : (
          <span className="muted">Not run yet. This uses everyone who has paid or has the fee waived.</span>
        )}
      </SectionCard>

      {v && (
        <>
          <StatCards
            items={[
              { label: 'Candidates given a seat', value: v.assigned, icon: <TeamOutlined />, tone: 'success' },
              { label: 'Candidates left without a seat', value: v.unseated, icon: <UserDeleteOutlined />, tone: v.unseated ? 'danger' : 'navy' },
            ]}
          />
          <Row gutter={[16, 16]}>
            <Col xs={24} lg={12}>
              <SectionCard title="Which district choice they got">
                <DonutChart
                  data={[
                    ['First choice', 1],
                    ['Second choice', 2],
                    ['Third choice', 3],
                    ['Another district', 0],
                  ].map(([name, rank]) => ({ name: String(name), value: v.byPreference[rank as number] ?? 0 }))}
                />
              </SectionCard>
            </Col>
            <Col xs={24} lg={12}>
              <SectionCard title="2. Checks">
                <Flex vertical gap={8}>
                  <span>{v.overfilled === 0 ? '✔ No centre has more people than seats' : `✖ ${v.overfilled} centres are overfilled`}</span>
                  <span>{v.doubleSeated + v.sharedSeats === 0 ? '✔ Nobody has two seats, no seat is shared' : '✖ Seats are doubled up'}</span>
                  <span>{v.accessibilityUnmet === 0 ? '✔ Everyone who needs a ground-floor seat has one' : `✖ ${v.accessibilityUnmet} ground-floor needs not met`}</span>
                  <Button style={{ alignSelf: 'start', marginTop: 8 }} onClick={() => navigate(`/staff/runs/${shown.id}`)}>
                    See who got which seat
                  </Button>
                </Flex>
              </SectionCard>
            </Col>
          </Row>
          {!official && (
            <SectionCard title="3. Make it final">
              <Flex gap={16} align="center" wrap>
                <span>Candidates will see their seat and admit cards will be made. You cannot undo this.</span>
                <Popconfirm
                  title="Make this the final seating?"
                  description="It cannot be changed afterwards."
                  onConfirm={() =>
                    act(async () => {
                      await staff(`/examops/admin/allocation/runs/${shown.id}/commit`, {}, 'POST');
                      await runs.reload();
                    }, 'The seating is final')
                  }
                >
                  <Button type="primary" icon={<CheckCircleOutlined />} loading={busy}>
                    Make final
                  </Button>
                </Popconfirm>
              </Flex>
            </SectionCard>
          )}
        </>
      )}

      {official && totalCards > 0 && (
        <SectionCard title="4. Admit cards">
          <Progress percent={Math.floor((cards.data.ready / totalCards) * 100)} />
          <p className="muted">
            {cards.data.ready} of {totalCards} admit cards are ready. Candidates can download theirs from their own page.
          </p>
        </SectionCard>
      )}
    </div>
  );
}
