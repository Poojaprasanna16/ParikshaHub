// Plain names for the technical IDs of test and demo data.
export interface Label {
  /** What a person should read. */
  name: string;
  /** Short code that tells two similar rows apart. */
  code?: string;
  /** Made by a test or the demo, not a real applicant or exam. */
  test: boolean;
}

/** An applicant group, as stored by seat allocation. */
export function groupLabel(id: string): Label {
  if (id === 'live') return { name: 'Real applications', test: false };
  if (id === 'load-demo') return { name: 'Demo group (generated)', test: true };
  const cards = /^load-cards-(.+)$/.exec(id);
  if (cards) return { name: 'Admit card test', code: cards[1], test: true };
  const allocation = /^load-\d+-(\d+)$/.exec(id);
  if (allocation) return { name: `Large allocation test (${Number(allocation[1]).toLocaleString('en-IN')} people)`, test: true };
  return { name: 'Test group', code: id.replace(/^load-/, ''), test: true };
}

/** An exam, as stored by the scanning service. */
export function examLabel(id: string): Label {
  if (id === 'live') return { name: 'Real exam (live)', test: false };
  if (id === 'demo-exam') return { name: 'Practice exam', test: true };
  const demo = /^demo-(.+)$/.exec(id);
  if (demo) return { name: 'Practice exam', code: demo[1], test: true };
  const upload = /^load-up-(.+)$/.exec(id);
  if (upload) return { name: 'Upload test', code: upload[1], test: true };
  const key = /^load-key-(.+)$/.exec(id);
  if (key) return { name: 'Revised key test', code: key[1], test: true };
  return { name: 'Test exam', code: id.replace(/^load-/, ''), test: true };
}

export const labelText = ({ name, code }: Label) => (code ? `${name} · ${code}` : name);
