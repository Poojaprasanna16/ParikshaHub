import { CheckCircleOutlined, CloseCircleOutlined, LineChartOutlined, TrophyOutlined } from '@ant-design/icons';
import { BarsChart } from '../../components/charts';
import { Alert, DataTable, PageHeader, Result as Notice, SectionCard, Spin, StatCards } from '../../components/ui';
import { useLoad } from '../../lib/hooks';
import { getMarks } from './data';

export function Result() {
  const { data, error } = useLoad(getMarks, [], 5000);
  if (!data) return error ? <Alert type="error" title={error} /> : <Spin />;

  const latest = data.marks?.at(-1);
  if (!data.published || !latest) {
    return (
      <SectionCard>
        <Notice
          status="info"
          title={data.published ? 'No marks are recorded for you' : 'Marks are not published yet'}
          subTitle="Nobody can see marks before the announced time. This page will update by itself."
        />
      </SectionCard>
    );
  }

  const changes = (data.changes ?? []).flatMap((c) => c.questions.map((q) => ({ ...q, versions: `${c.fromKeyVersion} to ${c.toKeyVersion}` })));
  return (
    <div className="stack">
      <PageHeader title="My marks" subtitle={`${data.applicationNo}, shift ${data.shift}. Final answer key version ${latest.keyVersion}.`} />
      <StatCards
        items={[
          { label: 'Normalised marks', value: latest.normalised, icon: <TrophyOutlined />, tone: 'navy' },
          { label: 'Raw marks', value: latest.raw, icon: <LineChartOutlined /> },
          { label: 'Correct', value: latest.correct, icon: <CheckCircleOutlined />, tone: 'success' },
          { label: 'Wrong', value: latest.wrong, icon: <CloseCircleOutlined />, tone: 'danger' },
        ]}
      />
      <SectionCard title="Marks under each answer key">
        <BarsChart
          data={data.marks!.map((m) => ({ name: `Key ${m.keyVersion}`, raw: m.raw, normalised: m.normalised }))}
          x="name"
          series={[
            { key: 'raw', label: 'Raw' },
            { key: 'normalised', label: 'Normalised' },
          ]}
        />
      </SectionCard>
      <SectionCard title="Why your marks changed">
        <DataTable
          rowKey={(r) => `${r.versions}-${r.question}`}
          dataSource={changes}
          empty="No question affecting your paper was changed"
          columns={[
            { title: 'Question', dataIndex: 'question' },
            { title: 'Your answer', dataIndex: 'yourAnswer' },
            { title: 'Reason', dataIndex: 'reason' },
            { title: 'Key versions', dataIndex: 'versions' },
            { title: 'Before', dataIndex: 'marksBefore' },
            { title: 'After', dataIndex: 'marksAfter' },
          ]}
        />
      </SectionCard>
    </div>
  );
}
