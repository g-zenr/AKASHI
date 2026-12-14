import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { AnalyticsData } from '../api/types';

export default function AnalyticsChart({ data }: { data: AnalyticsData['tasks']['byDay'] }) {
  return (
    <>
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable region must be keyboard-focusable */}
      <div role="region" aria-label="Tasks per day chart, scrollable" tabIndex={0} className="overflow-x-auto">
        <div role="img" aria-label="Bar chart of tasks created and completed per day. The table below contains the same numbers.">
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={data} margin={{ top: 8, right: 16, bottom: 8, left: 0 }}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="date" tickFormatter={(v: string) => v.slice(5)} />
              <YAxis allowDecimals={false} />
              <Tooltip />
              <Legend />
              <Bar dataKey="created" name="Created" fill="#b45309" />
              <Bar dataKey="completed" name="Completed" fill="#059669" />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </>
  );
}
