import { CheckCircleOutlined, CloseCircleOutlined, LineChartOutlined, TrophyOutlined } from '@ant-design/icons';
import { BarsChart } from '../../components/charts';
import { Alert, DataTable, PageHeader, Result as Notice, SectionCard, Spin, StatCards } from '../../components/ui';
import { useLoad } from '../../lib/hooks';
import { getMarks, getResult } from './data';
import { when } from '../../lib/settings';

export function Result() {
  // The result and rank come from the results service. The question-by-question detail comes from the
  // scoring service, and is simply left out if that is stopped.
  const result = useLoad(getResult, [], 5000);
  const detail = useLoad(() => getMarks().catch(() => undefined), [], 15000);
  const data = detail.data;
  if (!result.data) return result.error ? <Alert type="error" title={result.error} /> : <Spin />;

  const current = result.data.current;
  const latest = data?.marks?.at(-1);
  if (!result.data.published || !current) {
    return (
      <SectionCard>
        <Notice
          status="info"
          title={result.data.published ? 'No marks are recorded for you' : 'Marks are not published yet'}
          subTitle="Nobody can see marks before the announced time."
        />
      </SectionCard>
    );
  }

  const changes = (data?.changes ?? []).flatMap((c) => c.questions.map((q) => ({ ...q, versions: `${c.fromKeyVersion} to ${c.toKeyVersion}` })));
  return (
    <div className="stack">
      <PageHeader title="My result" subtitle={`${result.data.applicationNo}, shift ${current.shift}. Revision ${current.revision}, answer key version ${current.keyVersion}, normalisation version ${current.normalisationVersion}.`} />
      {current.revision > 1 && <Alert type="warning" showIcon title={`This result was revised: ${current.reason}`} />}
      <StatCards
        items={[
          { label: 'Rank', value: current.rank, icon: <TrophyOutlined />, tone: 'navy' },
          { label: 'Normalised marks', value: current.normalised, icon: <LineChartOutlined /> },
          { label: 'Correct', value: current.correct, icon: <CheckCircleOutlined />, tone: 'success' },
          { label: 'Wrong', value: current.wrong, icon: <CloseCircleOutlined />, tone: 'danger' },
        ]}
      />
      <SectionCard title="Every published revision of your result">
        <DataTable
          rowKey="revision"
          dataSource={result.data.history ?? []}
          pagination={false}
          columns={[
            { title: 'Revision', dataIndex: 'revision' },
            { title: 'Published', dataIndex: 'publishedAt', render: (t: string) => when(t) },
            { title: 'Reason', dataIndex: 'reason' },
            { title: 'Rank', dataIndex: 'rank' },
            { title: 'Normalised', dataIndex: 'normalised' },
          ]}
        />
      </SectionCard>
      {data && latest && (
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
      )}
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
