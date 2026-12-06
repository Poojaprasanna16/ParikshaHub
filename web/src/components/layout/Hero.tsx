import type { ReactNode } from 'react';
import { Brand } from './Brand';

/** The coloured half of the sign-in pages. */
export function Hero({ title, text, points, staff }: { title: string; text?: string; points: [ReactNode, string][]; staff?: boolean }) {
  return (
    <div className={`landing__hero ${staff ? 'landing__hero--staff' : ''}`}>
      <Brand light />
      <div>
        <h1>{title}</h1>
        {text && <p>{text}</p>}
      </div>
      <ul className="landing__steps">
        {points.map(([icon, label]) => (
          <li key={label}>
            {icon}
            {label}
          </li>
        ))}
      </ul>
    </div>
  );
}
