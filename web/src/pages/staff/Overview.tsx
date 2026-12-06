import { CheckCircleOutlined, ClockCircleOutlined, GiftOutlined, TeamOutlined } from '@ant-design/icons';
import { BarsChart, DonutChart, type Slice } from '../../components/charts';
import { Alert, Col, DataTable, NameCell, PageHeader, Row, SectionCard, Spin, StatCards, StatusTag, Tag } from '../../components/ui';
import { useLoad } from '../../lib/hooks';
import { examLabel, groupLabel } from '../../lib/labels';
import { useNavigate } from 'react-router-dom';
import { can } from '../../lib/session';
import { when } from '../../lib/settings';
import { staff } from './data';

const FEE_NAMES: Record<string, string> = { not_applied: 'Not applied', unpaid: 'Unpaid', paid: 'Paid', waived: 'Waived' };

interface Stats {
  byFeeStatus: Slice[];
  byCategory: Slice[];
  daily: { day: string; value: number }[];
}

export function Overview() {
  const navigate = useNavigate();
  const { data, error } = useLoad(
    async () => {
      const [stats, runs, exams] = await Promise.all([
        staff<Stats>('/application/admin/stats'),
        can('seats.manage') ? staff<any[]>('/examops/admin/allocation/runs') : undefined,
        can('marks.view') ? staff<any[]>('/evaluation/admin/exams') : undefined,
      ]);
      return { stats, runs, exams };
    },
    [],
    5000,
  );
  if (!data) return error ? <Alert type="error" title={error} /> : <Spin />;
  const { stats, runs, exams } = data;
  const count = (name: string) => stats.byFeeStatus.find((s) => s.name === name)?.value ?? 0;

  return (
    <div className="stack">
      <PageHeader title="Overview" subtitle="Live figures, refreshed every few seconds." />
      <StatCards
        items={[
          { label: 'Registered', value: stats.byFeeStatus.reduce((n, s) => n + s.value, 0), icon: <TeamOutlined />, tone: 'navy' },
          { label: 'Fee paid', value: count('paid'), icon: <CheckCircleOutlined />, tone: 'success' },
          { label: 'Fee waived', value: count('waived'), icon: <GiftOutlined /> },
          { label: 'Not paid yet', value: count('unpaid'), icon: <ClockCircleOutlined />, tone: 'warning' },
        ]}
      />
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={8}>
          <SectionCard title="Fee status">
            <DonutChart data={stats.byFeeStatus.map((s) => ({ ...s, name: FEE_NAMES[s.name] ?? s.name }))} />
          </SectionCard>
        </Col>
        <Col xs={24} lg={8}>
          <SectionCard title="By category">
            <BarsChart data={stats.byCategory} x="name" series={[{ key: 'value', label: 'Applicants' }]} height={260} />
          </SectionCard>
        </Col>
        <Col xs={24} lg={8}>
          <SectionCard title="Applications per day">
            <BarsChart data={stats.daily} x="day" series={[{ key: 'value', label: 'Applications' }]} height={260} />
          </SectionCard>
        </Col>
      </Row>
      {runs && (
      <SectionCard title="Recent seat allocation runs" extra={<span className="muted">Click a row to see the people in that group</span>}>
        <DataTable
          rowKey="id"
          dataSource={runs}
          pagination={{ pageSize: 5 }}
          onRow={(r: any) => ({ onClick: () => navigate(`/staff/runs/${r.id}`), style: { cursor: 'pointer' } })}
          columns={[
            { title: 'Applicant group', dataIndex: 'cohort', render: (id: string) => <NameCell {...groupLabel(id)} /> },
            { title: 'People in group', dataIndex: 'candidates', render: (n: number) => n.toLocaleString('en-IN') },
            { title: 'Status', dataIndex: 'status', render: (v) => <StatusTag value={v} /> },
            { title: 'Official', dataIndex: 'committed', render: (v) => (v ? <Tag color="success">official</Tag> : '—') },
            { title: 'Requested', dataIndex: 'requestedAt', render: (v) => when(v) },
          ]}
        />
      </SectionCard>
      )}
      {exams && (
      <SectionCard title="Exams and their marks">
        <DataTable
          rowKey="id"
          dataSource={exams}
          pagination={{ pageSize: 5 }}
          columns={[
            { title: 'Exam', dataIndex: 'id', render: (id: string) => <NameCell {...examLabel(id)} /> },
            { title: 'Sheets scanned', dataIndex: 'sheets', render: (n: number) => n.toLocaleString('en-IN') },
            { title: 'Answer key version', dataIndex: 'keyVersion', render: (n: number) => (n ? `Version ${n}` : 'none') },
            { title: 'Marks published', dataIndex: 'publishAt', render: (v) => (v ? when(v) : 'not yet') },
          ]}
        />
      </SectionCard>
      )}
    </div>
  );
}
