import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/ui/button';
import { request } from '../../api/client';
import { sha256 } from '../../api/explanations';
import { verifyPreview } from '../scenes/api';
import { download, exportJSON } from '../../utils/exports';
import type { ScenePreview } from '../scenes/types';
import { RegionMap, places, type MapProps } from './RegionMap';
import { geoJSON, type Area, type Acquisition, type Catalog, type Grid } from './geometry';
import './geo.css';

interface Props extends MapProps {
  preview:ScenePreview|null;
  onPreview:(scene:ScenePreview|null)=>void;
}

const today = (days = 0) => new Date(Date.now() - days * 86400000).toISOString().slice(0,10);
const percent = (n:number) => (n * 100).toFixed(2) + ' %';
const cloud = (n:number|null) => n === null ? 'sin dato' : n.toFixed(1) + ' %';
const message = (e:unknown) => e instanceof Error ? e.message : 'No se pudo completar la operación.';
async function api<T>(path:string, signal:AbortSignal, data?:unknown):Promise<T> {
  const response = await request('/api/geo/' + path, {
    method:data ? 'POST':'GET', signal, headers:{'Content-Type':'application/json'},
    body:data ? JSON.stringify(data):undefined,
  });
  return response.json();
}

function AcquisitionInfo({scene,job}:{scene:Acquisition;job:Props['job']}) {
  const { metadata:m } = scene;
  return <div className="geo-source">
    <h3>Sentinel-2 L2A · referencia del catálogo {m.item.datetime}</h3>
    <p>{m.item.id} · {m.composition ? 'Composición de varias teselas' : 'Sin combinación de varias teselas'} · {m.attribution}</p>
    <p>Process selecciona por intervalo ({m.time_range.from} a {m.time_range.to}). El ID consultado no restringe las teselas.</p>
    <details><summary>Teselas que aportaron píxeles</summary>
      {m.tiles.filter(t=>t.pixels>0).map((t,i)=><p key={i}>{t.shId ?? 'Sin ID'} · {t.date} · {t.pixels} px</p>)}
      {!m.tiles.some(t=>t.pixels>0) && <p>Sin datos en la región.</p>}
    </details>
    <p>Nubosidad del producto {cloud(m.item.cloud)} · Nube detectada en la región / total de píxeles{' '}
      {m.tiles.some(t=>t.pixels>0) ? percent(m.cloud_fraction) : 'sin observaciones'}
      {' '}· Píxeles utilizables {percent(scene.usable_fraction)}</p>
    <p className="muted">SCL nativa a 20 m. Se excluye cada parche con algún píxel marcado por la máscara.</p>
    <div className="geo-actions">
      {[
        ['RGB original', 'rgb', scene.provider_png], ['Máscara de calidad','mascara',scene.mask],
        ['dataMask','dataMask',scene.data_mask], ['SCL','scl',scene.scl],
      ].map(([label,file,uri])=>uri && <Button key={file} variant="outline"
        onClick={()=>download('sentinel-' + file + '.png',uri)}>{label}</Button>)}
      <Button variant="outline" onClick={()=>exportJSON('sentinel-metadatos.json',{
        ...m, scene_id:scene.scene_id, input_sha256:scene.input_sha256, pixel_sha256:scene.pixel_sha256,
        usable_fraction:scene.usable_fraction,
      })}>Metadatos</Button>
      {job && <Button onClick={()=>exportJSON('parches-exploratorios.geojson', geoJSON(scene,job))}>Exportar GeoJSON</Button>}
    </div>
  </div>;
}

export default function GeoPanel({preview,onPreview,...map}:Props) {
  const scene = preview as Acquisition|null;
  const saved = scene?.metadata.search as {selection:Area;start:string;end:string;cloud:number}|undefined;
  const [area,setArea] = useState<Area>(saved?.selection ?? {lat:places[0].lat,lon:places[0].lon,width:512,height:512});
  const [search,setSearch] = useState({start:saved?.start ?? today(14), end:saved?.end ?? today(), cloud:saved?.cloud ?? 30});
  const [configured,setConfigured] = useState<boolean>();
  const [grid,setGrid] = useState<Grid|null>(scene?.metadata.grid ?? null);
  const [catalog,setCatalog] = useState<Catalog|null>(null);
  const [item,setItem] = useState('');
  const [busy,setBusy] = useState('');
  const [error,setError] = useState('');
  const current = useRef<AbortController|null>(null);

  useEffect(()=>{
    const controller = new AbortController();
    api<{configured:boolean}>('status',controller.signal).then(r=>setConfigured(r.configured))
      .catch(()=>{if (!controller.signal.aborted) setError('Servicio local no disponible.');});
    return ()=>{controller.abort();current.current?.abort();};
  },[]);

  useEffect(()=>{
    if (scene) return;
    const controller = new AbortController();
    const timer = window.setTimeout(()=>{
      api<Grid>('selection',controller.signal,area).then(g=>{
        if (!controller.signal.aborted) setGrid(g);
      }).catch(e=>{if (!controller.signal.aborted) setError(message(e));});
    },250);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[area,scene]);

  function reset(next?:Area) {
    current.current?.abort();
    setBusy('');setCatalog(null);setItem('');setError('');
    if (next) {setGrid(null);setArea(next);}
    if (preview) onPreview(null);
  }

  async function action(path:'catalog'|'acquire') {
    current.current?.abort();
    const controller = current.current = new AbortController();
    setBusy(path); setError('');
    try {
      if (path === 'catalog') {
        const result = await api<Catalog>(path,controller.signal,{selection:area,...search});
        if (controller.signal.aborted) return;
        setCatalog(result); setItem(result.items[0]?.id ?? ''); setGrid(result.grid);
      } else {
        const result = await api<Acquisition>(path,controller.signal,{ticket:catalog?.ticket,item_id:item});
        if (controller.signal.aborted) return;
        if (result.metadata.item.id !== item || result.width !== grid?.width || result.height !== grid.height ||
            result.metadata.grid.epsg !== grid.epsg || result.metadata.grid.bbox.some((x,i)=>x!==grid.bbox[i]))
          throw Error('La escena recibida no corresponde a la selección.');
        await verifyPreview(result);
        for (const [uri, hash] of [[result.provider_png, result.input_sha256],
          [result.data_mask, result.metadata.data_mask_sha256], [result.scl, result.metadata.scl_sha256],
          [result.mask, result.metadata.mask_sha256]] as const) {
          if (!uri?.startsWith('data:image/png;base64,') ||
            await sha256(await (await fetch(uri,{signal:controller.signal})).arrayBuffer()) !== hash)
            throw Error('La huella de la descarga no coincide.');
        }
        if (controller.signal.aborted) return;
        setGrid(result.metadata.grid); onPreview(result);
      }
    } catch(e) {
      if (!controller.signal.aborted) setError(message(e) + ' Puede continuar con una imagen local.');
    } finally { if (!controller.signal.aborted) setBusy(''); }
  }

  function locate({lat,lon}:typeof places[number]) {
    reset({lat,lon,width:512,height:512});
  }

  const disabled = map.disabled || !!busy;
  return <section className="panel geo-panel" aria-label="Selección geográfica">
    <div>
      <span className="eyebrow">Copernicus · Sentinel-2 L2A</span>
      <h3>Seleccionar región geográfica</h3>
      <p className="muted">OpenStreetMap sirve de referencia visual. Solo «Obtener imagen» solicita píxeles a Copernicus.</p>
    </div>
    {configured===false && <p role="status" className="geo-notice">Faltan credenciales de Copernicus. Puede explorar la cuadrícula, cargar una imagen local o probar el mosaico.</p>}
    <div className="geo-layout">
      <RegionMap {...map} grid={grid} disabled={disabled} locate={locate} rectangle={bbox=>reset({bbox})}/>
      <div className="geo-controls">
        <fieldset disabled={disabled}>
          <legend>Extensión en WGS84</legend>
          {'bbox' in area ? <>
            <p>Rectángulo trazado · {area.bbox.map(n=>n.toFixed(5)).join(', ')}</p>
            <Button variant="outline" onClick={()=>reset({lon:(area.bbox[0]+area.bbox[2])/2,
              lat:(area.bbox[1]+area.bbox[3])/2,width:512,height:512})}>Usar centro y dimensiones</Button>
          </> : <div className="geo-fields">
            {([['lat','Latitud'],['lon','Longitud'],['width','Ancho (px)'],['height','Alto (px)']] as const)
              .map(([key,label])=><label key={key}>{label}<input type="number" step="any" required
                value={Number.isNaN(area[key])?'':area[key]}
                onChange={e=>reset({...area,[key]:e.target.valueAsNumber})}/></label>)}
          </div>}
        </fieldset>
        {grid && <div className="geo-notice" aria-live="polite">
          <strong>{grid.width} × {grid.height} px · {grid.patches} parches</strong>
          <p>EPSG:{grid.epsg} · {grid.pixel_size} m/px · ajuste exterior a 64 px</p>
          <p>Límites UTM (m) · oeste, sur, este, norte</p>
          <p>{grid.bbox.map(n=>n.toFixed(2)).join(' · ')}</p>
        </div>}
        <fieldset disabled={disabled}>
          <legend>Adquisiciones · hasta 31 días UTC</legend>
          <div className="geo-fields">
            {(['start','end'] as const).map(k=><label key={k}>{k==='start'?'Desde':'Hasta'}
              <input type="date" value={search[k]} max={today()} onChange={e=>{
                reset();setSearch({...search,[k]:e.target.value});}}/></label>)}
          </div>
          <label>Nubosidad máxima del producto · {search.cloud} %
            <input type="range" min={0} max={100} value={search.cloud} onChange={e=>{
              reset();setSearch({...search,cloud:e.target.valueAsNumber});}}/></label>
          <Button variant="outline" disabled={!configured || !grid || !search.start || !search.end || !!scene}
            onClick={()=>action('catalog')}>Consultar disponibilidad</Button>
          {catalog && (catalog.items.length===0 ? <p role="status">Sin adquisiciones para estos filtros.</p> : <>
            <label>Adquisición ({catalog.items.length} de hasta 50)
              <select value={item} onChange={e=>{if(preview) onPreview(null);setItem(e.target.value);}}>
                {catalog.items.map(i=><option key={i.id} value={i.id}>{i.datetime} · {cloud(i.cloud)} · {i.id}</option>)}
              </select></label>
            <p className="muted">{item}</p>
            <Button disabled={!item || !!scene} onClick={()=>action('acquire')}>Obtener imagen</Button>
          </>)}
        </fieldset>
      </div>
    </div>
    {busy && <p role="status">{busy==='catalog'?'Consultando adquisiciones…':'Obteniendo RGB y máscaras…'}</p>}
    {error && <p role="alert">{error}</p>}
    {scene && <>
      <AcquisitionInfo scene={scene} job={map.job} />
      <Button variant="outline" disabled={disabled} onClick={()=>reset()}>Descartar escena y volver a consultar</Button>
    </>}
    <p className="muted">Demostración exploratoria. Perú está fuera del dominio geográfico evaluado en EuroSAT.
      La resolución de 10 m no garantiza equivalencia radiométrica ni exactitud local.
      Los polígonos representan parches, sin validación cartográfica.</p>
  </section>;
}
