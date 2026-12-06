import { FileImageOutlined, FileTextOutlined, KeyOutlined, ScanOutlined, SortAscendingOutlined } from '@ant-design/icons';
import { useState } from 'react';
import { BarsChart } from '../../components/charts';
import {
  Alert,
  Button,
  DataTable,
  Flex,
  Input,
  InputNumber,
  Modal,
  PageHeader,
  Popconfirm,
  SectionCard,
  Select,
  StatCards,
  StatusTag,
  Steps,
  Switch,
} from '../../components/ui';
import { useAction, useLoad } from '../../lib/hooks';
import { examLabel, labelText } from '../../lib/labels';
import { can } from '../../lib/session';
import { randomKey, reviseKey, staff, type Key } from './data';

const BLOCKERS: Record<string, string> = {
  notUploaded: 'files still to arrive from hubs',
  notRead: 'images waiting to be read',
  corrupt: 'corrupt images',
  conflicts: 'conflicting images',
  awaitingReview: 'sheets waiting for a person',
  unscored: 'sheets waiting to be scored',
};

/** Marks grouped into bands of ten for the chart. */
function histogram(marks: { normalised: number }[]) {
  const bands = new Map<number, number>();
  for (const m of marks) {
    const band = Math.floor(m.normalised / 10) * 10;
    bands.set(band, (bands.get(band) ?? 0) + 1);
  }
  return [...bands].sort((a, b) => a[0] - b[0]).map(([from, value]) => ({ band: `${from} to ${from + 10}`, value }));
}

export function Exams() {
  const [examId, setExamId] = useState('demo-exam');
  const [count, setCount] = useState(90);
  const [faulty, setFaulty] = useState(true);
  const [reviewing, setReviewing] = useState<string>();
  const [answers, setAnswers] = useState('');
  const { busy, act } = useAction();

  const exams = useLoad(() => staff<any[]>('/evaluation/admin/exams'), [], 5000);
  const state = useLoad(
    async () => {
      const [summary, review, marks] = await Promise.all([
        staff(`/evaluation/admin/exams/${examId}/summary`),
        can('sheets.manage') ? staff(`/evaluation/admin/exams/${examId}/review`) : { sheets: [], problemImages: [] },
        staff<any[]>(`/evaluation/admin/exams/${examId}/marks`),
      ]);
      return { summary, review, marks };
    },
    [examId],
    3000,
  );
  const s = state.data?.summary;
  const sheetWork = can('sheets.manage');
  const published = Boolean(s?.publishAt);
  const waiting = s ? Object.entries(s.blockers as Record<string, number>).filter(([, n]) => n > 0) : [];
  const step = !s?.sheets ? 0 : !s.keyVersion ? 1 : s.keyKind !== 'final' ? 2 : !published ? 3 : 4;

  const after = async (fn: () => Promise<unknown>, success: string) =>
    act(async () => {
      await fn();
      await Promise.all([state.reload(), exams.reload()]);
    }, success);

  const scan = () =>
    after(async () => {
      const candidates = examId === 'live' ? await staff('/examops/admin/allocation/roster') : [];
      if (examId === 'live' && !candidates.length) throw new Error('Make a seating of real applications official first');
      const seed = Math.floor(Math.random() * 1e6);
      await staff('/hub/_sim/upload', {
        examId,
        hubId: 'hub-demo',
        batchId: `b-${seed}`,
        seed,
        count,
        candidates,
        smudged: faulty && count > 1 ? [0] : [],
        corrupt: faulty && count > 2 ? [1] : [],
      });
    }, 'Sheets uploaded by the demo hub');

  const publishKey = (kind: 'provisional' | 'final') =>
    after(async () => {
      let shifts: Key;
      if (kind === 'provisional') shifts = randomKey();
      else shifts = reviseKey((await staff(`/evaluation/admin/exams/${examId}/key`)).shifts);
      await staff(`/evaluation/admin/exams/${examId}/keys`, { kind, shifts });
    }, `${kind === 'final' ? 'Revised final' : 'Provisional'} key published, scoring started`);

  const options = [...new Set([examId, 'demo-exam', 'live', ...(exams.data ?? []).map((e) => e.id)])];

  return (
    <div className="stack">
      <PageHeader
        title="Scanning and marks"
        subtitle={sheetWork ? 'Upload sheets, publish keys and resolve problems.' : 'Check the marks, then publish them.'}
        extra={
          <Flex gap={8} wrap>
            <Select
              showSearch
              value={examId}
              onChange={setExamId}
              style={{ width: 280 }}
              options={options.map((id) => ({ value: id, label: labelText(examLabel(id)) }))}
            />
            {/* A published exam is closed, so a new practice run needs a new one. */}
            {sheetWork && <Button onClick={() => setExamId(`demo-${Date.now().toString(36)}`)}>New demo exam</Button>}
          </Flex>
        }
      />
      <SectionCard>
        <Steps current={step} items={['Scan sheets', 'Provisional key', 'Final key', 'Publish marks'].map((title) => ({ title }))} />
      </SectionCard>

      <SectionCard title="Actions">
        <Flex gap={12} wrap align="center">
          {sheetWork && (
            <>
          <span className="muted">Generated sheets</span>
          <InputNumber min={0} max={5000} value={count} onChange={(n) => setCount(n ?? 0)} />
          <Switch checked={faulty} onChange={setFaulty} checkedChildren="with faults" unCheckedChildren="clean" />
          <Button icon={<ScanOutlined />} loading={busy} onClick={scan}>
            Scan sheets
          </Button>
          <Button icon={<KeyOutlined />} disabled={published || !s?.sheets} loading={busy} onClick={() => publishKey('provisional')}>
            Provisional key
          </Button>
          <Button icon={<KeyOutlined />} disabled={published || !s?.keyVersion} loading={busy} onClick={() => publishKey('final')}>
            Revised final key
          </Button>
            </>
          )}
          {can('results.publish') && (
          <Popconfirm
            title="Publish marks now?"
            description="Candidates can see them immediately. No further key can be published."
            onConfirm={() => after(() => staff(`/evaluation/admin/exams/${examId}/publication`, { at: new Date().toISOString() }), 'Marks published')}
          >
            <Button type="primary" disabled={published || s?.keyKind !== 'final' || waiting.length > 0}>
              Publish marks
            </Button>
          </Popconfirm>
          )}
        </Flex>
      </SectionCard>

      {published && <Alert type="success" showIcon title={`Marks published on ${new Date(s.publishAt).toLocaleString()}`} />}
      {waiting.length > 0 && (
        <Alert type="warning" showIcon title="Normalisation is waiting" description={waiting.map(([k, n]) => `${n} ${BLOCKERS[k] ?? k}`).join(', ')} />
      )}

      {s && (
        <StatCards
          items={[
            { label: 'Images received', value: `${s.images} of ${s.filesListed}`, icon: <FileImageOutlined /> },
            { label: 'Sheets read', value: s.sheets, icon: <FileTextOutlined />, tone: 'success' },
            { label: 'Answer key', value: s.keyVersion ? `v${s.keyVersion} ${s.keyKind}` : 'none', icon: <KeyOutlined />, tone: 'warning' },
            { label: 'Normalisation', value: s.normalisationVersion ? `v${s.normalisationVersion}` : 'none', icon: <SortAscendingOutlined />, tone: 'navy' },
          ]}
        />
      )}

      {sheetWork && (
      <SectionCard title="Needs a person">
        <DataTable
          rowKey="key"
          pagination={{ pageSize: 5 }}
          empty="Nothing waiting"
          dataSource={[
            ...(state.data?.review.sheets ?? []).map((r: any) => ({ key: r.applicationNo, who: r.applicationNo, problem: 'unreadable' })),
            ...(state.data?.review.problemImages ?? []).map((r: any) => ({
              key: r.sha256,
              who: r.applicationNo ?? r.sha256.slice(0, 12),
              problem: r.status,
              sha256: r.sha256,
            })),
          ]}
          columns={[
            { title: 'Sheet', dataIndex: 'who' },
            { title: 'Problem', dataIndex: 'problem', render: (p) => <StatusTag value={p} /> },
            {
              title: 'Action',
              render: (_: unknown, row: any) =>
                row.sha256 ? (
                  <Popconfirm
                    title="Set this image aside? The hub should scan the sheet again."
                    onConfirm={() => after(() => staff(`/evaluation/admin/exams/${examId}/images/${row.sha256}/dismiss`, { note: 'dismissed by staff' }), 'Dismissed')}
                  >
                    <Button size="small">Dismiss</Button>
                  </Popconfirm>
                ) : (
                  <Button
                    size="small"
                    onClick={() => {
                      setReviewing(row.who);
                      setAnswers('-'.repeat(150));
                    }}
                  >
                    Enter answers
                  </Button>
                ),
            },
          ]}
        />
      </SectionCard>
      )}

      <SectionCard title="Spread of normalised marks">
        <BarsChart data={histogram(state.data?.marks ?? [])} x="band" series={[{ key: 'value', label: 'Candidates' }]} />
      </SectionCard>
      <SectionCard title="Marks, with what produced each one">
        <DataTable
          rowKey="applicationNo"
          pagination={{ pageSize: 10, showSizeChanger: false }}
          dataSource={state.data?.marks ?? []}
          empty="Marks appear after a key is published and nothing is waiting"
          columns={[
            { title: 'Candidate', dataIndex: 'applicationNo' },
            { title: 'Raw', dataIndex: 'raw', sorter: (a: any, b: any) => a.raw - b.raw },
            { title: 'Normalised', dataIndex: 'normalised', sorter: (a: any, b: any) => a.normalised - b.normalised },
            { title: 'Key', dataIndex: 'keyVersion', render: (n) => `v${n}` },
            { title: 'Normalisation', dataIndex: 'normalisationVersion', render: (n) => `v${n}` },
            { title: 'Sheet image', dataIndex: 'imageSha256', render: (h: string) => <span className="mono">{h.slice(0, 12)}</span> },
          ]}
        />
      </SectionCard>

      <Modal
        title={`Answers for ${reviewing}`}
        open={Boolean(reviewing)}
        okText="Save"
        confirmLoading={busy}
        okButtonProps={{ disabled: !/^[ABCD*-]{150}$/.test(answers) }}
        onCancel={() => setReviewing(undefined)}
        onOk={() =>
          after(async () => {
            await staff(`/evaluation/admin/exams/${examId}/review/${reviewing}`, { answers });
            setReviewing(undefined);
          }, 'Sheet reviewed')
        }
      >
        <p className="muted">150 characters, one per question: A, B, C, D, - for blank, * for more than one.</p>
        <Input.TextArea rows={5} className="mono" value={answers} maxLength={150} showCount onChange={(e) => setAnswers(e.target.value.toUpperCase())} />
      </Modal>
    </div>
  );
}
