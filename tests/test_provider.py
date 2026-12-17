"""Proveedor simulado completo. Ninguna solicitud sale del proceso."""
import base64
from hashlib import sha256
from io import BytesIO
import json
import tarfile
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs

import numpy as np
from PIL import Image

from backend.geo import provider_http as http
from backend.geo.provider import COLLECTION, EVALSCRIPT, Provider, ProviderError


STAMP = '2025-06-14T15:14:35Z'
AUTH = {'access_token': 'fake.token.only', 'expires_in': 60}
ITEM = {'id': 'sim-0001', 'datetime': STAMP, 'cloud': 3.5}
FEATURE = {'id': ITEM['id'], 'collection': COLLECTION,
           'properties': {'datetime': STAMP, 'eo:cloud_cover': 3.5}}
BOX = [390000.0, 8320000.0, 390640.0, 8320640.0]


def png(values):
    buf = BytesIO()
    Image.fromarray(values).save(buf, format='PNG')
    return buf.getvalue()


def pixels(data):
    if isinstance(data, str):
        data = base64.b64decode(data.split(',')[1])
    with Image.open(BytesIO(data)) as image:
        return np.array(image)


def quality():
    image = np.full((64, 64, 3), (1, 4, 1), dtype=np.uint8)
    image[0, :12, 1] = np.arange(12)
    image[0, 12] = [0, 4, 0]
    image[0, 13] = [1, 4, 2]
    return image


RGB = png(np.arange(64 * 64 * 3, dtype=np.uint8).reshape((64, 64, 3)))
TILES = [{'date': STAMP, 'shId': i, 'cloudCoverage': 3.5} for i in (123, 456)]


def archive(rgb=RGB, codes=None, tiles=TILES, extra=(), *, end_blocks=True):
    parts = [('rgb.png', rgb), ('quality.png', png(quality() if codes is None else codes)),
             ('userdata.json', json.dumps({'tiles': tiles}).encode()), *extra]
    buf = BytesIO()
    with tarfile.open(fileobj=buf, mode='w') as tar:
        for name, content in parts:
            info = tarfile.TarInfo(name)
            info.size = len(content)
            tar.addfile(info, BytesIO(content))
        if not end_blocks:
            return buf.getvalue()
    return buf.getvalue()


class Response(BytesIO):
    def __init__(self, payload, status=200, **headers):
        super().__init__(payload if isinstance(payload, bytes) else json.dumps(payload).encode())
        self.status = status
        self.headers = headers

    def getheader(self, name, default=None):
        return self.headers.get(name, default)


class ProviderTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict('os.environ', EUROSAT_CDSE_CLIENT_ID='simulated',
                                     EUROSAT_CDSE_CLIENT_SECRET='test+/offline&='))
        # Impide cualquier conexión real, incluidos los casos de error.
        factory = self.enterContext(patch.object(http.http.client, 'HTTPSConnection'))
        self.hosts = factory
        self.connection = factory.return_value
        self.provider = Provider()

    def queue(self, *responses):
        self.connection.getresponse.side_effect = responses

    def search(self):
        return self.provider.catalog([-70, -16, -69.99, -15.99], '2025-06-01', '2025-06-20', 20)

    def acquire(self):
        return self.provider.acquire(32719, BOX, 64, 64, ITEM, 20)

    def test_missing_credentials_are_local_only(self):
        with patch.dict('os.environ', EUROSAT_CDSE_CLIENT_SECRET=''):
            self.provider = Provider()
        self.assertFalse(self.provider.configured)
        with self.assertRaises(ProviderError) as error:
            self.search()
        self.assertEqual(error.exception.status, 503)
        self.hosts.assert_not_called()

    def test_oauth_and_catalog_allowlist(self):
        other = dict(FEATURE, id='other', properties={'datetime': STAMP, 'eo:cloud_cover': 95})
        self.queue(Response(AUTH), Response({'features': [FEATURE, other]}), Response({'features': []}))
        self.assertTrue(self.provider.configured)
        self.assertEqual(self.search(), [ITEM])
        self.assertEqual(self.search(), [])
        self.assertEqual(self.hosts.call_count, 3)
        login, query, repeated = [call.args for call in self.connection.request.call_args_list]
        self.assertEqual(self.hosts.call_args_list[0].args, (http.TOKEN[0],))
        self.assertEqual(self.hosts.call_args_list[1].args, (http.CATALOG[0],))
        self.assertEqual(login[:2], ('POST', http.TOKEN[1]))
        self.assertEqual(parse_qs(login[2].decode()), {
            'grant_type': ['client_credentials'], 'client_id': ['simulated'], 'client_secret': ['test+/offline&='],
        })
        self.assertNotIn('Authorization', login[3])
        self.assertEqual(query, repeated)
        self.assertEqual(query[:2], ('POST', http.CATALOG[1]))
        self.assertEqual(query[3]['Authorization'], 'Bearer ' + AUTH['access_token'])
        self.assertNotIn('offline', str(query))
        body = json.loads(query[2])
        self.assertEqual(body['limit'], 50)
        self.assertEqual(body['collections'], [COLLECTION])
        self.assertEqual(body['filter'], 'eo:cloud_cover <= 20')
        self.assertEqual(body['datetime'], '2025-06-01T00:00:00Z/2025-06-20T23:59:59.999Z')

    def test_renew_on_expiration_or_after_rejection(self):
        self.queue(Response(AUTH), Response({'features': []}),
                   Response(AUTH), Response({}, 401), Response(AUTH), Response({'features': []}))
        with patch.object(http.time, 'monotonic', return_value=10) as clock:
            self.search()
            clock.return_value = 70
            with self.assertRaises(ProviderError) as error:
                self.search()
            self.assertEqual(error.exception.status, 401)
            self.search()
        self.assertEqual([c.args[1] for c in self.connection.request.call_args_list],
                         [http.TOKEN[1], http.CATALOG[1]] * 3)

    def test_sanitized_errors_no_redirect_no_automatic_retries(self):
        for upstream, status in [(302, 502), (400, 401), (401, 401), (403, 403), (429, 429), (500, 502)]:
            with self.subTest(status=upstream):
                self.queue(Response(AUTH, upstream, Location='https://invalid.example'))
                self.connection.request.reset_mock()
                with self.assertRaises(ProviderError) as error:
                    self.search()
                self.assertEqual(error.exception.status, status)
                self.assertNotIn('fake.token', str(error.exception))
                self.connection.request.assert_called_once()
        for cls, status in [(TimeoutError, 504), (OSError, 502)]:
            self.queue(cls('test+/offline&='))
            with self.assertRaises(ProviderError) as error:
                self.search()
            self.assertEqual(error.exception.status, status)
            self.assertNotIn('offline', str(error.exception))

    def test_corrupt_and_unbounded_responses(self):
        for response in [Response({}, **{'Content-Length': '999999'}),
                         Response(b'x' * 65537), Response(AUTH, **{'Content-Length': '10'}),
                         Response(AUTH, **{'Content-Encoding': 'gzip'}),
                         Response(b'not json'), Response([]), Response(dict(AUTH, access_token='a\nb'))]:
            self.queue(response)
            with self.assertRaises(ProviderError):
                self.search()
        for features in [[None], [FEATURE, FEATURE], [FEATURE] * 51, [dict(FEATURE, id='https://invalid.example')],
                         [dict(FEATURE, collection='other')], [dict(FEATURE, properties={'datetime': 'invalid'})],
                         [dict(FEATURE, properties={'datetime': STAMP, 'eo:cloud_cover': float('nan')})]]:
            self.provider = Provider()
            self.queue(Response(AUTH), Response({'features': features}))
            with self.assertRaises(ProviderError):
                self.search()

    def test_fixed_process_and_spatially_aligned_masks(self):
        self.queue(Response(AUTH), Response(archive()))
        rgb, mask, meta = self.acquire()
        self.assertEqual(rgb, RGB)
        self.assertEqual(meta['rgb_sha256'], sha256(rgb).hexdigest())
        self.assertEqual(meta['mask_sha256'], sha256(mask).hexdigest())
        self.assertEqual(meta['cloud_fraction'], 3/4096)
        self.assertTrue(meta['composition'])
        self.assertEqual([t['pixels'] for t in meta['tiles']], [4094, 1])
        self.assertEqual(pixels(mask)[0, :14].tolist(), [1, 2, 5, 3, 0, 0, 0, 5, 4, 4, 4, 5, 1, 0])
        np.testing.assert_array_equal(pixels(meta['data_mask']), quality()[:, :, 0])
        np.testing.assert_array_equal(pixels(meta['scl']), quality()[:, :, 1])
        self.assertNotIn('fake.token', str(meta))
        self.assertNotIn('offline', str(meta))
        method, path, raw, headers = self.connection.request.call_args.args
        self.assertEqual((method, path, headers['Accept']), ('POST', http.PROCESS[1], 'application/tar'))
        request = json.loads(raw)
        self.assertEqual(request['evalscript'], EVALSCRIPT)
        self.assertEqual(request['input']['bounds']['bbox'], BOX)
        self.assertTrue(request['input']['bounds']['properties']['crs'].endswith('/32719'))
        self.assertEqual(request['output']['height'], 64)
        self.assertEqual(request['output']['width'], 64)
        source = request['input']['data'][0]
        self.assertEqual(source['type'], COLLECTION)
        self.assertEqual(source['dataFilter']['maxCloudCoverage'], 20)
        self.assertEqual(source['dataFilter']['timeRange'],
                         {'from': '2025-06-14T15:14:34Z', 'to': '2025-06-14T15:14:36Z'})
        self.assertEqual(source['processing']['upsampling'], 'NEAREST')
        self.assertEqual(source['processing']['downsampling'], 'NEAREST')

    def test_process_tar_ending_at_last_padded_member(self):
        # Process puede cerrar la respuesta justo después del relleno de userdata.json.
        body = archive(end_blocks=False)
        self.queue(Response(AUTH), Response(body), Response(archive()))
        rgb, mask, meta = self.acquire()
        expected_rgb, expected_mask, expected_meta = self.acquire()
        self.assertEqual((rgb, mask), (expected_rgb, expected_mask))
        self.assertEqual(meta['tiles'], expected_meta['tiles'])

        for invalid in (body[:-1], body[:-512], body + bytes(512), body + b'x' + bytes(1023)):
            with self.subTest(size=len(invalid)):
                self.queue(Response(invalid))
                with self.assertRaises(ProviderError):
                    self.acquire()

    def test_reject_invalid_images_temporal_mismatch_and_unexpected_files(self):
        codes = quality()
        codes[0, 0, 1] = 12
        for payload in [b'bad', archive()[:1024], archive(extra=[('rgb.png', RGB)]),
                        archive(rgb=RGB[:-13]), archive(rgb=png(np.zeros((64, 64), dtype=np.uint8))),
                        archive(codes=codes), archive(codes=quality()[:63, :, :]), archive(tiles=TILES[:1]),
                        archive(tiles=[TILES[0], dict(TILES[1], date='2025-06-15T15:14:35Z')])]:
            self.provider = Provider()
            self.queue(Response(AUTH), Response(payload))
            with self.assertRaises(ProviderError):
                self.acquire()
