import {
  Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer,
  Scatter, ScatterChart, Tooltip, XAxis, YAxis,
} from 'recharts';
import type { Epoch, Interval } from '../../api/experimentContracts';
import type { CurveMetric } from './Diagnostics';
import { decimal } from './shared';

const axis = {
  tickLine: false, axisLine: false, stroke: 'var(--muted)', fontSize: 12,
  tickFormatter: (value: number) => String(value).replace('.', ','),
};
const unit = { type: 'number' as const, domain: [0, 1], ticks: [0, .25, .5, .75, 1] };
const grid = { stroke: 'var(--border)', strokeDasharray: '4 4' };
const margin = { right: 14, left: 0, top: 14, bottom: 0 };

export function CurveChart({ rows, metric, label, train, validation }: {
  rows: Epoch[]; metric: CurveMetric; label: string; train: boolean; validation: boolean;
}) {
  const points = rows.map(row => ({
    epoch: row.epoch,
    train: metric === 'f1_macro' ? null : row[`train_${metric}`],
    val: row[`val_${metric}`],
  }));
  return (
    <div className="metric-chart">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={margin} accessibilityLayer aria-label={label + ' por época. Usa las flechas o consulta la tabla.'}>
          <CartesianGrid {...grid} vertical={false} />
          <XAxis {...axis} dataKey="epoch" type="number" domain={['dataMin', 'dataMax']} ticks={rows.map(row => row.epoch)} />
          <YAxis {...axis} width={44} {...(metric === 'loss' ? {} : unit)} />
          <Tooltip isAnimationActive={false} content={({ active, payload }) => {
            const point = payload?.[0]?.payload;
            if (!active || !point) return null;
            return (
              <div className="chart-tip" role="status">
                <strong>Época {point.epoch}</strong>
                {train && <p>Entrenamiento {decimal(point.train)}</p>}
                {validation && <p>Validación {decimal(point.val)}</p>}
              </div>
            );
          }} />
          {train && <Line dataKey="train" name="Entrenamiento" stroke="var(--accent)" strokeWidth={2}
            isAnimationActive={false} dot={{ r: 3, fill: 'var(--accent)' }} />}
          {validation && <Line dataKey="val" name="Validación" stroke="var(--chart-validation)" strokeWidth={2}
            strokeDasharray="5 4" isAnimationActive={false} dot={{ r: 3, fill: 'var(--panel)' }} />}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function BinTip({ row }: { row?: Interval }) {
  if (!row) return null;
  return (
    <div className="chart-tip" role="status">
      <strong>Intervalo {row.bin} · {row.count} muestras</strong>
      <p>Softmax {decimal(row.confidence, 4)}</p>
      <p>Exactitud {decimal(row.accuracy, 4)}</p>
    </div>
  );
}

export function CalibrationPlots({ intervals }: { intervals: Interval[] }) {
  return (
    <div className="exp-plots mt-5">
      <figure>
        <h3>Fiabilidad</h3>
        <div className="metric-chart">
          <ResponsiveContainer width="100%" height="100%">
            <ScatterChart margin={margin} accessibilityLayer aria-label="Softmax media y exactitud por intervalo">
              <CartesianGrid {...grid} />
              <XAxis {...axis} {...unit} dataKey="confidence" name="Softmax media" />
              <YAxis {...axis} {...unit} width={40} dataKey="accuracy" name="Exactitud" />
              <ReferenceLine segment={[{ x: 0, y: 0 }, { x: 1, y: 1 }]} stroke="var(--muted)" strokeDasharray="5 4" />
              <Tooltip isAnimationActive={false} content={({ active, payload }) =>
                active ? <BinTip row={payload?.[0]?.payload} /> : null} />
              <Scatter data={intervals.filter(row => row.count > 0)} fill="var(--accent)" isAnimationActive={false} />
            </ScatterChart>
          </ResponsiveContainer>
        </div>
        <figcaption className="muted">X · Softmax media &nbsp; Y · Exactitud. La diagonal indica igualdad.</figcaption>
      </figure>
      <figure>
        <h3>Frecuencia por intervalo</h3>
        <div className="metric-chart">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={intervals} margin={margin} accessibilityLayer aria-label="Número de muestras por intervalo">
              <CartesianGrid {...grid} vertical={false} />
              <XAxis {...axis} dataKey="bin" />
              <YAxis {...axis} width={46} allowDecimals={false} />
              <Tooltip isAnimationActive={false} cursor={{ fill: 'var(--soft)' }} content={({ active, payload }) =>
                active ? <BinTip row={payload?.[0]?.payload} /> : null} />
              <Bar dataKey="count" name="Muestras" fill="var(--accent)" isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
        <figcaption className="muted">X · ID del intervalo &nbsp; Y · Número de muestras.</figcaption>
      </figure>
    </div>
  );
}
