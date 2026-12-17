import { lazy, Suspense } from 'react';
import { Files, Grid2X2, Image } from 'lucide-react';
import type { Example } from '../api/contracts';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/tabs';
import { BatchPanel } from '../features/batch/BatchPanel';
import type { Batch } from '../features/batch/useBatch';
import { ExplanationLauncher } from '../features/classifier/ExplanationLauncher';
import { ImagePicker } from '../features/classifier/ImagePicker';
import { PredictionPanel } from '../features/classifier/PredictionPanel';
import type { Classifier } from '../features/classifier/useClassifier';

const ScenePanel = lazy(() => import('../features/scenes/ScenePanel'));

interface Props {
  examples: Example[];
  classifier: Classifier;
  batch: Batch;
}

export function ClassifierPage({ examples, classifier, batch }: Props) {
  return (
    <Tabs defaultValue="individual" className="classifier grid gap-(--gap)">
      <div className="panel-title">
        <div className="heading">
          <span className="eyebrow">Inferencia local · CPU FP32</span>
          <h1>Clasificador de imágenes</h1>
        </div>
        <TabsList aria-label="Modo de clasificación" className="flex-wrap max-[26rem]:[&_svg]:hidden">
          <TabsTrigger value="individual"><Image size={17} aria-hidden />Individual</TabsTrigger>
          <TabsTrigger value="batch"><Files size={17} aria-hidden />Lote</TabsTrigger>
          <TabsTrigger value="scene"><Grid2X2 size={17} aria-hidden />Escena</TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="individual">
        <div className="individual">
          <ImagePicker examples={examples} classifier={classifier} />
          <PredictionPanel classifier={classifier} />
        </div>
        {classifier.file && classifier.result?.provenance && classifier.result.scores.length === 10 && (
          <ExplanationLauncher key={classifier.preview} file={classifier.file} prediction={classifier.result} />
        )}
      </TabsContent>
      <TabsContent value="batch"><BatchPanel batch={batch} /></TabsContent>
      <TabsContent value="scene">
        <Suspense fallback={<p role="status">Cargando escenas…</p>}>
          <ScenePanel />
        </Suspense>
      </TabsContent>
    </Tabs>
  );
}
