"""Admisión previa al parseo de formularios de escena y consultas geográficas."""
from threading import BoundedSemaphore
from urllib.parse import urlsplit

from starlette.datastructures import Headers, MutableHeaders
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send


class SceneLimits:
    def __init__(self, app: ASGIApp):
        self.app = app
        self.upload = BoundedSemaphore(1)

    async def __call__(self, scope: Scope, receive: Receive, send: Send):
        path = scope.get('path', '').rstrip('/')
        if scope['type'] != 'http' or not (path.startswith('/api/geo/') or path == '/api/scenes'
                                          or path.startswith('/api/scenes/')):
            await self.app(scope, receive, send)
            return

        async def no_store(message: Message):
            if message['type'] == 'http.response.start':
                MutableHeaders(scope=message)['Cache-Control'] = 'no-store'
            await send(message)

        async def reject(status: int, detail: str):
            await JSONResponse({'detail': detail}, status)(scope, receive, no_store)

        headers = Headers(scope=scope)
        try:
            host = urlsplit('//' + headers.get('host', '127.0.0.1')).hostname
            origin = urlsplit(headers.get('origin', '')).hostname
            declared = int(headers.get('content-length', '0'))
        except ValueError:
            return await reject(400, 'Cabeceras no válidas.')
        local = {'127.0.0.1', 'localhost', '::1'}
        if host not in local or ('origin' in headers and origin not in local):
            return await reject(403, 'Servicio reservado a la aplicación local.')
        if scope['query_string']:
            return await reject(422, 'Esta operación no admite parámetros de consulta.')
        if scope['method'] != 'POST':
            return await self.app(scope, receive, no_store)
        upload = path == '/api/scenes/preview'
        limit = 22 * 1024 * 1024 if upload else 8192
        if declared < 0 or declared > limit:
            return await reject(413, 'La solicitud supera el tamaño admitido.')
        if upload and not self.upload.acquire(blocking=False):
            return await reject(429, 'Ya se está recibiendo una escena.')
        try:
            # Acotar también cuerpos sin Content-Length, antes del parser multipart.
            body = bytearray()
            while True:
                event = await receive()
                if event['type'] == 'http.disconnect':
                    return
                part = event.get('body', b'')
                if len(body) + len(part) > limit:
                    return await reject(413, 'La solicitud supera el tamaño admitido.')
                body.extend(part)
                if not event.get('more_body'):
                    break
            sent = False

            async def replay():
                nonlocal sent
                if sent:
                    return await receive()
                sent = True
                return {'type': 'http.request', 'body': bytes(body), 'more_body': False}

            await self.app(scope, replay, no_store)
        finally:
            if upload:
                self.upload.release()
