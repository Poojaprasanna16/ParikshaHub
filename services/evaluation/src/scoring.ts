// The marking rules, as pure functions. The key is data, not code.
// Correct +1, wrong -0.25, blank 0. A dropped question gives everyone +1.
// A question with several correct answers accepts any of them.

export interface Question {
  accept: string[];
  dropped?: boolean;
}
export type ShiftKeys = Record<'1' | '2' | '3', Question[]>;

/** Marks for one question, in quarter marks so no rounding error can creep in. */
export function quarterMarks(answer: string, q: Question): number {
  if (q.dropped) return 4;
  if (answer === '-') return 0;
  return q.accept.includes(answer) ? 4 : -1;
}

export function score(answers: string, key: Question[]) {
  let quarters = 0;
  let correct = 0;
  let wrong = 0;
  key.forEach((q, i) => {
    const marks = quarterMarks(answers[i]!, q);
    quarters += marks;
    // Dropped questions give a mark but count as neither right nor wrong.
    if (!q.dropped && marks > 0) correct++;
    if (marks < 0) wrong++;
  });
  return { correct, wrong, raw: (quarters / 4).toFixed(2) };
}

export function explainChange(answers: string, before: Question[], after: Question[]) {
  return after.flatMap((q, i) => {
    const old = before[i]!;
    const was = quarterMarks(answers[i]!, old) / 4;
    const now = quarterMarks(answers[i]!, q) / 4;
    if (JSON.stringify(old) === JSON.stringify(q)) return [];
    const reason = q.dropped
      ? 'question dropped: everyone gets 1 mark'
      : `accepted answers changed from ${old.accept.join(' or ')} to ${q.accept.join(' or ')}`;
    return [{ question: i + 1, yourAnswer: answers[i]!, reason, marksBefore: was, marksAfter: now }];
  });
}
