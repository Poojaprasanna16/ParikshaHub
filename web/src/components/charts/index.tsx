// Recharts wrappers. Colours come from theme.css.
import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Empty } from '../ui';

const COLOURS = ['var(--color-primary)', 'var(--color-gold)', 'var(--color-success)', 'var(--color-navy)', 'var(--color-sky)', 'var(--color-danger)'];

export interface Slice {
  name: string;
  value: number;
}

export function DonutChart({ data, height = 260 }: { data: Slice[]; height?: number }) {
  if (!data.some((d) => d.value > 0)) return <Empty description="No data yet" />;
  return (
    <ResponsiveContainer width="100%" height={height}>
      <PieChart>
        <Pie data={data} dataKey="value" nameKey="name" innerRadius="55%" outerRadius="80%" paddingAngle={2}>
          {data.map((d, i) => (
            <Cell key={d.name} fill={COLOURS[i % COLOURS.length]} />
          ))}
        </Pie>
        <Tooltip />
        <Legend />
      </PieChart>
    </ResponsiveContainer>
  );
}

export function BarsChart({
  data,
  x,
  series,
  height = 280,
}: {
  data: object[];
  x: string;
  series: { key: string; label: string }[];
  height?: number;
}) {
  if (!data.length) return <Empty description="No data yet" />;
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ left: -8, right: 8 }}>
        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-border)" />
        <XAxis dataKey={x} tickLine={false} fontSize={12} />
        <YAxis tickLine={false} axisLine={false} fontSize={12} />
        <Tooltip />
        {series.length > 1 && <Legend />}
        {series.map((s, i) => (
          <Bar key={s.key} dataKey={s.key} name={s.label} fill={COLOURS[i % COLOURS.length]} radius={[4, 4, 0, 0]} maxBarSize={48} />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}
