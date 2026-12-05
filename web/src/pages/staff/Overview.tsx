import { CheckCircleOutlined, ClockCircleOutlined, GiftOutlined, TeamOutlined } from '@ant-design/icons';
import { BarsChart, DonutChart, type Slice } from '../../components/charts';
import { Alert, Col, DataTable, PageHeader, Row, SectionCard, Spin, StatCards, StatusTag, Tag } from '../../components/ui';
import { useLoad } from '../../lib/hooks';
import { can } from '../../lib/session';
import { staff } from './data';

interface Stats {
  byFeeStatus: Slice[];
  byCategory: Slice[];
  daily: { day: string; value: number }[];
}

export function Overview() {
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
            <DonutChart data={stats.byFeeStatus} />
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
      <SectionCard title="Recent allocation runs">
        <DataTable
          rowKey="id"
          dataSource={runs}
          pagination={{ pageSize: 5 }}
          columns={[
            { title: 'Applicant set', dataIndex: 'cohort' },
            { title: 'Candidates', dataIndex: 'candidates' },
            { title: 'Status', dataIndex: 'status', render: (v) => <StatusTag value={v} /> },
            { title: 'Official', dataIndex: 'committed', render: (v) => (v ? <Tag color="success">official</Tag> : '—') },
            { title: 'Requested', dataIndex: 'requestedAt', render: (v) => new Date(v).toLocaleString() },
          ]}
        />
      </SectionCard>
      )}
      {exams && (
      <SectionCard title="Exams in scanning">
        <DataTable
          rowKey="id"
          dataSource={exams}
          pagination={{ pageSize: 5 }}
          columns={[
            { title: 'Exam', dataIndex: 'id' },
            { title: 'Sheets', dataIndex: 'sheets' },
            { title: 'Key version', dataIndex: 'keyVersion' },
            { title: 'Publication', dataIndex: 'publishAt', render: (v) => (v ? new Date(v).toLocaleString() : 'not scheduled') },
          ]}
        />
      </SectionCard>
      )}
    </div>
  );
}
