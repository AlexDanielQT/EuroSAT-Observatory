import type { Cell, SceneJob, ScenePreview } from '../scenes/types';

export type Point = [number, number]; // longitud, latitud
export type Box = [number, number, number, number];
export type Area = { bbox: Box } | { lat:number; lon:number; width:number; height:number };
export interface Grid {
  epsg: number;
  bbox: Box;
  geographic_bbox: Box;
  width: number;
  height: number;
  pixel_size: number;
  patches: number;
  transform: number[];
  vertices: Point[][];
}
interface Item { id:string; datetime:string; cloud:number|null }
export interface Catalog { grid:Grid; ticket:string; items:Item[] }
export interface Acquisition extends ScenePreview {
  provider_png: string;
  data_mask: string;
  scl: string;
  metadata: Record<string, unknown> & {
    item: Item;
    grid: Grid;
    attribution: string;
    cloud_fraction: number;
    composition: boolean;
    time_range: {from:string; to:string};
    tiles: {shId:number|null; date:string; pixels:number}[];
  };
}

// Recorrido antihorario en longitud/latitud. No interpolar vértices en Web Mercator.
export function ring(grid:Grid, {row:r, col:c}: Pick<Cell,'row'|'col'>): Point[] {
  const v = grid.vertices;
  return [v[r][c], v[r+1][c], v[r+1][c+1], v[r][c+1], v[r][c]];
}

export function footprint({vertices:v}: Grid): Point[] {
  return [...v[0], ...v.slice(1,-1).map(row => row[row.length-1]),
    ...v[v.length-1].slice().reverse(), ...v.slice(1,-1).reverse().map(row => row[0])];
}

export function geoJSON(scene:Acquisition, job:SceneJob) {
  const { metadata } = scene;
  return {
    type:'FeatureCollection',
    name:'Clasificación exploratoria por parches de 64 × 64. Sin validación cartográfica.',
    source:metadata, provenance:job.provenance, revision:job.revision, status:job.status,
    features:job.cells.map(cell => ({
      type:'Feature', geometry:{ type:'Polygon', coordinates:[ring(metadata.grid, cell)] },
      properties:{ row:cell.row, col:cell.col, status:cell.status, reasons:cell.reasons,
        class_id:cell.scores[0]?.class_id ?? null, score:cell.scores[0]?.score ?? null,
        model_id:job.provenance.model_id, checkpoint_sha256:job.provenance.checkpoint_sha256,
        input_sha256:scene.input_sha256, pixel_sha256:cell.pixel_sha256,
        catalog_item_id:metadata.item.id, catalog_datetime:metadata.item.datetime,
        attribution:metadata.attribution, job_id:job.job_id, exploratory:true },
    })),
  };
}
