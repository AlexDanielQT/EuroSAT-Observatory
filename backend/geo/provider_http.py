"""Transporte CDSE. Solo destinos fijos, sin redirecciones ni reintentos de pago."""
import http.client
import json
import os
import re
from threading import Lock
import time
from urllib.parse import urlencode


TOKEN = ('identity.dataspace.copernicus.eu', '/auth/realms/CDSE/protocol/openid-connect/token')
CATALOG = ('sh.dataspace.copernicus.eu', '/catalog/v1/search')
PROCESS = ('sh.dataspace.copernicus.eu', '/process/v1')
LIMITS = {TOKEN: 64 * 1024, CATALOG: 2 * 1024**2, PROCESS: 26 * 1024**2}
INVALID = 'Respuesta de Copernicus incompleta o incompatible. Puede utilizar una escena local.'


class ProviderError(Exception):
    """No propagar mensajes del proveedor, cuerpos, cabeceras ni credenciales."""

    def __init__(self, status: int = 502, detail: str = INVALID):
        self.status = status
        self.detail = detail
        super().__init__(detail)


def object_json(raw: bytes) -> dict:
    try:
        value = json.loads(raw.decode('utf-8'))
    except (ValueError, RecursionError):
        raise ProviderError() from None
    if not isinstance(value, dict):
        raise ProviderError()
    return value


def _read(response: http.client.HTTPResponse, endpoint: tuple[str, str], deadline: float) -> bytes:
    if response.status != 200:
        if response.status == 401 or (endpoint == TOKEN and response.status == 400):
            raise ProviderError(401, 'Copernicus rechazó la autenticación. Revise las credenciales del servidor.')
        if response.status == 403:
            raise ProviderError(403, 'El cliente de Copernicus no tiene permiso para esta operación.')
        if response.status == 429:
            raise ProviderError(429, 'Se alcanzó un límite de Copernicus. Espere o utilice una escena local.')
        raise ProviderError(502, 'Copernicus no pudo atender la solicitud. Puede utilizar una escena local.')

    maximum = LIMITS[endpoint]
    length = response.getheader('Content-Length')
    if length is not None and (not re.fullmatch(r'[0-9]{1,10}', length) or int(length) > maximum):
        raise ProviderError()
    if response.getheader('Content-Encoding', 'identity') != 'identity':
        raise ProviderError()
    result = bytearray()
    while True:
        chunk = response.read1(min(65536, maximum + 1 - len(result)))
        if time.monotonic() > deadline:
            raise TimeoutError
        if not chunk:
            break
        result.extend(chunk)
        if len(result) > maximum:
            raise ProviderError()
    if length is not None and len(result) != int(length):
        raise ProviderError()
    return bytes(result)


def _post(endpoint: tuple[str, str], data: dict, token: str | None = None) -> bytes:
    # HTTPSConnection valida TLS y no sigue redirecciones.
    host, path = endpoint
    headers = {'Accept': {TOKEN: 'application/json', CATALOG: 'application/geo+json',
                          PROCESS: 'application/tar'}[endpoint]}
    if endpoint == TOKEN:
        headers['Content-Type'] = 'application/x-www-form-urlencoded'
        body = urlencode(data).encode('ascii')
    else:
        if endpoint not in (CATALOG, PROCESS) or not token:
            raise ProviderError()
        headers['Authorization'] = 'Bearer ' + token
        headers['Content-Type'] = 'application/json'
        body = json.dumps(data, allow_nan=False).encode('utf-8')
    timeout = 45 if endpoint == PROCESS else 15
    deadline = time.monotonic() + timeout
    connection = http.client.HTTPSConnection(host, timeout=timeout)
    try:
        connection.request('POST', path, body, headers)
        with connection.getresponse() as response:
            return _read(response, endpoint, deadline)
    except TimeoutError:
        raise ProviderError(504, 'Copernicus tardó demasiado. Reintente o cargue una imagen local.') from None
    except (OSError, http.client.HTTPException):
        raise ProviderError(502, 'Sin conexión con Copernicus. Puede utilizar la carga local.') from None
    finally:
        connection.close()


class CDSEClient:
    def __init__(self):
        self._client = os.getenv('EUROSAT_CDSE_CLIENT_ID', '').strip()
        self._secret = os.getenv('EUROSAT_CDSE_CLIENT_SECRET', '').strip()
        self._lock = Lock()
        self._token = ''
        self._expires = 0.0

    @property
    def configured(self) -> bool:
        return bool(self._client and self._secret)

    def _bearer(self) -> str:
        if not self.configured:
            raise ProviderError(503, 'Faltan credenciales de Copernicus. Puede utilizar una imagen local.')
        with self._lock:
            now = time.monotonic()
            if self._expires > now:
                return self._token
            response = object_json(_post(TOKEN, {
                'grant_type': 'client_credentials', 'client_id': self._client, 'client_secret': self._secret,
            }))
            token = response.get('access_token')
            lifetime = response.get('expires_in')
            if (not isinstance(token, str) or not re.fullmatch(r'[A-Za-z0-9._~+/=-]{1,16384}', token)
                    or type(lifetime) is not int or not 0 < lifetime <= 86400):
                raise ProviderError()
            self._token = token
            self._expires = now + lifetime
            return token

    def request(self, endpoint: tuple[str, str], data: dict) -> bytes:
        token = self._bearer()
        try:
            return _post(endpoint, data, token)
        except ProviderError as error:
            if error.status == 401:
                with self._lock:
                    if token == self._token:
                        self._expires = 0
                        self._token = ''
            raise
