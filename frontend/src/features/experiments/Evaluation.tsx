import { useCallback, useState } from 'react';
import type { Partition, Run } from '../../api/experimentContracts';
import { getConfusion } from '../../api/experiments';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../components/ui/tabs';
import { Curves, Calibration } from './Diagnostics';
import { Matrix } from './Matrix';
import { ReadState, partitionLabel } from './shared';
import { useExperimentData } from './useExperimentData';

interface Props {
  id: string;
  version: string;
  run: Run;
  split: Partition;
  n: number;
  labels?: string[];
}

export function Evaluation({ id, version, run, split, n, labels }: Props) {
  const [visitedCurves, setVisitedCurves] = useState(false);
  const accuracy = run[split].accuracy;
  const read = useCallback((signal: AbortSignal) => getConfusion(id, version, n, accuracy, signal),
    [id, version, n, accuracy]);
  const result = useExperimentData(read);
  const status = <ReadState {...result} name="la evaluación" hint="Los resultados agregados siguen disponibles." />;
  return (
    <Tabs defaultValue="matrix" className="exp-stack"
      onValueChange={value => { if (value === 'curves') setVisitedCurves(true); }}>
      <div className="exp-navigation">
        <TabsList aria-label="Detalle de la ejecución">
          <TabsTrigger value="matrix">Matriz y errores</TabsTrigger>
          <TabsTrigger value="curves">Curvas</TabsTrigger>
          <TabsTrigger value="calibration">Calibración</TabsTrigger>
        </TabsList>
        <p className="muted">{run.model_id} · Semilla {run.seed} · {partitionLabel[split]}</p>
      </div>
      <TabsContent value="matrix" forceMount className="data-[state=inactive]:hidden">
        {!result.data ? status : labels?.length !== 10
          ? <p role="alert" className="error">Faltan las etiquetas de las clases. Vuelve a comprobar el motor.</p>
          : <Matrix key={id} id={id} version={version} labels={labels} matrix={result.data} split={split} />}
      </TabsContent>
      <TabsContent value="curves" forceMount={visitedCurves || undefined} className="data-[state=inactive]:hidden">
        <Curves run={run} version={version} />
      </TabsContent>
      <TabsContent value="calibration">
        {!result.data ? status : <Calibration intervals={result.data.calibration} metrics={run[split]} split={split} />}
      </TabsContent>
    </Tabs>
  );
}
