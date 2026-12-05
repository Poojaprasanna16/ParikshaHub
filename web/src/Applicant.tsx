import { useEffect, useState, type FormEvent } from 'react';
import { AdmitCard } from './AdmitCard';
import { request } from './api';
import { useAction } from './useAction';

interface Me {
  applicationNo: string;
  name: string;
  feeStatus: 'unpaid' | 'paid' | 'waived';
  districtPreferences: number[];
  needsGroundFloor: boolean;
  needsScribe: boolean;
}

const FEE = { unpaid: 'Not paid', paid: 'Paid (₹500)', waived: 'Waived' };
const fields = (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
};

export function Applicant() {
  const [token, setToken] = useState(() => sessionStorage.getItem('applicant') ?? '');
  const signedIn = (value: string) => {
    sessionStorage.setItem('applicant', value);
    setToken(value);
  };
  return token ? <Status token={token} signOut={() => signedIn('')} /> : <SignInOrApply done={signedIn} />;
}

function SignInOrApply({ done }: { done: (token: string) => void }) {
  const signIn = useAction();
  const apply = useAction();

  return (
    <>
      <section>
        <h2>Sign in</h2>
        <form
          onSubmit={(e) => {
            const body = fields(e);
            signIn.act(async () => done((await request('/application/sessions', { body })).token));
          }}
        >
          <label>Application number<input name="applicationNo" placeholder="SSRB0000001" required /></label>
          <label>Password<input name="password" type="password" required /></label>
          <button disabled={signIn.busy}>Sign in</button>
          {signIn.error && <p className="error">{signIn.error}</p>}
        </form>
      </section>

      <section>
        <h2>New application</h2>
        <form
          onSubmit={(e) => {
            const f = fields(e);
            apply.act(async () => {
              const created = await request('/application/applications', {
                body: {
                  identityNumber: f.identityNumber,
                  name: f.name,
                  dateOfBirth: f.dateOfBirth,
                  phone: f.phone,
                  password: f.password,
                  category: f.category,
                  districtPreferences: [f.d1, f.d2, f.d3].map(Number),
                  needsGroundFloor: f.needsGroundFloor === 'on',
                  needsScribe: f.needsScribe === 'on',
                },
              });
              alert(`Your application number is ${created.applicationNo}. Note it down to sign in again.`);
              done(created.token);
            });
          }}
        >
          <label>Name<input name="name" required /></label>
          <label>Identity number (any made-up value)<input name="identityNumber" minLength={6} required /></label>
          <label>Date of birth<input name="dateOfBirth" type="date" required /></label>
          <label>Phone (10 digits)<input name="phone" pattern="[0-9]{10}" required /></label>
          <label>Password (at least 8 characters)<input name="password" type="password" minLength={8} required /></label>
          <label>
            Category (SC, ST and PWD pay no fee)
            <select name="category">{['GEN', 'OBC', 'SC', 'ST', 'PWD'].map((c) => <option key={c}>{c}</option>)}</select>
          </label>
          <div className="row">
            {[1, 2, 3].map((n) => (
              <label key={n}>District choice {n}<input name={`d${n}`} type="number" min={1} max={30} defaultValue={n} required /></label>
            ))}
          </div>
          <label><input name="needsGroundFloor" type="checkbox" />I need a ground-floor seat</label>
          <label><input name="needsScribe" type="checkbox" />I need a scribe</label>
          <button disabled={apply.busy}>Apply</button>
          {apply.error && <p className="error">{apply.error}</p>}
        </form>
      </section>
    </>
  );
}

function Status({ token, signOut }: { token: string; signOut: () => void }) {
  const [me, setMe] = useState<Me>();
  const [message, setMessage] = useState('');
  const { busy, error, act } = useAction();
  const load = () => act(async () => setMe(await request<Me>('/application/applications/me', { token })));

  useEffect(() => {
    load();
  }, [token]);

  return (
    <>
    <section>
      <h2>Your application</h2>
      {me && (
        <dl>
          <dt>Number</dt><dd>{me.applicationNo}</dd>
          <dt>Name</dt><dd>{me.name}</dd>
          <dt>Fee</dt><dd>{FEE[me.feeStatus]}</dd>
          <dt>District choices</dt><dd>{me.districtPreferences.join(', ')}</dd>
          <dt>Ground floor</dt><dd>{me.needsGroundFloor ? 'Yes' : 'No'}</dd>
          <dt>Scribe</dt><dd>{me.needsScribe ? 'Yes' : 'No'}</dd>
        </dl>
      )}
      <div className="row">
        {me?.feeStatus === 'unpaid' && (
          <button
            disabled={busy}
            onClick={() =>
              act(async () => {
                const { outcome } = await request('/application/applications/me/pay', { token, method: 'POST' });
                setMessage(
                  outcome === 'pending'
                    ? 'The bank has not answered yet. Do not worry: you will not be charged twice. Check again shortly.'
                    : outcome === 'failed'
                      ? 'Payment failed. You can try again.'
                      : 'Payment received.',
                );
                setMe(await request<Me>('/application/applications/me', { token }));
              })
            }
          >
            Pay ₹500
          </button>
        )}
        <button disabled={busy} onClick={load}>Refresh</button>
        <button onClick={signOut}>Sign out</button>
      </div>
      {message && <p>{message}</p>}
      {error && <p className="error">{error}</p>}
      <p className="note">Results will appear here once that part is built.</p>
    </section>
    <AdmitCard token={token} />
    </>
  );
}
