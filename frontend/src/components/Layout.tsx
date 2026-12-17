import { Component, useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import {
  ChartNoAxesCombined, History, Info, Layers, LayoutDashboard, Moon, RefreshCw, ScanLine, Sun,
} from 'lucide-react';
import { Button } from './ui/button';

const pages = [
  { id: 'resumen', name: 'Resumen', icon: LayoutDashboard },
  { id: 'clasificador', name: 'Clasificador', icon: ScanLine },
  { id: 'explorador', name: 'Explorar categorías', icon: Layers },
  { id: 'laboratorio', name: 'Laboratorio', icon: ChartNoAxesCombined },
  { id: 'historial', name: 'Historial', icon: History },
] as const;

export type Page = typeof pages[number]['id'];

export function currentPage(): Page {
  return pages.find(item => '#/' + item.id === location.hash)?.id ?? 'resumen';
}

interface BoundaryProps {
  fallback: ReactNode;
  children: ReactNode;
}

export class ErrorBoundary extends Component<BoundaryProps, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function initialTheme() {
  try {
    return localStorage.getItem('eurosat-theme') === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

function ThemeButton() {
  const [theme, setTheme] = useState(initialTheme);
  const dark = theme === 'dark';
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', dark);
    root.classList.toggle('light', !dark);
    document.querySelector('meta[name="theme-color"]')?.setAttribute(
      'content', getComputedStyle(root).getPropertyValue('--bg').trim()
    );
  }, [dark]);

  function changeTheme() {
    const next = dark ? 'light' : 'dark';
    setTheme(next);
    try {
      localStorage.setItem('eurosat-theme', next);
    } catch {
      // El tema de la sesión sigue disponible con el almacenamiento bloqueado.
    }
  }

  return (
    <Button
      variant="ghost" size="icon" onClick={changeTheme}
      aria-label="Cambiar tema" title={dark ? 'Usar tema claro' : 'Usar tema oscuro'}
    >
      {dark ? <Sun size={19} aria-hidden="true" /> : <Moon size={19} aria-hidden="true" />}
    </Button>
  );
}

function Brand() {
  return (
    <a className="brand" href="#/resumen">
      <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" aria-hidden="true">
        <circle cx="24" cy="24" r="15.5" strokeWidth="2.4" />
        <ellipse cx="24" cy="24" rx="7.5" ry="15.5" transform="rotate(33 24 24)" strokeWidth="1.5" />
        <path d="M8.5 24a15.5 15.5 0 0 0 28 8.8M11 16l26 16" strokeWidth="1.5" />
        <ellipse cx="24" cy="24" rx="25" ry="6.5" transform="rotate(-32 24 24)" strokeWidth="2.4" />
        <circle cx="43" cy="9" r="3.7" stroke="var(--panel)" strokeWidth="1.5" fill="currentColor" />
      </svg>
      <span>EuroSAT<span className="wordmark">Observatorio</span></span>
    </a>
  );
}

interface Props {
  page: Page;
  motorId?: string;
  checking: boolean;
  checkedAt?: Date;
  onRefresh: () => void;
  children: ReactNode;
}

export function Layout({ page, motorId, checking, checkedAt, onRefresh, children }: Props) {
  const title = pages.find(item => item.id === page)!.name;
  const status = checking ? 'Comprobando motor…'
    : motorId ? 'Motor ' + motorId + ' conectado' : 'Motor no disponible';

  useEffect(() => {
    document.title = title + ' · EuroSAT | Observatorio';
  }, [title]);

  return (
    <div className="shell">
      <a
        href="#contenido" className="skip-link primary"
        onClick={event => {
          event.preventDefault();
          document.getElementById('contenido')?.focus();
        }}
      >
        Saltar al contenido
      </a>
      <header className="masthead">
        <div className="frame topbar">
          <Brand />
          <nav aria-label="Principal">
            {pages.map(item => (
              <a
                key={item.id} href={'#/' + item.id} aria-label={item.name}
                aria-current={page === item.id ? 'page' : undefined}
              >
                <item.icon size={17} aria-hidden="true" />
                {item.id === 'explorador' ? 'Explorar' : item.name}
              </a>
            ))}
          </nav>
          <div className="system-controls flex items-center">
            <div className="engine" data-state={checking ? 'checking' : motorId ? 'ready' : 'error'}>
              <span role="status"><i aria-hidden="true" />{status}</span>
              {checkedAt && (
                <time dateTime={checkedAt.toISOString()} title={checkedAt.toLocaleString('es')}>
                  Último éxito · {checkedAt.toLocaleTimeString('es', { hour12: false })}
                </time>
              )}
            </div>
            <Button
              variant="ghost" size="icon" onClick={checking ? undefined : onRefresh} aria-disabled={checking}
              aria-label="Comprobar motor" title="Comprobar motor"
            >
              <RefreshCw size={16} className={checking ? 'spin' : ''} aria-hidden="true" />
            </Button>
            <ThemeButton />
          </div>
        </div>
      </header>
      <main id="contenido" tabIndex={-1} className="frame">{children}</main>
      <footer className="frame site-footer flex flex-wrap items-center justify-between gap-3">
        <span className="flex items-center gap-2">
          <Info size={15} aria-hidden="true" />
          Puntuaciones sin calibrar · Sin validación geográfica externa
        </span>
        <span>UNA Puno · Redes Neuronales · 2026</span>
      </footer>
    </div>
  );
}
