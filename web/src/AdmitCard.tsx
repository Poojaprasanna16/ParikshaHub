import { useEffect, useState } from 'react';
import { request } from './api';
import { useAction } from './useAction';

interface Card {
  state: 'not-confirmed' | 'awaiting-allocation' | 'generating' | 'ready';
  version?: number;
  centre?: number;
  district?: number;
  shift?: string;
  seat?: number;
}

const WHERE = {
  'not-confirmed': 'Complete your fee payment first. If you just paid, refresh in a few seconds.',
  'awaiting-allocation': 'Your application is confirmed. Seats are not allocated yet.',
  generating: 'Your seat is fixed. Your admit card is being prepared: check back shortly.',
  ready: 'Your admit card is ready.',
};

export function AdmitCard({ token }: { token: string }) {
  const [card, setCard] = useState<Card>();
  const [message, setMessage] = useState('');
  const { busy, error, act } = useAction();
  const load = () => act(async () => setCard(await request<Card>('/examops/me/admit-card', { token })));

  useEffect(() => {
    load();
  }, [token]);

  // A plain link cannot send the sign-in token, so fetch the file and then open it.
  const download = () =>
    act(async () => {
      const res = await fetch('/api/examops/me/admit-card.pdf', { headers: { authorization: `Bearer ${token}` } });
      if (!res.ok) throw new Error('could not download the admit card');
      const link = document.createElement('a');
      link.href = URL.createObjectURL(await res.blob());
      link.download = 'admit-card.pdf';
      link.click();
      URL.revokeObjectURL(link.href);
    });

  const upload = (file: File) =>
    act(async () => {
      const res = await fetch('/api/examops/me/photo', {
        method: 'PUT',
        headers: { authorization: `Bearer ${token}`, 'content-type': file.type },
        body: file,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'upload failed (JPEG or PNG, up to 1 MB)');
      setMessage(data.cardReissued ? 'Photo saved. A new admit card is being prepared.' : 'Photo saved.');
      setCard(await request<Card>('/examops/me/admit-card', { token }));
    });

  return (
    <section>
      <h2>Admit card</h2>
      {card && <p>{WHERE[card.state]}</p>}
      {card?.centre && (
        <dl>
          <dt>Centre</dt><dd>{card.centre} (district {card.district})</dd>
          <dt>Shift</dt><dd>{card.shift}</dd>
          <dt>Seat</dt><dd>{card.seat}</dd>
          <dt>Card version</dt><dd>{card.version}</dd>
        </dl>
      )}
      <label>
        Photo (JPEG or PNG, up to 1 MB)
        <input type="file" accept="image/jpeg,image/png" disabled={busy} onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
      </label>
      <div className="row">
        <button disabled={busy || card?.state !== 'ready'} onClick={download}>Download admit card</button>
        <button disabled={busy} onClick={load}>Refresh</button>
      </div>
      {message && <p>{message}</p>}
      {error && <p className="error">{error}</p>}
    </section>
  );
}
