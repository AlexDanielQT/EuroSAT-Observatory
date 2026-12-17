import { Download } from 'lucide-react';
import { Button } from './ui/button';
import type { Result } from '../api/contracts';
import { exportResults } from '../utils/exports';

export function ExportCsvButton({ name, rows }: { name: string; rows: Result[] }) {
  return (
    <Button variant="outline" disabled={!rows.length} onClick={() => exportResults(name, rows)}>
      <Download size={16} aria-hidden /> Exportar CSV ({rows.length})
    </Button>
  );
}
