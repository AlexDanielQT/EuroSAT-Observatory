"""Integración local. Tanto aquí como en Edge se sustituye el transporte, nunca R2."""
import asyncio
from hashlib import sha256
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from uuid import uuid4

import numpy as np
from pyproj import Transformer

from backend import main
from backend.scenes import SceneStart
from backend.geo.provider_http import CATALOG, PROCESS, TOKEN, ProviderError
from test_api import request
from test_provider import archive, AUTH, FEATURE, ITEM, png, pixels, STAMP
from test_scenes import post, read_uri, select, wait

CENTER = dict(lon=-70.0219, lat=-15.8402, width=128, height=128)
QUERY = dict(selection=CENTER, start='2025-06-12', end='2025-06-15', cloud=25)
FAKE_ENV = {'EUROSAT_CDSE_CLIENT_ID':'simulated-only', 'EUROSAT_CDSE_CLIENT_SECRET':'fake-local-value'}


def simulated(endpoint, payload, token=None):
    if endpoint == TOKEN:
        return json.dumps(AUTH).encode()
    assert token == AUTH['access_token']
    if endpoint == CATALOG:
        return json.dumps({'features':[FEATURE]}).encode()
    assert endpoint == PROCESS
    w, h = payload['output']['width'], payload['output']['height']
    y, x = np.indices((h, w))
    rgb = np.stack([x, y, (x + y) // 2], axis=-1).astype(np.uint8)
    codes = np.full((h, w, 3), (1, 4, 1), dtype=np.uint8)
    codes[-1, -1] = (1, 9, 1)
    return archive(png(rgb), codes, [{'date':STAMP,'shId':42,'cloudCoverage':3.5}])


class Geography(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(main, 'DB', root / 'geo.db'))
        self.enterContext(patch.dict('os.environ', FAKE_ENV))
        self.transport = self.enterContext(patch('backend.geo.provider_http._post', side_effect=simulated))
        await self.enterAsyncContext(main.lifespan(main.app))
        self.service = main.app.state.geo

    async def call(self, path, data, expected=200):
        status, headers, body = await post('/api/geo/' + path, json.dumps(data).encode(),
                                           [(b'content-type', b'application/json')])
        self.assertEqual(headers[b'cache-control'], b'no-store')
        for secret in [*FAKE_ENV.values(), AUTH['access_token']]:
            self.assertNotIn(secret, str(body))
        self.assertEqual(status, expected, str(body)[:200])
        return body

    async def test_grid_roundtrip_and_north_south(self):
        for lon, lat, epsg in [(-70.02,-15.84,32719), (2,48,32631), (4,60,32632), (10,78,32633)]:
            g = await self.call('selection', dict(lon=lon,lat=lat,width=65,height=127))
            self.assertEqual((g['width'],g['height'],g['patches'],g['epsg']), (128,128,4,epsg))
            west, south, east, north = g['bbox']
            self.assertEqual(g['transform'],[west,10,0,north,0,-10])
            self.assertAlmostEqual(east-west,1280)
            self.assertAlmostEqual(north-south,1280)
            to_utm = Transformer.from_crs(4326, epsg, always_xy=True)
            for r, row in enumerate(g['vertices']):
                for c, pt in enumerate(row):
                    x, y = to_utm.transform(*pt)
                    self.assertAlmostEqual(x,west+640*c,places=4)
                    self.assertAlmostEqual(y,north-640*r,places=4)
        self.assertEqual((await self.call('selection',dict(CENTER,width=2048,height=2048)))['patches'],1024)
        rect = await self.call('selection', {'bbox':[-70.02,-15.85,-70.01,-15.84]})
        self.assertEqual(rect['patches'],4)
        self.transport.assert_not_called()

    async def test_invalid_bounds_and_extra_fields(self):
        for area in [dict(CENTER,width=2049),dict(CENTER,lat=84),dict(CENTER,lat=-80),dict(CENTER,lon=-72),
                     dict(CENTER,lat=0),dict(CENTER,lon=179.999),{'bbox':[179,-12,-179,-11]},
                     {'bbox':[3,45,3,45]}, {'bbox':[2,48,3,49]},dict(CENTER,url='denied')]:
            await self.call('selection',area,422)
        for query in [dict(QUERY,cloud=101),dict(QUERY,start='2021-01-01'),dict(QUERY,evalscript='denied')]:
            await self.call('catalog',query,422)
        await self.call('acquire',dict(ticket=str(uuid4()),item_id=ITEM['id']),410)
        self.transport.assert_not_called()

    async def test_provider_parity_and_cache(self):
        self.assertEqual(await request('GET','/api/geo/status'),(200,{'configured':True}))
        catalog = await self.call('catalog',QUERY)
        self.assertEqual(catalog,await self.call('catalog',QUERY))
        choice = dict(ticket=catalog['ticket'],item_id=ITEM['id'])
        await self.call('acquire',dict(choice,item_id='foreign'),422)
        await self.call('acquire',dict(choice,url='denied'),422)
        remote = await self.call('acquire',choice)
        repeated = await self.call('acquire',choice)
        self.assertEqual(remote['input_sha256'],repeated['input_sha256'])
        self.assertEqual(self.transport.call_count,3)
        self.assertEqual(remote['metadata']['grid'],catalog['grid'])
        self.assertEqual(remote['usable_fraction'],1 - 1/16384)
        rgb = read_uri(remote['provider_png'])
        self.assertEqual(sha256(rgb).hexdigest(),remote['input_sha256'])
        np.testing.assert_array_equal(pixels(rgb),pixels(remote['original']))
        self.assertEqual(sha256(pixels(rgb).tobytes()).hexdigest(),remote['pixel_sha256'])
        engine = main.app.state.scenes
        local = engine.preview(rgb, read_uri(remote['mask']))
        self.assertIs(self.service.scenes, engine)
        selection = SceneStart(scene_id=remote['scene_id'],pixel_sha256=remote['pixel_sha256'])
        first = await asyncio.to_thread(wait, engine, engine.start(selection,uuid4()))
        second = await asyncio.to_thread(wait, engine, engine.start(select(local),uuid4()))
        self.assertEqual(first.cells,second.cells)
        self.assertEqual([c.status for c in first.cells],['ok','ok','ok','excluded'])
        self.assertEqual(main.history(),[])

    async def test_budgets_and_no_credentials(self):
        with self.service.lock:
            await self.call('catalog',QUERY,429)
        for i in range(12):
            await self.call('catalog', dict(QUERY,cloud=10+i))
        await self.call('catalog',QUERY,429)
        self.service.calls.clear()
        self.transport.side_effect = ProviderError(403,'Sin permiso.')
        self.assertEqual((await self.call('catalog',QUERY,403))['detail'],'Sin permiso.')
        with patch.dict('os.environ',EUROSAT_CDSE_CLIENT_SECRET=''):
            from backend.geo.provider import Provider
            self.service.provider = Provider()
            self.assertEqual(await request('GET','/api/geo/status'),(200,{'configured':False}))
            await self.call('catalog',QUERY,503)
            await self.call('selection',CENTER)

    async def test_local_only_and_request_limits(self):
        for headers, body, code in [([(b'origin',b'https://example.org')],b'',403),
                                    ([(b'host',b'example.org')],b'',403),
                                    ([(b'content-length',b'99999999')],b'',413),
                                    ([],b'x'*8193,413)]:
            status, _, _ = await post('/api/geo/acquire',body,headers)
            self.assertEqual(status,code)
        status, _, _ = await post('/api/scenes/preview',b'x'*(22*1024**2+1),[])
        self.assertEqual(status,413)
        self.transport.assert_not_called()
