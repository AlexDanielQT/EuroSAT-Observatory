"""Integración con cliente compilado, API local e historial desechable."""
import argparse
from contextlib import closing
from http.client import HTTPConnection
from io import BytesIO
import base64
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Thread
import time

from PIL import Image
import uvicorn


ROOT = Path(__file__).resolve().parents[1]


def parity(port: int):
    reference = json.loads((ROOT / 'tests/validation_r2.json').read_text(encoding='utf-8'))
    differences = []
    with closing(HTTPConnection('127.0.0.1', port, timeout=15)) as client:
        def response():
            result = client.getresponse()
            assert result.status == 200
            return json.loads(result.read())

        client.request('GET', '/api/history')
        assert response() == []
        for example in reference['examples']:
            data = (ROOT / 'backend/assets' / example['file']).read_bytes()
            body = (b'--lab41\r\nContent-Disposition: form-data; name="file"; filename="example.jpg"\r\n'
                    b'Content-Type: image/jpeg\r\n\r\n' + data + b'\r\n--lab41--\r\n')
            client.request('POST', '/api/predict', body, {'Content-Type': 'multipart/form-data; boundary=lab41'})
            result = response()
            scores = sorted(result['scores'], key=lambda s: s['class_id'])
            assert [s['class_id'] for s in scores] == list(range(10))
            assert result['scores'][0]['class_id'] == example['top1']
            differences.extend(abs(s['score'] - ref)
                               for s, ref in zip(scores, example['scores'], strict=True))
            with Image.open(BytesIO(base64.b64decode(result['gradcam'].split(',')[1]))) as cam:
                assert (cam.format, cam.mode, cam.size) == ('PNG', 'RGB', (64, 64))
                cam.load()
        client.request('GET', '/api/history')
        assert len(response()) == 10
    assert len(differences) == 100 and max(differences) <= 1e-6
    print(f'R2 HTTP | 100 scores | max = {max(differences)} | 10 top-1 | 10 PNG RGB 64x64', flush=True)


def run(folder: Path, *, explanations: bool = False, scenes: bool = False):
    if not __debug__:
        raise RuntimeError('No desactive las aserciones de las pruebas.')
    history = folder / 'temporary.sqlite3'
    os.environ['EUROSAT_DB'] = str(history)
    sys.path.insert(0, str(ROOT))
    from backend import main
    assert main.DB == history and not history.exists()
    assert (main.DIST / 'index.html').is_file(), 'Compile el frontend antes de ejecutar la prueba.'
    if scenes:
        script = 'tests/scenes.test.mjs'
        key = 'EUROSAT_SCENES_TEST_URL'
    elif explanations:
        script = 'tests/explanations.test.mjs'
        key = 'EUROSAT_EXPLANATIONS_TEST_URL'
    else:
        from backend.lab_catalog import catalog_path, read_catalog
        with read_catalog(catalog_path()):
            pass
        script = 'tests/laboratory.test.mjs'
        key = 'EUROSAT_LAB_TEST_URL'
    config = uvicorn.Config(main.app, host='127.0.0.1', port=0, log_level='warning', access_log=False)
    server = uvicorn.Server(config)
    with config.bind_socket() as sock:
        url = 'http://127.0.0.1:' + str(sock.getsockname()[1])
        worker = Thread(target=server.run, kwargs={'sockets': [sock]}, daemon=True)
        worker.start()
        try:
            for _ in range(600):
                if server.started or not worker.is_alive():
                    break
                time.sleep(.05)
            assert server.started
            subprocess.run(['node', '--test', script], cwd=ROOT / 'frontend',
                           env={**os.environ, key: url}, check=True, timeout=300)
            if not explanations and not scenes:
                parity(sock.getsockname()[1])
        finally:
            server.should_exit = True
            worker.join(15)
            assert not worker.is_alive()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group()
    group.add_argument('--explanations', action='store_true',
                        help='Probar el visor Grad-CAM con R2, sin requerir catálogo de experimentos.')
    group.add_argument('--scenes', action='store_true',
                       help='Probar las escenas con R2, transporte CDSE simulado y sin teselas externas.')
    args = parser.parse_args()
    with TemporaryDirectory(prefix='eurosat-lab-') as folder:
        if args.scenes:
            from unittest.mock import patch
            os.environ['EUROSAT_DB'] = str(Path(folder) / 'temporary.sqlite3')
            sys.path.insert(0, str(ROOT))
            from test_geography import FAKE_ENV, simulated
            with patch.dict(os.environ, FAKE_ENV), patch('backend.geo.provider_http._post', simulated):
                run(Path(folder), scenes=True)
        else:
            run(Path(folder), explanations=args.explanations)
