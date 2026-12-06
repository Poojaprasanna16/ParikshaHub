import { CheckCircleOutlined, ClockCircleOutlined, FormOutlined, TeamOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { BarsChart, DonutChart, type Slice } from '../../components/charts';
import { Alert, Button, Col, PageHeader, Row, SectionCard, Spin, StatCards, Steps } from '../../components/ui';
import { useLoad } from '../../lib/hooks';
import { staff } from './data';

interface Stats {
  byFeeStatus: Slice[];
  byCategory: Slice[];
}

const FEE_NAMES: Record<string, string> = { not_applied: 'Not applied yet', unpaid: 'Not paid yet', paid: 'Paid', waived: 'Fee waived' };

export function Overview() {
  const navigate = useNavigate();
  const { data: stats, error } = useLoad(() => staff<Stats>('/application/admin/stats'), [], 5000);
  if (!stats) return error ? <Alert type="error" title={error} /> : <Spin />;

  const count = (name: string) => stats.byFeeStatus.find((s) => s.name === name)?.value ?? 0;
  const registered = stats.byFeeStatus.reduce((n, s) => n + s.value, 0);

  // The order the work is done in. Each step opens its page.
  const steps: [string, string, string][] = [
    ['Set the last date for applications', 'Application window', '/staff/settings'],
    ['Check who has applied and paid', 'Applications', '/staff/applications'],
    ['Give every candidate a centre, shift and seat', 'Seats and admit cards', '/staff/allocation'],
    ['Scan answer sheets, then publish the marks', 'Scanning and marks', '/staff/exams'],
  ];

  return (
    <div className="stack">
      <PageHeader title="Overview" subtitle="Where things stand now. This page updates by itself." />
      <StatCards
        items={[
          { label: 'Registered', value: registered, icon: <TeamOutlined />, tone: 'navy' },
          { label: 'Applied for the exam', value: registered - count('not_applied'), icon: <FormOutlined /> },
          { label: 'Fee settled', value: count('paid') + count('waived'), icon: <CheckCircleOutlined />, tone: 'success' },
          { label: 'Waiting to pay', value: count('unpaid'), icon: <ClockCircleOutlined />, tone: 'warning' },
        ]}
      />
      <SectionCard title="What to do, in order">
        <Steps
          direction="vertical"
          current={-1}
          items={steps.map(([title, page, path], i) => ({
            title: `${i + 1}. ${title}`,
            description: (
              <Button type="link" style={{ padding: 0 }} onClick={() => navigate(path)}>
                Open {page}
              </Button>
            ),
          }))}
        />
      </SectionCard>
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={12}>
          <SectionCard title="Fee status">
            <DonutChart data={stats.byFeeStatus.map((s) => ({ ...s, name: FEE_NAMES[s.name] ?? s.name }))} />
          </SectionCard>
        </Col>
        <Col xs={24} lg={12}>
          <SectionCard title="Applicants by category">
            <BarsChart data={stats.byCategory} x="name" series={[{ key: 'value', label: 'Applicants' }]} height={260} />
          </SectionCard>
        </Col>
      </Row>
    </div>
  );
}
