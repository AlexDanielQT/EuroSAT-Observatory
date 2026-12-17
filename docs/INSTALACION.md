# Instalación y operación local · EuroSAT v2.0.0

Los comandos se ejecutan desde la raíz. Para revisar el código, consultar las métricas y compilar el frontend basta el contenido del repositorio y las dependencias correspondientes. **Para arrancar FastAPI se necesita una copia autorizada de R2**. No hay un servidor público ni una descarga automática del checkpoint. El catálogo detallado de experimentos tiene autorización independiente.

## Compilar sin acceso al modelo

Desde una copia local, con Node y npm, ejecutar `npm --prefix frontend ci` y `npm --prefix frontend run build` (en PowerShell usar `npm.cmd`). El cliente compilado necesita la API para la inferencia. La suite `npm --prefix frontend test` usa respuestas simuladas en Edge o Chromium. Para el backend se pueden ejecutar las pruebas aisladas de proveedor con `python -m unittest discover -s tests -p test_provider.py` en el entorno Python instalado. Las suites integradas y la verificación de activos requieren los archivos indicados abajo.

## 1. Requisitos y copia del proyecto

- Equipo x64 con CPython 3.14, Node.js y npm. Entorno comprobado en Windows con Python 3.14.11, Node 26.15.0 y npm 11.21.3. En Linux se propone CPython 3.14 x86-64 con soporte para ruedas manylinux y el módulo venv.
- Git, acceso al repositorio y conexión para obtener paquetes. El checkpoint requiere acceso autorizado al proyecto. Una vez instalados los recursos, la inferencia es local.
- Navegador para la interfaz. Las pruebas automatizadas web usan Microsoft Edge instalado o un ejecutable Chromium compatible indicado mediante `EUROSAT_BROWSER`.

Si tienes una instantánea de la distribución pública, descomprímela y abre una terminal en la raíz que contiene `backend` y `frontend`. Para obtener la versión 2.0.0 desde Git utiliza la etiqueta de esta distribución. La rama principal es `main`.

```sh
git clone --branch v2.0.0 --single-branch https://github.com/AlexDanielQT/EuroSAT-Observatory.git
cd EuroSAT-Observatory
```

## 2. Checkpoint R2

El checkpoint no se distribuye en Git. Quien disponga del paquete autorizado puede copiar `backend/assets/modelo.pt`. Si el responsable entrega el original `best.pt`, renombrar la copia a `modelo.pt` y colocarla en `backend/assets/`. No sustituirlo por otro ResNet18. El acceso depende del titular. No publicar archivos de pesos ni enlaces privados.

Si no tienes acceso, solicita el archivo al responsable del proyecto indicando los identificadores siguientes. Mantén los pesos fuera de Git y evita fuentes distintas de las autorizadas.

| Propiedad | Valor obligatorio |
|---|---|
| Modelo | R2 · ResNet18 fine-tuning · semilla 2 · mejor época 18 |
| Ejecución | `9b99c89c2c762db0fcaf` |
| Experimento | `22e51e52eb8d107636e7` |
| Tamaño | 44 801 611 bytes |
| SHA-256 | `de57603be0e296918482ca504267e6cedc5d09da63b91a14da2dab442af4ad68` |

**La verificación SHA-256 es obligatoria antes de usar el checkpoint.** Ejecuta el bloque de tu plataforma desde la raíz. Si falla, detente y solicita una copia válida. El programa vuelve a comprobar la referencia congelada antes de deserializar el checkpoint en cada arranque. También valida el manifiesto, las clases, el catálogo, los diez hashes de píxeles, la identidad del checkpoint y el número de parámetros. No descarga pesos automáticamente.

### Windows · PowerShell

```powershell
$esperado = 'de57603be0e296918482ca504267e6cedc5d09da63b91a14da2dab442af4ad68'
$archivo = Get-Item -LiteralPath .\backend\assets\modelo.pt -ErrorAction Stop
$huella = (Get-FileHash -LiteralPath $archivo.FullName -Algorithm SHA256).Hash
if ($archivo.Length -ne 44801611 -or $huella -ne $esperado) { throw 'Checkpoint R2 incorrecto' }
```

### Linux · Bash

```bash
printf '%s  %s\n' de57603be0e296918482ca504267e6cedc5d09da63b91a14da2dab442af4ad68 backend/assets/modelo.pt | sha256sum --check -
```

## 3. Instalación reproducible

Si no dispones del checkpoint, omite únicamente la orden `-m backend.assets.clasificador` de este apartado. Puedes compilar y probar el cliente con respuestas simuladas. Para ejecutar la API o las suites de inferencia, completa antes la verificación de R2.

El archivo `backend/requirements-lock.txt` fija versiones directas y transitivas del entorno de referencia y conserva los requisitos declarados en `backend/requirements.txt`. Para el frontend utiliza `npm ci` con `frontend/package-lock.json` en una copia limpia. Este comando reconstruye `node_modules`. Si tienes otro entorno local que quieras conservar, instala en una copia separada.

### Windows · PowerShell

Usa el ejecutable de CPython 3.14. Si tu lanzador admite `py -3.14`, puedes usarlo para crear el entorno. El siguiente ejemplo selecciona la instalación por usuario de Python Install Manager. Ajusta la ruta si instalaste 3.14 en otra ubicación. Los comandos posteriores no requieren activar scripts de PowerShell.

```powershell
$python = Join-Path $env:LOCALAPPDATA 'Python\pythoncore-3.14-64\python.exe'
& $python --version
& $python -m venv .venv
.\.venv\Scripts\python.exe -m pip install --only-binary=:all: -r backend/requirements-lock.txt
.\.venv\Scripts\python.exe -m pip check
.\.venv\Scripts\python.exe -m backend.assets.clasificador
node --version
npm.cmd --version
Set-Location frontend
npm.cmd ci
Set-Location ..
```

### Linux · Bash

Usa las ruedas CPU del índice oficial de PyTorch para evitar la instalación de bibliotecas CUDA. La primera orden de pip instala únicamente esas dos ruedas. La segunda resuelve el resto de las versiones fijadas. La disponibilidad de las ruedas CPU para CPython 3.14 x86-64 se comprobó en el índice. La ejecución completa en Linux está pendiente de validación.

```bash
python3.14 --version
python3.14 -m venv .venv
.venv/bin/python -m pip install --no-deps --only-binary=:all: --index-url https://download.pytorch.org/whl/cpu torch==2.15.0+cpu torchvision==0.29.2+cpu
.venv/bin/python -m pip install --only-binary=:all: -r backend/requirements-lock.txt
.venv/bin/python -m pip check
.venv/bin/python -m backend.assets.clasificador
node --version
npm --version
(cd frontend && npm ci)
```

El verificador debe terminar con `R2 OK` y `10/10 RGB`. Si falla una comprobación del manifiesto o del catálogo, recupera los activos de la misma revisión. Evita editar hashes, etiquetas o transformaciones para omitir la comprobación.

## 4. Ejecutar la aplicación

En desarrollo abre dos terminales en la raíz. Mantén ambos procesos en ejecución y abre la URL que indique Vite, normalmente [127.0.0.1:5173](http://127.0.0.1:5173). Las rutas `/api` y `/examples` se reenvían al puerto 8000. La documentación interactiva está en [127.0.0.1:8000/docs](http://127.0.0.1:8000/docs).

| Terminal | Windows PowerShell | Linux Bash |
|---|---|---|
| 1 · API | `.\.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000` | `.venv/bin/python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000` |
| 2 · Web | `npm.cmd --prefix frontend run dev` | `npm --prefix frontend run dev` |

Para usar una sola dirección, compila el frontend con `npm.cmd --prefix frontend run build` en Windows o `npm --prefix frontend run build` en Linux. Reinicia la API después de compilar y abre [127.0.0.1:8000](http://127.0.0.1:8000). La raíz de FastAPI responde 404 si faltaba `frontend/dist` al arrancar. En ese caso utiliza la URL de Vite o compila y reinicia.

### Laboratorio avanzado opcional

**Laboratorio → Experimentos** consulta el catálogo local. La Vista general y las demás funciones siguen disponibles sin él. Solicita al coordinador la entrega institucional `EuroSAT_Recursos_Fase_4_1` y conserva el directorio intacto junto al repositorio. Debe contener `INVENTARIO.json`, `VERIFICACION.json` y `originales/`. Mantén el paquete y el catálogo fuera de Git y de directorios públicos. Ejecuta desde la raíz con R2 ya verificado.

| Entorno | Importación explícita |
|---|---|
| Windows PowerShell | `.\.venv\Scripts\python.exe -m backend.lab_import ..\EuroSAT_Recursos_Fase_4_1` |
| Linux Bash | `.venv/bin/python -m backend.lab_import ../EuroSAT_Recursos_Fase_4_1` |

El destino habitual es `../EuroSAT_Laboratorio_4_1.sqlite3`. Para otra ubicación define `EUROSAT_CATALOG` con una ruta absoluta privada en el importador y al iniciar la API. Usa un directorio existente, con permisos de escritura para importar y de lectura para consultar. En Linux la publicación requiere enlaces físicos en ese volumen. Nunca uses la ruta del historial. La herramienta acepta esta entrega verificada y conserva un catálogo idéntico. Ante datos dañados, elige un archivo nuevo y solicita al proveedor del paquete una copia verificada. Tras cambiar la configuración, reinicia la API.

Selecciona sistema, ejecución y partición. Solo R2 semilla 2 dispone de curvas, matrices y predicciones individuales. La calibración descriptiva corresponde a prueba. Las flechas recorren la matriz y la tecla Intro abre las predicciones de la celda. Mantén el servicio en `127.0.0.1`. El catálogo incluye resultados individuales seudónimos de uso interno. Consulta la [metodología](METODOLOGIA.md).

## 5. Pruebas de regresión

Antes de realizar comprobaciones manuales usa una base desechable en una terminal independiente. En PowerShell, `$env:EUROSAT_DB = Join-Path ([IO.Path]::GetTempPath()) ("eurosat-" + [guid]::NewGuid() + ".sqlite3")`. En Bash, `export EUROSAT_DB="$(mktemp -d)/historial.sqlite3"`. Configura la variable antes de importar la aplicación. Mantén `EUROSAT_CAPTURE=0` para evitar guardar evidencias internas.

**Sin pesos ni catálogo** puedes ejecutar los controles de proveedor, persistencia, imágenes y agregación que usan datos de prueba. Con el entorno Python activado y desde la raíz, ejecuta en PowerShell o Bash

```sh
python -m unittest discover -s tests -p test_provider.py
python -m unittest discover -s tests -p test_persistence.py
python -m unittest discover -s tests -p test_scenes.py -k SceneImages
python -m unittest discover -s tests -p test_lab_science.py -k DetailChecks
python -m unittest discover -s tests -p test_lab_summary.py -k AggregationTests
```

La prueba de aislamiento del importador de catálogo requiere R2 incluso cuando el catálogo está ausente. El importador verifica los activos antes de acceder a los originales.

**Con R2.** Desde la raíz, con el checkpoint ya comprobado y las dependencias instaladas, ejecuta las pruebas Python. Compila antes de las pruebas web, que cargan la versión de `dist`. En Windows usa el ejecutable de Edge instalado. Para otro Chromium configura `EUROSAT_BROWSER` con la ruta absoluta al ejecutable.

```powershell
.\.venv\Scripts\python.exe -X utf8=0 -m unittest discover -s tests -v
npm.cmd --prefix frontend run build
npm.cmd --prefix frontend test
```

```bash
.venv/bin/python -m unittest discover -s tests -v
npm --prefix frontend run build
# Si utilizas Chromium en Linux, ajusta la ruta a tu instalación.
EUROSAT_BROWSER=/usr/bin/chromium npm --prefix frontend test
```

Las pruebas Python usan una base temporal por caso de API, CPU FP32 y los diez ejemplos de validación. Comparan las 100 puntuaciones de `tests/validation_r2.json` por ID de clase con tolerancia absoluta de 0,000001 y exigen la misma clase ganadora. Las pruebas web usan Playwright Core con respuestas controladas, sin conexión al historial de trabajo. No hace falta iniciar manualmente los servidores para ninguna de las dos suites.

Para incluir las verificaciones de los originales, define `EUROSAT_RESOURCES` antes de ejecutar `unittest` con la ruta de la entrega, por ejemplo `$env:EUROSAT_RESOURCES=(Resolve-Path ..\EuroSAT_Recursos_Fase_4_1).Path` o `export EUROSAT_RESOURCES=../EuroSAT_Recursos_Fase_4_1`. Sin esta variable se omiten las pruebas que dependen del paquete. Con catálogo ya instalado y frontend compilado, ejecuta además `.\.venv\Scripts\python.exe tests\run_lab_browser.py` o `EUROSAT_BROWSER=/usr/bin/chromium .venv/bin/python tests/run_lab_browser.py`. El lanzador levanta FastAPI en un puerto local libre con un historial temporal y valida el laboratorio y R2 por HTTP.

La integración real del visor de explicaciones se ejecuta con `.\.venv\Scripts\python.exe tests\run_lab_browser.py --explanations` en PowerShell o `EUROSAT_BROWSER=/usr/bin/chromium .venv/bin/python tests/run_lab_browser.py --explanations` en Bash. Requiere R2 y el cliente compilado. Funciona sin el catálogo experimental y usa un historial temporal. El [control binario](../tests/gradcam_r2.json) depende del entorno de referencia.

Para comprobar Escena y la ampliación geográfica usa `.\.venv\Scripts\python.exe tests\run_lab_browser.py --scenes` o `EUROSAT_BROWSER=/usr/bin/chromium .venv/bin/python tests/run_lab_browser.py --scenes`. El lanzador utiliza R2, una base desechable, un proveedor simulado y el cliente compilado. Las pruebas no consumen cuota. Consulta la [guía geográfica](INTEGRACION_COPERNICUS.md).

## 6. Uso, resultados y persistencia

Las cinco vistas tienen enlaces directos, como `/#/clasificador` y `/#/laboratorio`. La preferencia de tema se guarda en el navegador. Al recargar se pierden los archivos seleccionados y la clave de reintento en memoria. La [demostración](../README.md#demostración) ilustra el flujo de análisis.

- **Resumen y laboratorio.** Las métricas de R2 semilla 2 corresponden al checkpoint desplegado. Las comparaciones históricas abarcan ocho sistemas. Los resultados de prueba congelados proceden de la evaluación CUDA AMP en T4. El motor local ejecuta R2 en CPU FP32.
- **Clasificador y explorador.** Acepta JPEG, PNG o WebP estáticos RGB de exactamente 64 × 64 píxeles, hasta 10 MiB por archivo. Se puede elegir uno de diez ejemplos de validación. El sistema conserva el preprocesamiento original y rechaza tamaños o modos incompatibles. La latencia de predicción excluye espera, mapa, persistencia y red.
- **Interpretación.** Las diez puntuaciones softmax no están calibradas. Grad-CAM es una explicación local de activaciones. No aporta segmentación ni prueba causal. Falta validación geográfica externa. El JSON individual puede incluir la imagen superpuesta.
- **Lotes.** En «Clasificador» abre «Lote», elige de 1 a 12 archivos, revisa la lista y pulsa «Procesar lote». Los lotes omiten Grad-CAM. La interfaz separa éxitos y errores en CSV. Si se pierde la respuesta o falla un elemento recuperable, usa «Reintentar lote» en la misma sesión. Volver a elegir archivos inicia un lote nuevo.
- **Historial.** La primera página contiene hasta 200 registros. Usa «Cargar más» para consultar los anteriores. El filtro y el CSV abarcan las filas cargadas. La base conserva nombres, fechas y resultados sin imágenes ni mapas. El límite de consulta no borra registros antiguos. La ruta predeterminada es `backend/historial.sqlite3`. Define `EUROSAT_DB` antes de arrancar para usar otra base.

### Visor Grad-CAM

En **Clasificador → Individual**, clasifica una imagen y pulsa **Abrir visor Grad-CAM**. La predicción inicial se guarda una vez. El visor permite explicar la ganadora o una de las otras nueve clases sin modificar el historial. Los objetivos ya calculados para esa predicción se reutilizan en memoria. Usa `localhost` o `127.0.0.1` en HTTP local para que el navegador disponga de Web Crypto.

Elige comparación, original, mapa o superposición. La opacidad inicial del 65 % reproduce el PNG de referencia. Usa los controles de zoom y arrastra, toca o desplázate con las flechas sobre el encuadre. **Inicio** o **Restablecer** recupera la escala y opacidad iniciales. Las descargas incluyen el mapa de color, la superposición actual o un JSON con la matriz numérica y la procedencia. Los PNG siempre contienen los 64 × 64 píxeles completos. Trata esas exportaciones como datos de la imagen de entrada.

La intensidad es relativa a cada imagen y clase. Las magnitudes absolutas de mapas normalizados por separado no son comparables. La rejilla nativa de 7 × 7 se amplía para visualizarla. No expresa probabilidades por píxel, segmentación semántica ni causalidad.

### Escena y mapa geográfico

En **Clasificador → Escena**, carga una imagen RGB PNG o JPEG de 64 a 2048 píxeles por eje (16 MiB como máximo) o prueba el mosaico con los diez ejemplos de validación. Estas dos opciones funcionan sin Internet una vez instalada la aplicación. La máscara opcional es un PNG de 8 bits en escala de grises y del mismo tamaño. Comprueba la alineación antes de usarla. Un código distinto de cero excluye el parche entero. Sin máscara la calidad queda sin evaluar.

Para **Seleccionar región geográfica**, utiliza el mapa de [OpenStreetMap](https://www.openstreetmap.org/copyright) o introduce coordenadas y dimensiones. La selección se ajusta a una cuadrícula UTM de 10 m por píxel. Las descargas de Sentinel-2 L2A requieren Internet y las variables `EUROSAT_CDSE_CLIENT_ID` y `EUROSAT_CDSE_CLIENT_SECRET` exclusivamente en el servidor. Mantén FastAPI en `127.0.0.1` con un solo proceso. Sigue la [guía de configuración, consumo y licencias](INTEGRACION_COPERNICUS.md). Consulta la disponibilidad, elige fecha, pulsa **Obtener imagen** y revisa la vista previa antes de clasificar.

En Puno se adquirió una escena Sentinel-2B L2A del 14 de julio de 2025 de 512 × 512 píxeles. R2 clasificó los 64 parches sin exclusiones ni errores. Consulta las [capturas de la adquisición, el mapa y Grad-CAM](INTEGRACION_COPERNICUS.md#demostración-en-puno).

R2 analiza parches completos de 64 × 64. Las franjas residuales quedan fuera. Puedes cancelar, inspeccionar las diez puntuaciones de cada parche clasificado, abrir Grad-CAM y exportar CSV, JSON, PNG y, con georreferencia, GeoJSON. Exporta antes de cambiar de escena o recargar. La sesión del servidor es temporal, con capacidad para cuatro escenas y hasta 30 minutos desde la preparación o el fin del cálculo. Los trabajos no se agregan al historial.

El mosaico es exploratorio. No acredita segmentación ni superficies verificadas. Perú queda fuera del dominio geográfico evaluado y la exactitud histórica de EuroSAT no se puede atribuir a estas imágenes.

### Contratos e historial

La [especificación OpenAPI local](http://127.0.0.1:8000/openapi.json) documenta las siete rutas originales, cinco consultas del laboratorio, seis operaciones de escenas, cuatro geográficas y `POST /api/explanations`. Esta última recibe `file` y el campo opcional `target_id` de 0 a 9 en el formulario multipart. Cada predicción nueva incluye `provenance` con modelo, semilla, mejor época, ejecución, experimento y huella del checkpoint. Las filas antiguas y los reintentos previos sin procedencia conservan esa ausencia.

`GET /api/history` sigue devolviendo una lista. Acepta `limit` de 1 a 200 y `cursor`. Las filas se ordenan por fecha e ID descendentes. Si la respuesta contiene `X-Next-Cursor`, pasa su valor opaco como parámetro `cursor` de la siguiente petición. La ausencia de la cabecera indica el final. Un error de validación devuelve HTTP 422 con `detail` y una lista `issues` de campos y mensajes.

Antes de actualizar una instalación con datos importantes, conserva una copia consistente de SQLite. Al arrancar, la migración de versión 0 a 1 crea el índice del historial y las tablas que falten dentro de una transacción. No recalcula resultados ni elimina registros. Ensaya cualquier restauración sobre una copia temporal.

### Contrato de reintento de lotes

En `POST /api/batch` envía el campo multipart repetido `files` y una cabecera `Idempotency-Key` con un UUID nuevo por operación lógica. Para reintentar, conserva la clave, el orden, los nombres y los archivos. La clave es opcional para clientes anteriores. Sin ella cada envío es independiente. La interfaz la genera automáticamente y la mantiene en memoria mientras hay un reintento disponible.

El servidor devuelve una lista ordenada, con `ok` por elemento. Un fallo incluye `filename`, `error`, `code` y `retryable`. Un 200 global puede incluir fallos. Se recuperan los éxitos ya confirmados y se vuelven a procesar los elementos pendientes. La misma clave con una huella de lote distinta genera HTTP 409. En los archivos que exceden 10 MiB se comparan solo el nombre y el tamaño, ya que esos elementos se rechazan antes de la inferencia. Una escritura eliminada por el usuario produce código 410 en ese elemento y no se restaura en el reintento. Si falla la preparación del lote, el servidor devuelve 503. Las tablas auxiliares conservan claves, huellas y referencias a resultados para reconocer reenvíos.

Uso local sin autenticación. Mantén la escucha en loopback. Antes de compartir el servicio revisa autorización, límites de carga y retención. Consulta la [política de seguridad](../SECURITY.md). Fuente de datos de referencia [EuroSAT RGB](https://doi.org/10.5281/zenodo.7711810). Licencia del código en [LICENSE](../LICENSE).

Para redistribuir material, consulta los [avisos de terceros](../THIRD_PARTY_NOTICES.md).
