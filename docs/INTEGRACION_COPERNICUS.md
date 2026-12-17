# Selección geográfica y Copernicus

**Estado al 17 de diciembre de 2026.** Se verificaron OAuth, Catalog, Process y la clasificación de una escena real de Puno en Windows. El mapa base de OpenStreetMap no aporta píxeles al clasificador.

## 1. Uso y configuración

Con las dependencias del [manual de instalación](INSTALACION.md) y el modelo verificado, ejecutar un solo proceso de FastAPI en `127.0.0.1`. Los trabajos y las credenciales residen en la memoria del proceso. En **Clasificador → Escena**, la carga de un PNG o JPEG y el mosaico de validación funcionan sin conexión externa y sin credenciales.

Para activar la consulta externa, el coordinador debe crear un cliente OAuth en CDSE siguiendo la [guía de autenticación de Sentinel Hub](https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Overview/Authentication.html). El servidor lee `EUROSAT_CDSE_CLIENT_ID` y `EUROSAT_CDSE_CLIENT_SECRET` al iniciar. Inyectarlos solo en la sesión que arranca el backend. Evitar archivos versionados, variables `VITE_*`, argumentos con secretos, trazas y capturas de la consola. Eliminar las variables o cerrar la terminal al terminar.

**PowerShell** con el cliente ya compilado

```powershell
$env:EUROSAT_CDSE_CLIENT_ID = Read-Host 'ID del cliente CDSE'
$secret = Read-Host 'Secreto CDSE' -AsSecureString
$env:EUROSAT_CDSE_CLIENT_SECRET = [System.Net.NetworkCredential]::new('', $secret).Password
try {
    .\.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000 --workers 1
} finally {
    Remove-Item Env:EUROSAT_CDSE_CLIENT_SECRET, Env:EUROSAT_CDSE_CLIENT_ID
    Clear-Variable secret
}
```

**Bash** en una subsesión

```bash
(
  read -r -p 'ID del cliente CDSE ' EUROSAT_CDSE_CLIENT_ID
  read -rs -p 'Secreto CDSE ' EUROSAT_CDSE_CLIENT_SECRET
  echo
  export EUROSAT_CDSE_CLIENT_ID EUROSAT_CDSE_CLIENT_SECRET
  .venv/bin/python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000 --workers 1
)
```

Una variable de entorno contiene texto en claro durante la ejecución. Usar un equipo de confianza. El estado `configured` solo indica presencia de ambas variables. CDSE puede rechazar el cliente, imponer límites de consumo o no disponer de datos para el intervalo solicitado.

1. Abrir **Seleccionar región geográfica**. Usar Puno, Juliaca, lago Titicaca, Arequipa o Cusco como punto de partida. Arrastrar en modo **Dibujar rectángulo** o introducir centro, ancho y alto. El mapa permite navegar sin pedir escenas.
2. Revisar polígono, dimensiones ajustadas, parches, EPSG y límites métricos. La selección inicial es de 512 × 512 píxeles. Se puede consultar la geometría sin token.
3. Elegir fechas UTC y nubosidad máxima del producto. **Consultar disponibilidad** solicita como máximo 50 elementos de la primera página, ordenados localmente por fecha descendente. Acotar fechas si hace falta. Elegir la referencia y pulsar **Obtener imagen**. Esta operación puede consumir cuota.
4. Revisar RGB, procedencia, teselas, fracción de nube detectada sobre el total de píxeles y cobertura utilizable. Descargar explícitamente el RGB original, máscara, dataMask, SCL o metadatos. Si la vista caducó, descartarla y volver a consultar.
5. Solo **Clasificar escena** inicia R2. Seleccionar un polígono o elegir fila y columna en el inspector. Los índices comienzan en cero. Las diez puntuaciones y Grad-CAM están disponibles sobre parches clasificados. La opacidad y el filtro del mosaico también controlan el mapa. Exportar antes de abandonar la escena.

## 2. Componentes y destinos autorizados

```mermaid
flowchart TD
    A[Leaflet y React Leaflet] -->|teselas visibles| O[OpenStreetMap]
    A -->|selección WGS84| G[FastAPI y PyProj]
    G -->|consulta explícita| C[Catálogo CDSE]
    C -->|ticket local e ID| P[Process de Sentinel Hub]
    T[OAuth en el servidor] --> C
    T --> P
    P -->|RGB y calidad alineada| S[Vista temporal de escena]
    L[Archivo o mosaico local] --> S
    S -->|confirmar ID y SHA-256| R[R2 por parches]
    R --> I[Inspector y Grad-CAM bajo demanda]
    G -->|vértices WGS84| M[Polígonos y GeoJSON]
    R --> M
```

| Función | Implementación | Destino HTTPS fijo |
|---|---|---|
| OAuth2 Client Credentials | [provider_http.py](../backend/geo/provider_http.py) | `identity.dataspace.copernicus.eu/auth/realms/CDSE/protocol/openid-connect/token` |
| Búsqueda STAC | [provider.py](../backend/geo/provider.py) | `sh.dataspace.copernicus.eu/catalog/v1/search` |
| Process y evalscript cerrado | [provider.py](../backend/geo/provider.py) y [provider_images.py](../backend/geo/provider_images.py) | `sh.dataspace.copernicus.eu/process/v1` |
| Mapa base del navegador | [RegionMap.tsx](../frontend/src/features/geo/RegionMap.tsx) | `tile.openstreetmap.org/{z}/{x}/{y}.png` |

El [servicio geográfico](../backend/geo/api.py) valida la adquisición contra una consulta reciente del mismo proceso. No recibe URL, token, evalscript ni geometría nueva al adquirir. El cliente usa [contratos TypeScript y geometría](../frontend/src/features/geo/geometry.ts) y [GeoPanel](../frontend/src/features/geo/GeoPanel.tsx) con carga diferida. Los recursos de la escena se entregan al mismo [servicio local](../backend/scenes_service.py) que clasifica los archivos del usuario.

## 3. Contratos locales

Consultar [OpenAPI local](http://127.0.0.1:8000/openapi.json) con la aplicación iniciada. Las operaciones geográficas usan cuerpos JSON, sin parámetros de consulta. Las respuestas llevan `Cache-Control: no-store`.

| Ruta | Entrada | Resultado |
|---|---|---|
| `GET /api/geo/status` | Ninguna | `configured` booleano, sin autenticar ni revelar valores |
| `POST /api/geo/selection` | Centro `lon, lat, width, height` o `bbox` con oeste, sur, este, norte | `epsg, bbox, geographic_bbox, width, height, pixel_size, transform, patches, vertices` |
| `POST /api/geo/catalog` | `selection`, fechas `start` y `end` ISO, `cloud` entero de 0 a 100 | `ticket` UUID, `grid` definitiva e `items` con `id, datetime, cloud`. Máximo 31 días inclusivos hasta hoy UTC |
| `POST /api/geo/acquire` | `ticket` e `item_id` devueltos por el catálogo | Vista previa de escena, `provider_png`, `data_mask`, `scl` y `metadata` con receta, rejilla, intervalo, teselas, huellas, calidad y atribución |

Ejemplo para `/api/geo/selection`

```json
{"lon":-70.0219,"lat":-15.8402,"width":512,"height":512}
```

Los PNG viajan en URI de datos. `input_sha256` identifica los bytes RGB del proveedor. `pixel_sha256` identifica el RGB físico HWC uint8 contiguo. `original` es una codificación sin orientación automática de esos píxeles. El navegador verifica el PNG del proveedor, las máscaras y los píxeles de la vista previa. El trabajo requiere `scene_id` y `pixel_sha256`. Se utiliza el arreglo ya decodificado, sin descargar de nuevo ni recomprimir en JPEG. Una huella detecta incoherencias y por sí sola no certifica la procedencia de una imagen externa.

## 4. Geometría, radiometría y calidad

- [geometry.py](../backend/geo/geometry.py) transforma con [PyProj y orden XY](https://pyproj4.github.io/pyproj/stable/api/transformer.html). A partir de WGS84 selecciona UTM norte o sur, incluidas las excepciones de Noruega y Svalbard. Comprueba la entrada y la extensión definitiva. Rechaza cruces de zona, hemisferio o antimeridiano, latitudes fuera del intervalo abierto de −80° a 84° y dimensiones finales superiores a 2048.
- Con rectángulo se densifican los bordes y se toma la envolvente proyectada. Con centro se usan las dimensiones enteras solicitadas. Cada eje se amplía alrededor del centro hasta `64 × ceil(píxeles / 64)`. La imagen se pide a esa extensión final. La transformación de borde superior izquierdo en orden GDAL es `[oeste, 10, 0, norte, 0, -10]`. La resolución solicitada es de 10 m en el plano proyectado. Cada celda ocupa 640 × 640 m de cuadrícula. Se comprueban dimensiones de los PNG recibidos. No hay medición terrestre independiente.
- La fila aumenta hacia abajo. La malla contiene todos los vértices de las celdas transformados de vuelta a longitud y latitud. Leaflet recibe pares en orden latitud, longitud. El GeoJSON conserva longitud, latitud, anillos cerrados y todas las celdas, incluidas las que no tienen clase. El RGB permanece en el visor de escena. Una simple imagen estirada sobre una caja de Leaflet perdería el ajuste UTM.
- [Sentinel-2 L2A](https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Data/S2L2A.html) se pide como `sentinel-2-l2a`. La composición adopta la ganancia 2,5 del [ejemplo oficial](https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/UserGuides/BeginnersGuide.html) y fija explícitamente `UINT8 = round(255 × clip(2.5 × reflectancia, 0, 1))` por canal B04, B03, B02 con `harmonizeValues=true`. Puede haber saturación. No se pintan nubes ni se corrigen píxeles en el RGB según SCL.
- [Catalog](https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Catalog/Examples.html) filtra por `eo:cloud_cover` del producto. [Process](https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Process/Examples/S2L2A.html) solicita el instante elegido ±1 segundo, con `TILE` y orden `mostRecent`. Se toma la primera muestra con dataMask válido, o la primera disponible si ninguna es válida. El ID de catálogo orienta la solicitud temporal. Se registran el intervalo, las fechas, identificadores disponibles y píxeles aportados por cada tesela. `composition` indica si más de una aportó píxeles. No se promete exclusividad de un producto ni se combinan días para despejar nubes.
- Un solo [evalscript](https://docs.sentinel-hub.com/api/latest/evalscript/v3/) devuelve en TAR `rgb.png`, `quality.png` y `userdata.json`. El segundo PNG transporta dataMask, SCL y el índice de tesela en tres canales, separados después en memoria. El muestreo es por vecino más próximo. SCL tiene resolución nativa de 20 m y su inclusión en la rejilla de 10 m no añade información.

| Código de la máscara de escena | Significado | Regla |
|---|---|---|
| 0 | Utilizable | dataMask 1 y SCL 4, 5 o 6 |
| 1 | Sin datos | dataMask 0 prevalece, o SCL 0 |
| 2 | Defectuoso o saturado | SCL 1 |
| 3 | Sombra de nube | SCL 3 |
| 4 | Nube o cirro | SCL 8, 9 o 10 |
| 5 | Otra exclusión conservadora | SCL 2, 7 u 11 |

`cloud_fraction` cuenta código 4 sobre el total regional, incluidos los huecos en el denominador. Sin contribuciones se indica ausencia de observaciones. `usable_fraction` es la fracción de código 0. Un solo píxel excluido invalida el parche completo. La cobertura clasificada puede ser inferior a la utilizable. Las tres cifras describen fenómenos distintos de la nubosidad del producto.

## 5. Consumo, privacidad y condiciones

Un acceso al proveedor simultáneo, hasta 12 operaciones de búsqueda o adquisición sin caché por minuto y proceso. Hasta 16 consultas vigentes durante cinco minutos. Una descarga reutilizable durante cinco minutos para el mismo ticket e ID. El token se reutiliza en el servidor hasta vencer o recibir 401. El cliente HTTP usa TLS, sin redirecciones ni reintentos automáticos. Los límites de respuesta son 64 KiB para OAuth, 2 MiB para Catalog y 26 MiB para Process. Los tiempos de espera de socket son 15, 15 y 45 segundos, con comprobación adicional de tiempo al leer bloques. El TAR se examina en memoria con nombres fijos, límites y verificación de los PNG.

| HTTP | Interpretación y recuperación |
|---|---|
| 401 / 403 | Revisar cliente, permisos o acceso local. Se descarta el token rechazado con 401 |
| 410 / 413 / 422 | Repetir una consulta caducada, reducir la carga o corregir la selección |
| 429 | Esperar por concurrencia, límite local o cuota del proveedor |
| 502 / 503 / 504 | Respuesta incompatible, conexión fallida, credenciales ausentes o espera excesiva. La vía local sigue disponible |

La selección de mapa expone al servidor de teselas el área visible y la información habitual de la conexión del navegador. Catalog y Process reciben las extensiones y parámetros de búsqueda necesarios desde FastAPI. El archivo local no se envía al proveedor. Los metadatos y GeoJSON pueden revelar ubicaciones sensibles. Guardar y compartir solo con autorización.

- Cartografía © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), datos bajo ODbL. Se mantiene la atribución visible, la URL HTTPS estándar, el referente y la caché normal del navegador. Sin descarga masiva, precarga de áreas ni almacenamiento de mapas para uso offline. Revisar la [política de teselas](https://operations.osmfoundation.org/policies/tiles/) antes de cambiar el despliegue.
- Respetar los [términos de CDSE](https://dataspace.copernicus.eu/terms-and-conditions) y el [aviso legal de Sentinel](https://sentinels.copernicus.eu/documents/247904/690755/Sentinel_Data_Legal_Notice). Los derivados incluyen en metadatos la mención `Contains modified Copernicus Sentinel data` con el año de adquisición. Conservarla al publicar por separado imágenes o resultados derivados. La disponibilidad y el consumo dependen de la cuenta y del servicio.

## 6. Validación y límites científicos

Se pueden ejecutar [pruebas del proveedor](../tests/test_provider.py), [geometría y paridad](../tests/test_geography.py) y [navegador](../frontend/tests/scenes.test.mjs) sin credenciales. El lanzador `tests/run_lab_browser.py --scenes` sustituye el transporte de CDSE y bloquea teselas externas en las pruebas. La [vista de Puno](evidencias/fase-04-3/puno-osm.png) se capturó por separado con cartografía de OpenStreetMap y sin adquisición de Sentinel.

**Corrección del 502 en adquisición.** Process respondió 200 con un TAR de 607 232 bytes que terminaba tras el relleno de `userdata.json`. El lector exigía dos bloques finales de ceros adicionales. [El lector](../backend/geo/provider_images.py) ahora admite también el fin exacto del tercer miembro alineado a 512 bytes. La [regresión](../tests/test_provider.py) compara ambos formatos y comprueba el rechazo de truncamientos, cierre parcial y datos extra.

## Demostración en Puno

Sentinel-2B L2A del 14 de julio de 2025 a las 14:57:27.026 UTC, EPSG:32719, 512 × 512 a 10 m/píxel, filtro de nubosidad ≤ 20 %. Al repetir la adquisición, `/api/geo/acquire` respondió 200. Una tesela aportó los 262 144 píxeles, todos utilizables. Se comprobaron las huellas de los PNG y la posición de los 64 recortes. R2 procesó los 64 parches sin fallos de ejecución. No se midió la exactitud en campo. Las diez puntuaciones del primer parche coincidieron con las del mismo RGB cargado localmente. Se usó una base temporal y el historial quedó vacío.

Las decisiones de R2 sobre Perú son exploratorias y están fuera del dominio geográfico evaluado originalmente. No se acreditó equivalencia radiométrica con EuroSAT. El 98,40 % experimental no se traslada a estas escenas. Se clasifican parches completos, sin segmentación semántica ni estimación de superficies verificadas.

[Adquisición](evidencias/fase-04-3/puno-adquisicion.png) · [Mosaico](evidencias/fase-04-3/puno-mosaico.png) · [Clasificación](evidencias/fase-04-3/puno-clasificacion.png) · [Grad-CAM](evidencias/fase-04-3/puno-gradcam.png)

Contains modified Copernicus Sentinel data 2025. Cartografía © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). Consulta los [avisos de terceros](../THIRD_PARTY_NOTICES.md).
