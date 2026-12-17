import { Download } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { download, exportJSON } from '../../utils/exports';
import type { Images } from './images';

interface Props {
  images: Images;
  overlay: string;
  opacity: number;
}

export function Downloads({ images: { data, map }, overlay, opacity }: Props) {
  const prefix = 'gradcam-' + data.target_id + '-';

  function exportMap() {
    // Seleccionar explícitamente los campos públicos, también en los objetos anidados.
    const { model_id, seed, best_epoch, run_id, experiment_id, checkpoint_sha256 } = data.provenance;
    exportJSON(prefix + 'datos.json', {
      schema_version: data.schema_version, analysis_id: data.analysis_id, created: data.created,
      origin: data.origin, input_sha256: data.input_sha256, pixel_sha256: data.pixel_sha256,
      provenance: { model_id, seed, best_epoch, run_id, experiment_id, checkpoint_sha256 },
      scores: data.scores.map(s => ({ class_id: s.class_id, class: s.class, label: s.label, score: s.score })),
      winner_id: data.winner_id, target_id: data.target_id, method: data.method, layer: data.layer,
      native_shape: data.native_shape, shape: data.shape, normalization: data.normalization,
      constant: data.constant, values: data.values, opacity: opacity / 100,
    });
  }

  return (
    <div>
      <h3>Exportar explicación</h3>
      <p className="muted">PNG completos de 64 × 64 px. El JSON incluye la matriz, las huellas y los datos del análisis.</p>
      <div className="cam-downloads">
        <Button variant="outline" onClick={() => download(prefix + 'mapa.png', map)}>
          <Download size={16} aria-hidden />Mapa PNG
        </Button>
        <Button variant="outline" onClick={() => download(prefix + 'superposicion.png', overlay)}>
          <Download size={16} aria-hidden />Superposición PNG
        </Button>
        <Button variant="outline" onClick={exportMap}>
          <Download size={16} aria-hidden />Datos JSON
        </Button>
      </div>
    </div>
  );
}
