import { CheckCircleOutlined, PlayCircleOutlined, TeamOutlined, UserDeleteOutlined, WarningOutlined, UserSwitchOutlined } from '@ant-design/icons';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BarsChart, DonutChart } from '../../components/charts';
import {
  Alert,
  Button,
  Col,
  DataTable,
  Flex,
  InputNumber,
  PageHeader,
  Popconfirm,
  Progress,
  Row,
  SectionCard,
  Select,
  StatCards,
  StatusTag,
  Tag,
} from '../../components/ui';
import { useAction, useLoad } from '../../lib/hooks';
import { groupLabel, labelText } from '../../lib/labels';
import { getWindow, when } from '../../lib/settings';
import { staff } from './data';

const DEMO = 'load-demo';

export function Allocation() {
  const navigate = useNavigate();
  const [cohort, setCohort] = useState(DEMO);
  const [size, setSize] = useState(5000);
  const [runId, setRunId] = useState<string>();
  const { busy, act } = useAction();
  const window = useLoad(getWindow, [], 10000);
  const runs = useLoad(() => staff<any[]>('/examops/admin/allocation/runs'), [], 3000);

  const mine = (runs.data ?? []).filter((r) => r.cohort === cohort);
  const selected = mine.find((r) => r.id === runId) ?? mine[0];
  const official = mine.find((r) => r.committed);

  const report = useLoad(
    async () => {
      if (selected?.status !== 'done') return undefined;
      const [verify, districts] = await Promise.all([
        staff(`/examops/admin/allocation/runs/${selected.id}/verify`),
        staff<any[]>(`/examops/admin/allocation/runs/${selected.id}/districts`),
      ]);
      return { verify, districts };
    },
    [selected?.id, selected?.status],
  );
  const cards = useLoad(() => staff(`/examops/admin/admit-cards/${cohort}/report`), [cohort], 3000);
  const v = report.data?.verify;
  const totalCards = cards.data ? cards.data.ready + cards.data.pending : 0;

  const run = () =>
    act(async () => {
      const { runId } = await staff('/examops/admin/allocation/runs', { cohort });
      setRunId(runId);
      await runs.reload();
    }, 'Allocation started');

  return (
    <div className="stack">
      <PageHeader
        title="Seats and admit cards"
        subtitle="Run as often as you like. The same input always gives the same seating."
        extra={
          <Flex gap={8} wrap>
            <Select
              value={cohort}
              onChange={(value) => {
                setCohort(value);
                setRunId(undefined);
              }}
              style={{ width: 240 }}
              options={[
                { value: DEMO, label: 'Demo group (generated people)' },
                { value: 'live', label: 'Real applications (from this site)' },
              ]}
            />
            <Button type="primary" icon={<PlayCircleOutlined />} loading={busy} onClick={run}>
              Run allocation
            </Button>
          </Flex>
        }
      />

      {cohort === DEMO && (
        <SectionCard title="Demo applicants">
          <Flex gap={8} wrap align="center">
            <InputNumber min={1} max={100000} value={size} onChange={(n) => setSize(n ?? 1)} style={{ width: 160 }} />
            <Button
              loading={busy}
              onClick={() => act(() => staff(`/examops/admin/cohorts/${DEMO}/synthetic`, { seed: 1, from: 0, count: size }), `${size} demo applicants ready`)}
            >
              Create
            </Button>
          </Flex>
        </SectionCard>
      )}
      {cohort === 'live' && !official && window.data && (
        <Alert
          type={window.data.open ? 'warning' : 'success'}
          showIcon
          title={
            window.data.open
              ? 'Applications are still open. People who apply after this is made official get no seat, so wait for the closing date.'
              : `Applications closed on ${when(window.data.closesAt!)}. It is safe to allocate.`
          }
        />
      )}

      {v && (
        <>
          <StatCards
            items={[
              { label: 'Seated', value: v.assigned, icon: <TeamOutlined />, tone: 'success' },
              { label: 'Without a seat', value: v.unseated, icon: <UserDeleteOutlined />, tone: v.unseated ? 'danger' : 'navy' },
              { label: 'Overfilled shifts', value: v.overfilled, icon: <WarningOutlined />, tone: v.overfilled ? 'danger' : 'navy' },
              { label: 'Ground-floor needs unmet', value: v.accessibilityUnmet, icon: <UserSwitchOutlined />, tone: v.accessibilityUnmet ? 'danger' : 'navy' },
            ]}
          />
          <Row gutter={[16, 16]}>
            <Col xs={24} lg={8}>
              <SectionCard title="Which choice they got">
                <DonutChart
                  data={[
                    ['First', 1],
                    ['Second', 2],
                    ['Third', 3],
                    ['Other', 0],
                  ].map(([name, rank]) => ({ name: String(name), value: v.byPreference[rank as number] ?? 0 }))}
                />
              </SectionCard>
            </Col>
            <Col xs={24} lg={16}>
              <SectionCard title="Seats used by district">
                <BarsChart
                  data={report.data!.districts}
                  x="district"
                  series={[
                    { key: 'assigned', label: 'Assigned' },
                    { key: 'capacity', label: 'Capacity' },
                  ]}
                />
              </SectionCard>
            </Col>
          </Row>
          <SectionCard
            title="Result fingerprint"
            extra={
              <Popconfirm
                title="Make this the official seating?"
                description="It cannot be replaced, and admit cards start generating."
                disabled={Boolean(official)}
                onConfirm={() =>
                  act(async () => {
                    await staff(`/examops/admin/allocation/runs/${selected!.id}/commit`, {}, 'POST');
                    await runs.reload();
                  }, 'Seating is official')
                }
              >
                <Button type="primary" icon={<CheckCircleOutlined />} disabled={Boolean(official)}>
                  {official ? 'Official seating chosen' : 'Make official'}
                </Button>
              </Popconfirm>
            }
          >
            <span className="mono">{v.fingerprint}</span>
          </SectionCard>
        </>
      )}

      {totalCards > 0 && (
        <SectionCard title="Admit card generation">
          <Progress percent={Math.floor((cards.data.ready / totalCards) * 100)} />
          <p className="muted">
            {cards.data.ready} ready, {cards.data.pending} waiting, {cards.data.revoked} replaced
          </p>
        </SectionCard>
      )}

      <SectionCard title={`Allocation runs for: ${labelText(groupLabel(cohort))}`}>
        <DataTable
          rowKey="id"
          dataSource={mine}
          pagination={{ pageSize: 5 }}
          empty="No run yet"
          onRow={(r: any) => ({ onClick: () => setRunId(r.id), style: { cursor: 'pointer' } })}
          columns={[
            { title: 'Run', dataIndex: 'id', render: (id: string) => <span className="mono">{id.slice(0, 8)}</span> },
            { title: 'People', dataIndex: 'candidates', render: (n: number) => n.toLocaleString('en-IN') },
            { title: 'Status', dataIndex: 'status', render: (s) => <StatusTag value={s} /> },
            { title: 'Note', dataIndex: 'error' },
            { title: 'Official', dataIndex: 'committed', render: (c) => (c ? <Tag color="success">official</Tag> : '—') },
            { title: 'Requested', dataIndex: 'requestedAt', render: (t) => when(t) },
            {
              title: 'People',
              dataIndex: 'id',
              render: (id: string) => (
                <Button size="small" onClick={(e) => { e.stopPropagation(); navigate(`/staff/runs/${id}`); }}>
                  View
                </Button>
              ),
            },
          ]}
        />
      </SectionCard>
    </div>
  );
}
