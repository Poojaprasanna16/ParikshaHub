import { useState, type FormEvent } from 'react';
import { request } from './api';
import { useAction } from './useAction';

export function Admin() {
  const [token, setToken] = useState(() => sessionStorage.getItem('admin') ?? '');
  const signIn = useAction();
  const signedIn = (value: string) => {
    sessionStorage.setItem('admin', value);
    setToken(value);
  };

  if (!token) {
    return (
      <section>
        <h2>Staff sign in</h2>
        <form
          onSubmit={(e: FormEvent<HTMLFormElement>) => {
            e.preventDefault();
            const body = Object.fromEntries(new FormData(e.currentTarget));
            signIn.act(async () => signedIn((await request('/application/admin/sessions', { body })).token));
          }}
        >
          <label>Username<input name="username" defaultValue="admin" required /></label>
          <label>Password<input name="password" type="password" required /></label>
          <button disabled={signIn.busy}>Sign in</button>
          {signIn.error && <p className="error">{signIn.error}</p>}
        </form>
      </section>
    );
  }
  return (
    <>
      <Allocation token={token} />
      <Lookup token={token} />
      <button onClick={() => signedIn('')}>Sign out</button>
    </>
  );
}

function Allocation({ token }: { token: string }) {
  const [cohort, setCohort] = useState('load-demo');
  const [size, setSize] = useState(5000);
  const [run, setRun] = useState<{ id: string; status: string; error?: string }>();
  const [report, setReport] = useState<any>();
  const [message, setMessage] = useState('');
  const { busy, error, act } = useAction();
  const call = <T = any,>(path: string, body?: unknown, method?: string) =>
    request<T>(`/examops/admin${path}`, { token, body, method });

  const createDemo = () =>
    act(async () => {
      await call(`/cohorts/${cohort}/synthetic`, { seed: 1, from: 0, count: size });
      setMessage(`${size} demo applicants are ready in "${cohort}".`);
    });

  const allocate = () =>
    act(async () => {
      setReport(undefined);
      setMessage('');
      const { runId } = await call('/allocation/runs', { cohort });
      for (;;) {
        const state = await call(`/allocation/runs/${runId}`);
        setRun(state);
        if (state.status !== 'queued') break;
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      setReport(await call(`/allocation/runs/${runId}/verify`));
    });

  return (
    <section>
      <h2>Seat allocation</h2>
      <label>
        Which applicants
        <select value={cohort} onChange={(e) => setCohort(e.target.value)}>
          <option value="load-demo">Demo applicants (generated)</option>
          <option value="live">Real applications from this site</option>
        </select>
      </label>
      {cohort === 'load-demo' && (
        <div className="row">
          <label>How many<input type="number" min={1} max={100000} value={size} onChange={(e) => setSize(Number(e.target.value))} /></label>
          <button disabled={busy} onClick={createDemo}>Create demo applicants</button>
        </div>
      )}
      <button disabled={busy} onClick={allocate}>{busy ? 'Working…' : 'Run allocation'}</button>
      {message && <p>{message}</p>}
      {error && <p className="error">{error}</p>}
      {run && <p className="note">Run {run.id}: {run.status} {run.error}</p>}
      {report && run?.status === 'done' && (
        <>
          <dl>
            <dt>Seated</dt><dd>{report.assigned}</dd>
            <dt>Without a seat</dt><dd>{report.unseated}</dd>
            <dt>Overfilled centre shifts</dt><dd>{report.overfilled}</dd>
            <dt>Ground-floor needs unmet</dt><dd>{report.accessibilityUnmet}</dd>
            <dt>Got choice 1 / 2 / 3 / other</dt>
            <dd>{[1, 2, 3, 0].map((r) => report.byPreference[r] ?? 0).join(' / ')}</dd>
            <dt>Fingerprint</dt><dd>{report.fingerprint}</dd>
          </dl>
          <button
            disabled={busy}
            onClick={() => {
              if (!confirm('Make this the official seating? It cannot be replaced.')) return;
              act(async () => {
                await call(`/allocation/runs/${run.id}/commit`, undefined, 'POST');
                setMessage('This run is now the official seating.');
              });
            }}
          >
            Make official
          </button>
        </>
      )}
    </section>
  );
}

function Lookup({ token }: { token: string }) {
  const [found, setFound] = useState<any>();
  const { busy, error, act } = useAction();
  return (
    <section>
      <h2>Find an application</h2>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const no = String(new FormData(e.currentTarget).get('no')).trim();
          setFound(undefined);
          act(async () => setFound(await request(`/application/admin/applications/${encodeURIComponent(no)}`, { token })));
        }}
      >
        <label>Application number<input name="no" placeholder="SSRB0000001" required /></label>
        <button disabled={busy}>Look up</button>
      </form>
      {error && <p className="error">{error}</p>}
      {found && (
        <dl>
          <dt>Fee</dt><dd>{found.feeStatus}</dd>
          <dt>Payment orders</dt><dd>{found.orders.map((o: any) => o.status).join(', ') || 'none'}</dd>
          <dt>Refunds</dt><dd>{found.refunds.length}</dd>
          <dt>Confirmation events</dt><dd>{found.confirmationEvents}</dd>
        </dl>
      )}
    </section>
  );
}
