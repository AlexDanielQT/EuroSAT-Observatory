import { useEffect, useRef, useState } from 'react';
import { MapContainer, TileLayer, Polygon, CircleMarker, Tooltip, useMap, useMapEvents } from 'react-leaflet';
import type { LatLng, LatLngTuple } from 'leaflet';
import { Button } from '../../components/ui/button';
import { cellColor, labels, type SceneJob } from '../scenes/types';
import { footprint, ring, type Box, type Grid, type Point } from './geometry';
import 'leaflet/dist/leaflet.css';

export const places = [
  {name:'Puno', lat:-15.8402, lon:-70.0219},
  {name:'Juliaca', lat:-15.4997, lon:-70.1333},
  {name:'Lago Titicaca', lat:-15.823, lon:-69.72},
  {name:'Arequipa', lat:-16.409, lon:-71.537},
  {name:'Cusco', lat:-13.5319, lon:-71.9675},
];

export interface MapProps {
  job:SceneJob|null;
  selected:number;
  onSelect:(index:number)=>void;
  opacity:number;
  filter:number|null;
  disabled:boolean;
}
interface Props extends MapProps {
  grid:Grid|null;
  rectangle:(bounds:Box)=>void;
  locate:(place:typeof places[number])=>void;
}
const leaflet = ([lon, lat]:Point):LatLngTuple => [lat, lon];

function Fit({grid}:{grid:Grid|null}) {
  const map = useMap();
  useEffect(() => {
    if (grid) map.fitBounds(footprint(grid).map(leaflet), {padding:[24,24],animate:false});
  }, [map,grid]);
  useEffect(() => {
    const observer = new ResizeObserver(() => map.invalidateSize({animate:false}));
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [map]);
  return null;
}

function Draw({finish}:{finish:(box:Box)=>void}) {
  const start = useRef<LatLng|null>(null);
  const [outline,setOutline] = useState<LatLngTuple[]>([]);
  const map = useMapEvents({
    mousedown(e) {
      if (e.originalEvent.button === 0) start.current = e.latlng;
    },
    mousemove({latlng:b}) {
      const a = start.current;
      if (a) setOutline([[a.lat,a.lng],[a.lat,b.lng],[b.lat,b.lng],[b.lat,a.lng]]);
    },
    mouseout() { start.current = null; setOutline([]); },
    mouseup({latlng:b}) {
      const a = start.current;
      start.current = null;
      if (a) finish([Math.min(a.lng,b.lng), Math.min(a.lat,b.lat), Math.max(a.lng,b.lng), Math.max(a.lat,b.lat)]);
    },
  });
  useEffect(() => {
    map.dragging.disable();
    map.boxZoom.disable();
    return () => { map.dragging.enable(); map.boxZoom.enable(); };
  }, [map]);
  return outline.length ? <Polygon interactive={false} positions={outline} /> : null;
}

export function RegionMap(props:Props) {
  const {grid, job, onSelect, selected, disabled, filter, opacity} = props;
  const [draw,setDraw] = useState(false);
  const [offline,setOffline] = useState(false);
  useEffect(() => { if (disabled) setDraw(false); }, [disabled]);
  return <div className="geo-map-block">
    <div className="geo-actions">
      <Button variant="outline" disabled={disabled} aria-pressed={draw} onClick={()=>setDraw(!draw)}>
        {draw ? 'Cancelar rectángulo' : 'Dibujar rectángulo'}
      </Button>
      <span className="muted">{draw ? 'Arrastre entre dos esquinas.' : 'Navegue o use las coordenadas.'}</span>
    </div>
    <MapContainer center={[places[0].lat,places[0].lon]} zoom={12} minZoom={2} maxZoom={19}
      scrollWheelZoom={false} preferCanvas className={'geo-map' + (draw?' drawing':'')}>
      <TileLayer url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" noWrap
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'
        eventHandlers={{tileerror:()=>setOffline(true), tileload:()=>setOffline(false)}} />
      <Fit grid={grid} />
      {draw && !disabled && <Draw finish={box=>{setDraw(false);props.rectangle(box);}} />}
      {!draw && places.map(place=><CircleMarker key={place.name} center={[place.lat,place.lon]} radius={5}
        interactive={!disabled} eventHandlers={{click:()=>{if (!disabled) props.locate(place);}}}
        pathOptions={{color:'#fff',fillColor:'#104f46',fillOpacity:1,weight:2}}>
        <Tooltip>{place.name}</Tooltip>
      </CircleMarker>)}
      {grid && <Polygon interactive={false} positions={footprint(grid).map(leaflet)}
        pathOptions={{weight:3,color:'#1256aa',fillOpacity:job ? 0 : 0.09}} />}
      {grid && job?.cells.map((cell, index)=>{
        if (filter !== null && cell.status === 'ok' && cell.scores[0].class_id !== filter) return null;
        return <Polygon key={index} positions={ring(grid,cell).map(leaflet)} interactive={!draw}
          eventHandlers={{click:()=>{if(!draw) onSelect(index);}}}
          pathOptions={{color:selected===index?'#171d25':'#fff',weight:selected===index?3:1,
            fillColor:cellColor(cell),fillOpacity:opacity,dashArray:cell.status==='ok'?undefined:'4 3'}}>
          <Tooltip>Fila {cell.row} · Columna {cell.col} · {cell.scores[0]?.label ?? labels[cell.status]}</Tooltip>
        </Polygon>;
      })}
    </MapContainer>
    {offline && <p role="status">Faltan teselas de OpenStreetMap. Puede usar las coordenadas o la carga local.</p>}
    <div className="geo-actions">{places.map(place=><Button key={place.name} variant="outline" disabled={disabled}
      onClick={()=>{setDraw(false);props.locate(place);}}>{place.name}</Button>)}</div>
  </div>;
}
