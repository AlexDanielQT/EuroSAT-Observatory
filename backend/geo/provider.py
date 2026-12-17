"""Catálogo y adquisición conjunta de RGB y calidad Sentinel-2 L2A de CDSE."""
from datetime import datetime, timedelta, timezone
import re

from .provider_http import CATALOG, PROCESS, CDSEClient, ProviderError, object_json
from .provider_images import decode_process


COLLECTION = 'sentinel-2-l2a'

# El índice de la tesela permite auditar cuáles aportaron píxeles al mosaico.
# dataMask y SCL conservan los códigos originales, sin escalado ni mezcla de bandas.
EVALSCRIPT = """//VERSION=3
function setup() {
  return {
    input: ["B04", "B03", "B02", "dataMask", "SCL"],
    mosaicking: Mosaicking.TILE,
    output: [
      {id:"rgb", bands:3, sampleType:"UINT8"},
      {id:"quality", bands:3, sampleType:"UINT8"}
    ]
  };
}
function channel(v) {
  return Math.round(255 * Math.min(1, Math.max(0, 2.5 * v)));
}
function evaluatePixel(samples) {
  if (!samples.length) return {rgb:[0,0,0], quality:[0,0,0]};
  let k = 0;
  while (k < samples.length && !samples[k].dataMask) k++;
  if (k === samples.length) k = 0;
  const s = samples[k];
  return {
    rgb:[channel(s.B04), channel(s.B03), channel(s.B02)],
    quality:[s.dataMask, s.SCL, s.dataMask ? k+1 : 0]
  };
}
function updateOutputMetadata(scenes, inputMetadata, outputMetadata) {
  outputMetadata.userData = {tiles: scenes.tiles.map(function(t) {
    return {date:t.date, shId:t.shId, cloudCoverage:t.cloudCoverage};
  })};
}
"""


def instant(value: str) -> datetime:
    if not isinstance(value, str) or not re.fullmatch(
        r'\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)', value
    ):
        raise ProviderError()
    try:
        return datetime.fromisoformat(value).astimezone(timezone.utc)
    except (ValueError, OverflowError):
        raise ProviderError() from None


def _iso(value: datetime) -> str:
    return value.isoformat().replace('+00:00', 'Z')


def cloud_percent(value: float | None) -> float | None:
    if value is None:
        return None
    if type(value) not in (int, float) or not 0 <= value <= 100:
        raise ProviderError()
    return float(value)


class Provider:
    def __init__(self):
        self._client = CDSEClient()

    @property
    def configured(self) -> bool:
        return self._client.configured

    def catalog(self, bbox: list[float], start: str, end: str, cloud: int) -> list[dict]:
        response = self._client.request(CATALOG, {
            'collections': [COLLECTION], 'bbox': bbox, 'limit': 50,
            'datetime': f'{start}T00:00:00Z/{end}T23:59:59.999Z',
            'filter': f'eo:cloud_cover <= {cloud}',
            'fields': {'include': ['id', 'properties.datetime', 'properties.eo:cloud_cover', 'collection'],
                       'exclude': ['geometry', 'links', 'assets']},
        })
        features = object_json(response).get('features')
        if not isinstance(features, list) or len(features) > 50:
            raise ProviderError()
        items = []
        seen = set()
        for feature in features:
            if not isinstance(feature, dict) or feature.get('collection', COLLECTION) != COLLECTION:
                raise ProviderError()
            properties = feature.get('properties')
            identifier = feature.get('id')
            if (not isinstance(properties, dict) or not isinstance(identifier, str)
                    or not re.fullmatch(r'[A-Za-z0-9_:.+-]{1,256}', identifier) or identifier in seen):
                raise ProviderError()
            seen.add(identifier)
            acquired = _iso(instant(properties.get('datetime')))
            coverage = cloud_percent(properties.get('eo:cloud_cover'))
            if not start <= acquired[:10] <= end:
                raise ProviderError()
            if coverage is None and cloud < 100 or coverage is not None and coverage > cloud:
                continue
            items.append({'id': identifier, 'datetime': acquired, 'cloud': coverage})
        return sorted(items, key=lambda x: instant(x['datetime']), reverse=True)

    def acquire(self, epsg: int, bbox: list[float], width: int, height: int, item: dict,
                cloud: int) -> tuple[bytes, bytes, dict]:
        acquired = instant(item['datetime'])
        margin = timedelta(seconds=1)
        window = {'from': _iso(acquired - margin), 'to': _iso(acquired + margin)}
        source = {
            'type': COLLECTION,
            'dataFilter': {'timeRange': window, 'maxCloudCoverage': cloud, 'mosaickingOrder': 'mostRecent'},
            'processing': {'upsampling': 'NEAREST', 'downsampling': 'NEAREST', 'harmonizeValues': True},
        }
        response = self._client.request(PROCESS, {
            'input': {
                'bounds': {'bbox': bbox, 'properties': {'crs': f'http://www.opengis.net/def/crs/EPSG/0/{epsg}'}},
                'data': [source],
            },
            'output': {'width': width, 'height': height, 'responses': [
                {'identifier': 'rgb', 'format': {'type': 'image/png'}},
                {'identifier': 'quality', 'format': {'type': 'image/png'}},
                {'identifier': 'userdata', 'format': {'type': 'application/json'}},
            ]},
            'evalscript': EVALSCRIPT,
        })
        rgb, mask, metadata = decode_process(response, width, height, EVALSCRIPT)
        for tile in metadata['tiles']:
            when = instant(tile.get('date'))
            if abs(acquired - when) > margin:
                raise ProviderError()
            tile['date'] = _iso(when)
            tile['cloudCoverage'] = cloud_percent(tile.get('cloudCoverage'))
        metadata.update({
            'provider': 'Copernicus Data Space Ecosystem · Sentinel Hub',
            'collection': COLLECTION, 'item': item, 'time_range': window,
            'max_cloud_coverage': cloud, 'mosaicking': 'TILE · mostRecent · primer dataMask válido',
            'bands': ['B04', 'B03', 'B02'], 'resampling': 'NEAREST', 'scl_native_m': 20,
            'rgb_transform': 'UINT8 round(255 × clip(2.5 × REFLECTANCE, 0, 1)) · harmonizeValues=true',
            'acquired_at': _iso(datetime.now(timezone.utc)),
        })
        return rgb, mask, metadata
