import { useState } from 'react';
import { Admin } from './Admin';
import { Applicant } from './Applicant';

export function App() {
  const [view, setView] = useState<'applicant' | 'admin'>('applicant');
  return (
    <main>
      <h1>ParikshaHub</h1>
      <p className="note">Saptagiri State Recruitment Board (fictional). Demo system: do not enter real personal data.</p>
      <nav>
        <button aria-current={view === 'applicant' ? 'page' : undefined} onClick={() => setView('applicant')}>
          Applicant
        </button>
        <button aria-current={view === 'admin' ? 'page' : undefined} onClick={() => setView('admin')}>
          Exam staff
        </button>
      </nav>
      {view === 'applicant' ? <Applicant /> : <Admin />}
    </main>
  );
}
