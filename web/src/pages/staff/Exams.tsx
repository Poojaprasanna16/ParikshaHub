import { FileImageOutlined, FileTextOutlined, KeyOutlined, ScanOutlined, SortAscendingOutlined } from '@ant-design/icons';
import { useEffect, useRef, useState } from 'react';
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
  Progress,
  SectionCard,
  Select,
  StatCards,
  StatusTag,
  Steps,
  Switch,
  Tag,
} from '../../components/ui';
import { imageUrl } from '../../lib/api';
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

/** What each step does when clicked, and what to expect. Shown to staff and in the demo. */
const GUIDE = [
  {
    title: 'Scan sheets',
    does: 'The district scanning hub sends answer-sheet images to the system. Here a simulator makes the sheets: each has a candidate number, a shift and 150 random answers.',
    then: 'Each image is stored, then read by a worker. Readable sheets appear in "Sheets read". Smudged or damaged ones appear in "Needs a person".',
  },
  {
    title: 'Provisional key',
    does: 'Staff publish the first answer key (a random one here). Marking rule: right +1, wrong -0.25, blank 0.',
    then: 'Every sheet is scored against it in chunks by workers. Normalisation then evens out easy and hard shifts, but only once nothing is waiting.',
  },
  {
    title: 'Revised final key',
    does: 'Experts correct the key: here three answers change, one question gets a second accepted answer and one is dropped.',
    then: 'Every sheet is scored again. Old scores are kept, so you can open any sheet and see why its marks changed.',
  },
  {
    title: 'Publish marks',
    does: 'Marks, ranks and notices are released. No more keys can be published afterwards; a correction becomes a numbered revision.',
    then: 'The merit list goes to the results service, candidates see their rank on My result, and SMS, WhatsApp and department notices are sent.',
  },
];

interface Stage {
  label: string;
  done: number;
  of: number;
  hint: string;
}

function pipeline(s: any): Stage[] {
  return [
    { label: '1. Images received', done: s.images, of: s.filesListed, hint: 'files the hub promised and the system now holds' },
    { label: '2. Sheets read', done: s.sheets, of: s.images, hint: 'images turned into candidate and answers' },
    { label: '3. Sheets scored', done: s.scored, of: s.readable, hint: 'marked against the newest key' },
    { label: '4. Normalised', done: s.normalisationVersion > 0 && s.normalisedKeyVersion === s.keyVersion ? s.scored : 0, of: s.scored, hint: 'marks adjusted for shift difficulty' },
  ];
}

/** One sheet as the scanner read it, next to the key. Green right, red wrong, grey blank. */
function SheetGrid({ detail }: { detail: any }) {
  const cells = Array.from({ length: 150 }, (_, i) => {
    const answer: string = detail.answers?.[i] ?? '-';
    const q = detail.key?.[i];
    let tone = 'grey';
    if (q?.dropped) tone = 'blue';
    else if (answer === '*') tone = 'orange';
    else if (answer !== '-' && q) tone = q.accept.includes(answer) ? 'green' : 'red';
    return { n: i + 1, answer, accept: q?.accept?.join('/') ?? '', tone };
  });
  const colours: Record<string, string> = { green: '#d9f7be', red: '#ffccc7', grey: '#f0f0f0', blue: '#bae0ff', orange: '#ffe7ba' };
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(15, 1fr)', gap: 4 }}>
      {cells.map((c) => (
        <div key={c.n} title={`Question ${c.n}: answered ${c.answer}${c.accept ? `, key ${c.accept}` : ''}`} style={{ background: colours[c.tone], borderRadius: 4, padding: '2px 0', textAlign: 'center', fontSize: 12, lineHeight: 1.2 }}>
          <div className="muted" style={{ fontSize: 9 }}>{c.n}</div>
          <strong>{c.answer}</strong>
          <div className="muted" style={{ fontSize: 9 }}>{c.accept || ' '}</div>
        </div>
      ))}
    </div>
  );
}

const W = 16;
const H = 600;
const CELL = 4;

/** What the machine could read from a stored scan: the answers, and which questions it was unsure about (a half-dark bubble). */
async function machineReading(examId: string, sha256: string) {
  const bytes = new Uint8Array(await (await fetch(await imageUrl(`/evaluation/admin/exams/${examId}/images/${sha256}/file`, 'staff'))).arrayBuffer());
  const header = /^P5\n# sheet (\S+) ([123])\n(\d+) (\d+)\n255\n/.exec(new TextDecoder('latin1').decode(bytes.subarray(0, 100)));
  if (!header) return undefined;
  const pixels = bytes.subarray(header[0].length);
  let answers = '';
  const unsure: number[] = [];
  for (let q = 0; q < 150; q++) {
    const marked: string[] = [];
    for (let o = 0; o < 4; o++) {
      let total = 0;
      for (let y = 0; y < CELL; y++) for (let x = 0; x < CELL; x++) total += pixels[(q * CELL + y) * W + o * CELL + x] ?? 240;
      const dark = total / (CELL * CELL);
      if (dark < 80) marked.push('ABCD'[o]!);
      else if (dark < 180 && !unsure.includes(q + 1)) unsure.push(q + 1);
    }
    answers += marked.length === 0 ? '-' : marked.length === 1 ? marked[0] : '*';
  }
  return { answers, unsure };
}

/** Draws a stored scan so staff can see what is wrong with it. 150 questions in 5 columns of 30; each bubble is a square. */
function ScanViewer({ examId, sha256 }: { examId: string; sha256: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [facts, setFacts] = useState<string[]>(['Loading the file...']);
  useEffect(() => {
    let alive = true;
    (async () => {
      const bytes = new Uint8Array(await (await fetch(await imageUrl(`/evaluation/admin/exams/${examId}/images/${sha256}/file`, 'staff'))).arrayBuffer());
      if (!alive || !canvas.current) return;
      const text = new TextDecoder('latin1').decode(bytes.subarray(0, 100));
      const header = /^P5\n# sheet (\S+) ([123])\n(\d+) (\d+)\n255\n/.exec(text);
      if (!header || Number(header[3]) !== W || Number(header[4]) !== H) {
        setFacts([`The file is ${bytes.length} bytes and does not start with a valid sheet header, so no candidate number can be read. It was damaged on the way, or it is not a sheet.`]);
        return;
      }
      const pixels = bytes.subarray(header[0].length);
      const missing = W * H - pixels.length;
      const info = [`Candidate printed on the sheet: ${header[1]}, shift ${header[2]}.`, `File size: ${bytes.length} bytes. A complete sheet has ${header[0].length + W * H}.`];
      if (missing > 0) {
        const lastQuestion = Math.floor(pixels.length / (W * CELL));
        info.push(`The file is cut short by ${missing} bytes: it stops at question ${lastQuestion} of 150. Everything after that is missing (shown with red stripes).`);
      }
      const scale = 6;
      const perColumn = 30;
      const colW = W * scale + 14;
      const ctx = canvas.current.getContext('2d')!;
      canvas.current.width = colW * 5;
      canvas.current.height = perColumn * CELL * scale + 16;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.current.width, canvas.current.height);
      let unsure = 0;
      for (let q = 0; q < 150; q++) {
        const col = Math.floor(q / perColumn);
        const row = q % perColumn;
        for (let o = 0; o < 4; o++) {
          let total = 0;
          let known = true;
          for (let y = 0; y < CELL; y++) for (let x = 0; x < CELL; x++) {
            const at = (q * CELL + y) * W + o * CELL + x;
            if (at >= pixels.length) known = false;
            else total += pixels[at]!;
          }
          const gx = col * colW + o * CELL * scale / 1 + 4;
          const gy = row * CELL * scale + 8;
          if (!known) {
            ctx.fillStyle = '#ffccc7';
            ctx.fillRect(gx, gy, CELL * scale - 2, CELL * scale - 2);
            continue;
          }
          const dark = total / (CELL * CELL);
          ctx.fillStyle = `rgb(${dark},${dark},${dark})`;
          ctx.fillRect(gx, gy, CELL * scale - 2, CELL * scale - 2);
          if (dark >= 80 && dark < 180) {
            unsure++;
            ctx.strokeStyle = '#fa8c16';
            ctx.lineWidth = 2;
            ctx.strokeRect(gx - 1, gy - 1, CELL * scale, CELL * scale);
            info.push(`Question ${q + 1}, option ${'ABCD'[o]}: the bubble is only half dark, so the machine cannot tell if it was meant as an answer (circled in orange).`);
          }
        }
        if (row === 0) {
          ctx.fillStyle = '#888';
          ctx.font = '10px sans-serif';
          ctx.fillText(`Q${q + 1}-${q + perColumn}`, col * colW + 4, 8);
        }
      }
      if (missing <= 0 && unsure === 0) info.push('Nothing wrong was found in this file.');
      setFacts(info);
    })().catch((e) => alive && setFacts([`Could not load the file: ${e.message}`]));
    return () => {
      alive = false;
    };
  }, [examId, sha256]);
  return (
    <div className="stack">
      <p className="muted">Black squares are filled bubbles. Each row of four squares is one question, options A, B, C, D from left to right. Questions run down the page in five columns.</p>
      <canvas ref={canvas} style={{ maxWidth: '100%', border: '1px solid #d9d9d9' }} />
      <ul>
        {facts.map((f) => (
          <li key={f}>{f}</li>
        ))}
      </ul>
    </div>
  );
}

/** The pop-up for one sheet, in plain words: what was marked, what the key says, and why the marks are what they are. */
function SheetDetail({ d }: { d: any }) {
  const answers: string = d.answers ?? '';
  const keyed = (d.key ?? []) as { accept: string[]; dropped?: boolean }[];
  let right = 0, wrong = 0, blank = 0;
  keyed.forEach((q, i) => {
    const a = answers[i] ?? '-';
    if (q.dropped) return;
    if (a === '-') blank++;
    else if (q.accept.includes(a)) right++;
    else wrong++;
  });
  const changes = d.changes.flatMap((c: any) => c.questions.map((q: any) => ({ ...q, versions: `${c.fromKeyVersion} to ${c.toKeyVersion}` })));
  return (
    <div className="stack">
      {!d.answers ? (
        <Alert type="warning" showIcon title="The scanner could not read this sheet, so it has no answers yet. Use Enter answers under Needs a person." />
      ) : !d.keyVersion ? (
        <Alert type="info" showIcon title="No answer key has been published yet, so nothing is marked. Publish a provisional key first." />
      ) : (
        <Alert
          type="info"
          showIcon
          title={`With answer key version ${d.keyVersion}: ${right} right, ${wrong} wrong, ${blank} left blank.`}
          description={`Marks = ${right} right x 1, minus ${wrong} wrong x 0.25, blank counts 0. So ${right} - ${(wrong * 0.25).toFixed(2)} = ${(right - wrong * 0.25).toFixed(2)} (a dropped question gives everyone +1 on top).`}
        />
      )}
      {d.answers && (
        <>
          <p>
            <strong>The answer sheet.</strong> Each box is one question. Top: question number. <strong>Middle, bold: what the candidate marked.</strong> Bottom: the correct answer in the key.
          </p>
          <div>
            <Tag color="success">green: marked the right answer</Tag> <Tag color="error">red: wrong, loses 0.25</Tag> <Tag>grey: left blank, 0</Tag>{' '}
            <Tag color="blue">blue: question dropped, everyone gets +1</Tag> <Tag color="warning">orange: two bubbles filled, counted wrong</Tag>
          </div>
          <SheetGrid detail={d} />
        </>
      )}
      <div>
        <strong>Marks of this candidate, for each answer key.</strong> <span className="muted">The key can be revised, so there can be more than one row. Old rows are kept.</span>
      </div>
      <DataTable
        rowKey={(r: any) => `${r.keyVersion}-${r.normalisationVersion}`}
        pagination={false}
        size="small"
        dataSource={d.marks}
        empty="Not marked yet"
        columns={[
          { title: 'Answer key version', dataIndex: 'keyVersion' },
          { title: 'Right answers', dataIndex: 'correct' },
          { title: 'Wrong answers', dataIndex: 'wrong' },
          { title: 'Marks (right minus 0.25 per wrong)', dataIndex: 'raw' },
          { title: 'Final marks after shift adjustment', dataIndex: 'normalised', render: (v: number | null) => v ?? 'not yet: waits until every sheet is read and scored' },
        ]}
      />
      {changes.length > 0 && (
        <>
          <div>
            <strong>Why the marks changed when the key was revised.</strong> <span className="muted">Only questions where the key changed and this candidate is affected.</span>
          </div>
          <DataTable
            rowKey={(r: any) => `${r.versions}-${r.question}`}
            pagination={false}
            size="small"
            dataSource={changes}
            columns={[
              { title: 'Question number', dataIndex: 'question' },
              { title: 'Candidate marked', dataIndex: 'yourAnswer' },
              { title: 'What changed in the key', dataIndex: 'reason' },
              { title: 'Marks for this question before', dataIndex: 'marksBefore' },
              { title: 'Marks for this question now', dataIndex: 'marksAfter' },
            ]}
          />
        </>
      )}
    </div>
  );
}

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
  const [hint, setHint] = useState('');
  const [viewing, setViewing] = useState<string>();
  const [looking, setLooking] = useState<{ sha256: string; title: string }>();
  const [log, setLog] = useState<{ at: string; text: string }[]>([]);
  const note = (text: string) => setLog((l) => [{ at: new Date().toLocaleTimeString(), text }, ...l].slice(0, 8));
  const { busy, act } = useAction();

  const exams = useLoad(() => staff<any[]>('/evaluation/admin/exams'), [], 5000);
  const state = useLoad(
    async () => {
      const [summary, review, marks, sheetList] = await Promise.all([
        staff(`/evaluation/admin/exams/${examId}/summary`),
        can('sheets.manage') ? staff(`/evaluation/admin/exams/${examId}/review`) : { sheets: [], problemImages: [] },
        staff<any[]>(`/evaluation/admin/exams/${examId}/marks`),
        staff<any[]>(`/evaluation/admin/exams/${examId}/sheets`),
      ]);
      return { summary, review, marks, sheetList };
    },
    [examId],
    3000,
  );
  const detail = useLoad(() => (viewing ? staff(`/evaluation/admin/exams/${examId}/sheets/${viewing}`) : Promise.resolve(undefined)), [viewing, examId]);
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
      note(`Scan sheets: the hub sent ${count} sheets${faulty && count > 1 ? ` (one smudged${count > 2 ? ', one damaged' : ''} on purpose)` : ' (all clean)'}. Watch the progress bars: they are stored, read, then scored.`);
    }, 'Sheets uploaded by the demo hub');

  const publishKey = (kind: 'provisional' | 'final') =>
    after(async () => {
      let shifts: Key;
      if (kind === 'provisional') shifts = randomKey();
      else shifts = reviseKey((await staff(`/evaluation/admin/exams/${examId}/key`)).shifts);
      await staff(`/evaluation/admin/exams/${examId}/keys`, { kind, shifts });
      note(kind === 'final' ? 'Revised final key published: every sheet is being scored again. Open a sheet to see which answers changed.' : 'Provisional key published: every sheet read so far is being scored. Normalisation follows when nothing is waiting.');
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
      <SectionCard title="The four steps">
        <Steps
          current={step}
          direction="vertical"
          items={GUIDE.map((g, i) => ({
            title: g.title,
            description: (
              <div style={{ maxWidth: 780 }}>
                <div><strong>When you click:</strong> {g.does}</div>
                <div><strong>What happens next:</strong> {g.then}</div>
                {i === step && <Tag color="blue" style={{ marginTop: 6 }}>You are here: do this next</Tag>}
              </div>
            ),
          }))}
        />
      </SectionCard>

      <SectionCard title="Actions">
        <Flex gap={12} wrap align="center">
          {sheetWork && (
            <>
          <span className="muted" title="How many fake answer sheets the demo hub makes">Sheets to generate</span>
          <InputNumber min={0} max={5000} value={count} onChange={(n) => setCount(n ?? 0)} />
          <Switch checked={faulty} onChange={setFaulty} checkedChildren="with 2 bad sheets" unCheckedChildren="all clean" />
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

      {s && (
        <SectionCard title="Where the sheets are now (updates every 3 seconds)">
          {pipeline(s).map((st) => (
            <div key={st.label} style={{ marginBottom: 10 }}>
              <div>
                <strong>{st.label}</strong> <span className="muted">{st.done} of {st.of}: {st.hint}</span>
              </div>
              <Progress percent={st.of ? Math.round((st.done / st.of) * 100) : 0} size="small" />
            </div>
          ))}
        </SectionCard>
      )}

      {log.length > 0 && (
        <SectionCard title="What just happened">
          {log.map((l, i) => (
            <div key={`${l.at}-${i}`}>
              <span className="muted mono">{l.at}</span> {l.text}
            </div>
          ))}
        </SectionCard>
      )}

      {sheetWork && (
      <SectionCard title="Needs a person">
        <DataTable
          rowKey="key"
          pagination={{ pageSize: 5 }}
          empty="Nothing waiting"
          dataSource={[
            ...(state.data?.review.sheets ?? []).map((r: any) => ({
              key: r.applicationNo,
              who: r.applicationNo,
              problem: 'unreadable',
              file: r.imageSha256,
              explain: 'The scanner found a bubble it could not judge (smudged or half erased), so it did not guess. Look at the sheet, then type the answers in.',
            })),
            ...(state.data?.review.problemImages ?? []).map((r: any) => ({
              key: r.sha256,
              who: r.applicationNo ?? `file ${r.sha256.slice(0, 10)}`,
              problem: r.status,
              sha256: r.sha256,
              file: r.sha256,
              explain:
                r.status === 'corrupt'
                  ? `The file is damaged (${r.note ?? 'unknown damage'}). It cannot be read, and retrying will not fix it. Look at it, then dismiss it so the hub scans the sheet again.`
                  : `A second, different image arrived for ${r.applicationNo}. The system cannot know which is true. Look at it, then dismiss the wrong one.`,
            })),
          ]}
          columns={[
            { title: 'Sheet', dataIndex: 'who' },
            { title: 'Problem', dataIndex: 'problem', render: (p) => <StatusTag value={p} /> },
            { title: 'What is wrong, and what to do', dataIndex: 'explain' },
            {
              title: 'Action',
              render: (_: unknown, row: any) => (
                <Flex gap={8} wrap>
                  <Button size="small" onClick={() => setLooking({ sha256: row.file, title: `${row.who}: ${row.problem}` })}>
                    Look at file
                  </Button>
                  {row.sha256 ? (
                    <Popconfirm
                      title="Set this image aside? The hub should scan the sheet again."
                      onConfirm={() => after(() => staff(`/evaluation/admin/exams/${examId}/images/${row.sha256}/dismiss`, { note: 'dismissed by staff' }), 'Dismissed')}
                    >
                      <Button size="small">Dismiss</Button>
                    </Popconfirm>
                  ) : (
                    <Button
                      size="small"
                      type="primary"
                      onClick={async () => {
                        setReviewing(row.who);
                        setAnswers('-'.repeat(150));
                        setHint('Reading the scan...');
                        const read = await machineReading(examId, row.file).catch(() => undefined);
                        if (!read) return setHint('The scan could not be read, so type all 150 answers.');
                        setAnswers(read.answers);
                        setHint(
                          read.unsure.length
                            ? `Filled in from what the scanner read. It was unsure about question ${read.unsure.join(', ')}: check that one against the paper and fix it if needed.`
                            : 'Filled in from what the scanner read. Check it against the paper.',
                        );
                      }}
                    >
                      Enter answers
                    </Button>
                  )}
                </Flex>
              ),
            },
          ]}
        />
      </SectionCard>
      )}

      <SectionCard title="Sheets as read by the scanner (click View to see the answers against the key)">
        <DataTable
          rowKey="applicationNo"
          pagination={{ pageSize: 8, showSizeChanger: false }}
          dataSource={state.data?.sheetList ?? []}
          empty="No sheets read yet: click Scan sheets"
          columns={[
            { title: 'Candidate', dataIndex: 'applicationNo' },
            { title: 'Shift', dataIndex: 'shift' },
            { title: 'Read', dataIndex: 'readable', render: (r: boolean) => (r ? <Tag color="success">read</Tag> : <Tag color="warning">needs a person</Tag>) },
            { title: 'Correct', dataIndex: 'correct', render: (v: number | null) => v ?? '-' },
            { title: 'Wrong', dataIndex: 'wrong', render: (v: number | null) => v ?? '-' },
            { title: 'Marks before adjusting', dataIndex: 'raw', render: (v: number | null) => v ?? '-' },
            { title: 'Final marks', dataIndex: 'normalised', render: (v: number | null) => v ?? '-' },
            { title: '', render: (_: unknown, row: any) => <Button size="small" onClick={() => setViewing(row.applicationNo)}>View</Button> },
          ]}
        />
      </SectionCard>
      <SectionCard title="How the marks are spread">
        <BarsChart data={histogram(state.data?.marks ?? [])} x="band" series={[{ key: 'value', label: 'Candidates' }]} />
      </SectionCard>
      <SectionCard title="Marks">
        <DataTable
          rowKey="applicationNo"
          pagination={{ pageSize: 10, showSizeChanger: false }}
          dataSource={state.data?.marks ?? []}
          empty="Marks appear after a key is published and nothing is waiting"
          columns={[
            { title: 'Candidate', dataIndex: 'applicationNo' },
            { title: 'Marks before adjusting', dataIndex: 'raw', sorter: (a: any, b: any) => a.raw - b.raw },
            { title: 'Final marks', dataIndex: 'normalised', sorter: (a: any, b: any) => a.normalised - b.normalised },
          ]}
        />
      </SectionCard>

      <Modal title={looking?.title ?? 'File'} open={Boolean(looking)} width={720} footer={null} destroyOnClose onCancel={() => setLooking(undefined)}>
        {looking && <ScanViewer examId={examId} sha256={looking.sha256} />}
      </Modal>

      <Modal title={`Sheet ${viewing ?? ''}`} open={Boolean(viewing)} width={900} footer={null} onCancel={() => setViewing(undefined)}>
        {detail.data ? (
          <SheetDetail d={detail.data} />
        ) : (
          <p>Loading...</p>
        )}
      </Modal>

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
        <p className="muted">150 characters, one per question, no spaces: A, B, C, D, - for blank, * for two bubbles.</p>
        {hint && <Alert type="info" showIcon style={{ marginBottom: 8 }} title={hint} />}
        <Input.TextArea rows={5} className="mono" value={answers} maxLength={150} showCount onChange={(e) => setAnswers(e.target.value.toUpperCase())} />
      </Modal>
    </div>
  );
}
