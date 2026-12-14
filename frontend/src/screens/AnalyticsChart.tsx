import { Bar, BarChart, CartesianGrid, Legend, Tooltip, XAxis, YAxis } from 'recharts';
import type { AnalyticsData } from '../api/types';

export default function AnalyticsChart({ data }: { data: AnalyticsData['tasks']['byDay'] }) {
  return (
    <div role="img" aria-label="Bar chart of tasks created and completed per day. The table below contains the same numbers." className="overflow-x-auto">
      <BarChart width={680} height={260} data={data} margin={{ top: 8, right: 16, bottom: 8, left: 0 }}>
        <CartesianGrid strokeDasharray="3 3" />
        <XAxis dataKey="date" tickFormatter={(v: string) => v.slice(5)} />
        <YAxis allowDecimals={false} />
        <Tooltip />
        <Legend />
        <Bar dataKey="created" name="Created" fill="#b45309" />
        <Bar dataKey="completed" name="Completed" fill="#059669" />
      </BarChart>
    </div>
  );
}
