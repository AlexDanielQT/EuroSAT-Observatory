import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { Metric } from '../api/contracts';
import { percent } from '../utils/format';

export function MetricChart({ metrics }: { metrics: Metric[] }) {
  return (
    <div className="metric-chart">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={metrics} margin={{ top: 12, right: 2, bottom: 0, left: 0 }}
          barGap={3} barCategoryGap="16%" accessibilityLayer
          aria-label="F1 macro de validación y prueba por sistema. Usa las flechas o consulta la tabla."
        >
          <defs>
            <pattern id="validation-bars" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="6" height="6" fill="var(--chart-validation)" />
              <rect width="1.5" height="6" fill="var(--panel)" />
            </pattern>
          </defs>
          <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="4 4" />
          <XAxis
            dataKey="id" interval={0} stroke="var(--muted)" tickLine={false} axisLine={false}
            tickMargin={10} fontSize={12} fontFamily="var(--mono)"
          />
          <YAxis
            domain={[0, 1]} ticks={[0, .25, .5, .75, 1]} tickFormatter={value => value * 100 + '%'}
            width={42} stroke="var(--muted)" axisLine={false} tickLine={false} fontSize={12}
          />
          <Tooltip
            isAnimationActive={false} cursor={{ fill: 'var(--soft)' }}
            content={({ active, label }) => {
              const metric = metrics.find(item => item.id === label);
              if (!active || !metric) return null;
              return (
                <div className="chart-tip" role="status">
                  <strong>{metric.id} · {metric.name}</strong>
                  <p>Validación {percent(metric.val)}</p>
                  <p>Prueba {percent(metric.test)}</p>
                </div>
              );
            }}
          />
          <Bar dataKey="val" name="Validación" fill="url(#validation-bars)" maxBarSize={34} radius={[3, 3, 0, 0]} isAnimationActive={false} />
          <Bar dataKey="test" name="Prueba" fill="var(--accent)" maxBarSize={34} radius={[3, 3, 0, 0]} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
