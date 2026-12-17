import { lazy, Suspense, useEffect, useEffectEvent, useLayoutEffect, useState } from 'react';
import { AlertCircle, LoaderCircle } from 'lucide-react';
import { getExamples, getMetrics, getModel } from './api/client';
import { currentPage, ErrorBoundary, Layout, type Page } from './components/Layout';
import { Button } from './components/ui/button';
import { useBatch } from './features/batch/useBatch';
import { useClassifier } from './features/classifier/useClassifier';
import { useHistory } from './features/history/useHistory';
import { useResource } from './hooks/useResource';
import { HomePage } from './pages/HomePage';

const ClassifierPage = lazy(() => import('./pages/ClassifierPage').then(m => ({ default: m.ClassifierPage })));
const GalleryPage = lazy(() => import('./pages/GalleryPage').then(m => ({ default: m.GalleryPage })));
const HistoryPage = lazy(() => import('./pages/HistoryPage').then(m => ({ default: m.HistoryPage })));
const LaboratoryPage = lazy(() => import('./pages/LaboratoryPage').then(m => ({ default: m.LaboratoryPage })));

async function checkMotor() {
  const model = await getModel();
  return { model, checkedAt: new Date() };
}

// Dentro de Suspense para que el título exista incluso al cargar una ruta por primera vez.
function RouteFocus({ page }: { page: Page }) {
  useLayoutEffect(() => {
    const heading = document.querySelector('main h1');
    if (heading instanceof HTMLElement) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
  }, [page]);
  return null;
}

export function App() {
  const [page, setPage] = useState(currentPage);
  const [navigated, setNavigated] = useState(false);
  const motor = useResource(checkMotor, null);
  const experiments = useResource(getMetrics, []);
  const gallery = useResource(getExamples, []);
  const records = useHistory();
  const classifier = useClassifier(records.refresh);
  const batch = useBatch(records.refresh);

  const onHashChange = useEffectEvent(() => {
    const next = currentPage();
    if (location.hash !== '#/' + next) history.replaceState(null, '', '#/' + next);
    if (next === page) return;
    if (page === 'clasificador') classifier.leave();
    setNavigated(true);
    setPage(next);
  });

  useEffect(() => {
    function syncPage() { onHashChange(); }
    syncPage();
    window.addEventListener('hashchange', syncPage);
    return () => window.removeEventListener('hashchange', syncPage);
  }, []);

  const sources = [
    { name: 'modelo', resource: motor },
    { name: 'métricas', resource: experiments },
    { name: 'ejemplos', resource: gallery },
    { name: 'historial', resource: records },
  ];
  const model = motor.error ? null : motor.data?.model ?? null;

  return (
    <Layout
      page={page} motorId={model?.model_id} checking={motor.loading}
      checkedAt={motor.data?.checkedAt} onRefresh={motor.refresh}
    >
      {sources.map(({ name, resource }) => resource.error && (
        <div role="alert" className="error flex flex-wrap items-center gap-3" key={name}>
          <AlertCircle size={18} aria-hidden="true" />
          <span className="min-w-0 grow">
            {name === 'historial' && classifier.result && page === 'clasificador' && 'Predicción guardada. '}
            No se pudo actualizar {name}. {resource.error}
          </span>
          <Button variant="outline" onClick={resource.refresh}>Actualizar {name}</Button>
        </div>
      ))}
      <ErrorBoundary key={page} fallback={
        <div className="panel heading" role="alert">
          <h1>No se pudo cargar esta vista</h1>
          <p>Puedes seguir navegando por las demás secciones. Si recargas la página, perderás la selección y la opción de reintentar el lote actual.</p>
        </div>
      }>
        <Suspense fallback={
          <div className="empty" role="status"><LoaderCircle className="spin" aria-hidden="true" />Cargando vista…</div>
        }>
          {page === 'resumen' && (
            <HomePage
              model={model} metrics={experiments.data} examples={gallery.data}
              loadingExamples={gallery.loading} loadingMetrics={experiments.loading}
            />
          )}
          {page === 'clasificador' && (
            <ClassifierPage classifier={classifier} batch={batch} examples={gallery.data} />
          )}
          {page === 'explorador' && (
            <GalleryPage
              examples={gallery.data} loading={gallery.loading}
              openExample={example => {
                location.hash = '/clasificador';
                void classifier.openExample(example);
              }}
            />
          )}
          {page === 'laboratorio' && (
            <LaboratoryPage model={model} metrics={experiments.data} loading={experiments.loading} />
          )}
          {page === 'historial' && <HistoryPage records={records} />}
          {navigated && <RouteFocus page={page} />}
        </Suspense>
      </ErrorBoundary>
    </Layout>
  );
}
