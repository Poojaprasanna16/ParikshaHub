import { useEffect, useState } from 'react';
import { request } from './api';

/** Where the QR code on an admit card leads. No sign-in needed. */
export function Verify({ token }: { token: string }) {
  const [result, setResult] = useState<any>();
  const [error, setError] = useState('');

  useEffect(() => {
    request(`/examops/verify/${encodeURIComponent(token)}`)
      .then(setResult)
      .catch(() => setError('Could not check this card right now. Try again.'));
  }, [token]);

  return (
    <section>
      <h2>Admit card check</h2>
      {error && <p className="error">{error}</p>}
      {result && !result.valid && <p className="error">NOT VALID: {result.reason}</p>}
      {result?.valid && (
        <>
          <p><strong>VALID</strong></p>
          <dl>
            <dt>Application</dt><dd>{result.applicationNo}</dd>
            <dt>Name</dt><dd>{result.name}</dd>
            <dt>Centre</dt><dd>{result.centre}</dd>
            <dt>Shift</dt><dd>{result.shift}</dd>
            <dt>Card version</dt><dd>{result.version}</dd>
          </dl>
        </>
      )}
    </section>
  );
}
