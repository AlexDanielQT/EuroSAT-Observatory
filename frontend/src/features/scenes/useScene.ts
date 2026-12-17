import { useEffect, useSyncExternalStore } from 'react';
import { ExpiredScene, prepare, snapshot } from './api';
import type { Mode, SceneJob, ScenePreview } from './types';

interface Session {
  mode: Mode;
  preview: ScenePreview | null;
  job: SceneJob | null;
  key?: string;
  busy?: 'preparing' | 'starting' | 'cancelling';
  error?: string;
  expired?: boolean;
}

// Una sola sesión en memoria entre pestañas y rutas. No escribir imágenes ni claves en storage.
let session: Session = { mode: 'local', preview: null, job: null };
const listeners = new Set<() => void>();
function subscribe(update: () => void) {
  listeners.add(update);
  return () => { listeners.delete(update); };
}

function set(next: Session) {
  session = next;
  listeners.forEach(update => update());
}

let current: AbortController | undefined;
function replace(preview: ScenePreview | null, mode = session.mode) {
  current?.abort();
  set({ mode, preview, job: null });
}

const message = (error: unknown) => error instanceof TypeError
  ? 'Se perdió la conexión con el servicio local.'
  : error instanceof Error ? error.message : 'No se pudo completar la operación.';

async function load(file?: File, mask?: File) {
  replace(null, file ? 'local' : 'example');
  const controller = current = new AbortController();
  set({ ...session, busy: 'preparing' });
  try {
    const preview = await prepare(controller.signal, file, mask);
    if (!controller.signal.aborted) set({ ...session, busy: undefined, preview });
  } catch (error) {
    if (!controller.signal.aborted) set({ ...session, busy: undefined, error: message(error) });
  }
}

function commit(job: SceneJob) {
  if (session.job && job.revision < session.job.revision) return;
  set({ ...session, job, busy: undefined, error: undefined });
}

async function submit() {
  const { preview, job, busy } = session;
  if (!preview || busy || (job && job.status !== 'running')) return;
  current?.abort();
  const controller = current = new AbortController();
  const key = session.key ?? crypto.randomUUID();
  set({ ...session, key, busy: job ? 'cancelling' : 'starting', error: undefined });
  try {
    const next = await snapshot(preview, controller.signal, job ? { id: job.job_id, cancel: true } : { key });
    if (!controller.signal.aborted) commit(next);
  } catch (error) {
    if (!controller.signal.aborted) {
      set({ ...session, busy: undefined, expired: error instanceof ExpiredScene, error: message(error) });
    }
  }
}

export function useScene() {
  const state = useSyncExternalStore(subscribe, () => session);
  const { job, busy, preview } = state;
  const running = !state.expired && job?.status === 'running';
  const id = job?.job_id;

  useEffect(() => {
    if (busy || !running || !id || !preview) return;
    let delay = 1000;
    let timer: number;
    const controller = current = new AbortController();
    const { signal } = controller;
    async function poll(id: string, preview: ScenePreview) {
      try {
        const result = await snapshot(preview, signal, { id });
        if (signal.aborted) return;
        commit(result);
        delay = 1000;
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof ExpiredScene) {
          set({ ...session, expired: true, error: message(error) });
          return;
        }
        delay = Math.min(10000, 2 * delay);
        set({ ...session, error: message(error) + ' Se reintentará la consulta.' });
      }
      if (session.job?.status === 'running') timer = window.setTimeout(poll, delay, id, preview);
    }
    timer = window.setTimeout(poll, delay, id, preview);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [busy, running, id, preview]);

  return { ...state, running, locked: running || !!busy, load, replace, submit };
}
