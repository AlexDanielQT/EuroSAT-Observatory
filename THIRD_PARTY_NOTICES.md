# Recursos y licencias de terceros

[MIT](LICENSE) cubre el código y la documentación originales de EuroSAT Observatory. Los datos, fuentes, bibliotecas y contenidos de terceros conservan sus respectivas condiciones de uso.

La aplicación no está afiliada a los autores de EuroSAT, Copernicus ni a los proveedores cartográficos.

## Material incluido

| Recurso | Procedencia y condiciones |
|---|---|
| Diez JPEG de validación en [backend/assets/ejemplos](backend/assets/ejemplos/) y los controles derivados en [gradcam_r2.npz](tests/gradcam_r2.npz) | [EuroSAT RGB](https://github.com/phelber/EuroSAT), publicado por sus autores bajo [MIT](https://github.com/phelber/EuroSAT/blob/master/LICENSE). Copyright (c) 2023 Patrick Helber. Contiene datos Sentinel de Copernicus correspondientes a un periodo estimado de adquisición de 2015–2017. Consultar la atribución detallada en la siguiente sección. |
| Imágenes de Puno, mosaicos, polígonos y Grad-CAM en [las evidencias de escenas](docs/evidencias/fase-04-3/) | Sentinel-2B L2A del 14 de julio de 2025, procesado mediante [Copernicus Data Space Ecosystem](https://dataspace.copernicus.eu/terms-and-conditions). **Contains modified Copernicus Sentinel data 2025.** Mantener esta mención junto a las reproducciones. [Aviso legal de Sentinel](https://sentinels.copernicus.eu/documents/247904/690755/Sentinel_Data_Legal_Notice). |
| Fondo cartográfico de los mapas y sus capturas | © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). Base de datos bajo [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Mantener atribución legible también en las reproducciones estáticas, conforme a las [directrices de OSMF](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines). Las teselas se solicitan al navegar según la [política del servidor](https://operations.osmfoundation.org/policies/tiles/). No se distribuye un archivo de teselas. |
| Componentes adaptados de [shadcn/ui](https://github.com/shadcn-ui/ui/blob/main/LICENSE.md) | [Componentes de interfaz](frontend/src/components/ui/). MIT, Copyright (c) 2023 shadcn. |
| Manrope | Copyright 2019 The Manrope Project Authors. [SIL Open Font License 1.1](frontend/public/manrope-OFL.txt). El cliente incorpora el subconjunto latino de Fontsource al compilar y copia el aviso. |

## Atribución de datos Copernicus Sentinel

### EuroSAT RGB

**Contains modified Copernicus Sentinel data (2015–2017, estimated acquisition period).**

Distributed through the EuroSAT dataset by Helber et al. According to the dataset author, most images were acquired in 2016, with possible acquisitions in 2015 and 2017. Individual acquisition dates are unavailable.

Los diez ejemplos incluidos proceden del conjunto EuroSAT RGB. El intervalo temporal indicado corresponde a una estimación basada en la información proporcionada por el autor del conjunto de datos y no constituye una identificación exacta del año de adquisición de cada imagen.

No se han asignado fechas individuales sin evidencia documental. La atribución se actualizará si se dispone de información temporal más precisa.

Esta formulación documenta la procedencia y la incertidumbre temporal de los datos; no implica una aprobación específica de Copernicus sobre el uso de intervalos estimados.

### Escenas de Puno

**Contains modified Copernicus Sentinel data 2025.**

Las evidencias geográficas incluidas corresponden a una escena Sentinel-2B L2A adquirida el 14 de julio de 2025 y procesada mediante Copernicus Data Space Ecosystem.

Los resultados de clasificación y las visualizaciones Grad-CAM son productos derivados generados por EuroSAT Observatory. No constituyen productos oficiales de Copernicus ni implican validación o respaldo institucional.

### Fuentes y condiciones de uso

- [EuroSAT — repositorio oficial](https://github.com/phelber/EuroSAT).
- [EuroSAT RGB — distribución oficial en Zenodo](https://doi.org/10.5281/zenodo.7711810).
- [EuroSAT — licencia MIT](https://github.com/phelber/EuroSAT/blob/master/LICENSE).
- [Confirmación de ausencia de fechas individuales](https://github.com/phelber/EuroSAT/issues/11#issuecomment-1744260871).
- [Información sobre el periodo de adquisición](https://github.com/phelber/EuroSAT/issues/12#issuecomment-2889748345).
- [Copernicus Sentinel Data Legal Notice](https://sentinels.copernicus.eu/documents/247904/690755/Sentinel_Data_Legal_Notice).
- [Copernicus Sentinel Data Licence](https://ewds.climate.copernicus.eu/licences/ec-sentinel).
- [Copernicus Data Space Ecosystem — términos y condiciones](https://dataspace.copernicus.eu/terms-and-conditions).

## Referencias académicas

Patrick Helber, Benjamin Bischke, Andreas Dengel y Damian Borth.

*EuroSAT: A Novel Dataset and Deep Learning Benchmark for Land Use and Land Cover Classification*. IEEE Journal of Selected Topics in Applied Earth Observations and Remote Sensing, 2019.

DOI: [10.1109/JSTARS.2019.2918242](https://doi.org/10.1109/JSTARS.2019.2918242).

Los mismos autores presentaron *Introducing EuroSAT: A Novel Dataset and Deep Learning Benchmark for Land Use and Land Cover Classification* en IGARSS 2018.

Consultar las [referencias oficiales de los autores](https://github.com/phelber/EuroSAT#references).

## Avisos MIT de EuroSAT y shadcn/ui

EuroSAT:

Copyright (c) 2023 Patrick Helber.

shadcn/ui:

Copyright (c) 2023 shadcn.

Los avisos de copyright anteriores se conservan junto al siguiente texto común de permiso y garantía. Para distribuir por separado los ejemplos o componentes, adjuntar el aviso del titular correspondiente y el texto íntegro de su licencia.

```text
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Dependencias instaladas por el usuario

El árbol fuente distribuye manifiestos y archivos de bloqueo, sin las ruedas Python, `node_modules` ni `dist`.

Una distribución compilada requiere conservar los avisos de los componentes efectivamente incluidos.

### Cartografía

- Leaflet 1.9.4 utiliza [BSD-2-Clause](https://github.com/Leaflet/Leaflet/blob/v1.9.4/LICENSE).
- React Leaflet 5.0.0 y `@react-leaflet/core` 3.0.0 utilizan [Hippocratic License 2.1](https://github.com/PaulLeCam/react-leaflet/blob/v5.0.0/LICENSE.md), Copyright 2020 Paul Le Cam and contributors.
- React Leaflet impone condiciones adicionales de uso vinculadas a los derechos humanos y obligaciones de aviso.
- Las licencias de ambos paquetes deben conservarse al distribuir el cliente.
- El conjunto de dependencias no debe presentarse como exclusivamente MIT ni como sujeto únicamente a licencias de código abierto reconocidas por la [OSI](https://opensource.org/osd).

### Interfaz

- React, React DOM, Radix UI, Tailwind CSS, Recharts y Vite utilizan MIT.
- Class Variance Authority utiliza Apache-2.0.
- [Lucide](https://github.com/lucide-icons/lucide/blob/main/LICENSE) incluye componentes con licencias ISC y MIT de Feather.
- Manrope utiliza SIL Open Font License 1.1.
- El [archivo de bloqueo npm](frontend/package-lock.json) registra también componentes con licencias ISC, BSD y 0BSD.

### Procesamiento

- FastAPI, PyProj y Pydantic utilizan MIT.
- PyTorch, torchvision, NumPy y Uvicorn incluyen avisos BSD.
- Pillow 13.0.0 declara MIT-CMU.
- Certifi utiliza MPL-2.0.
- SQLite se distribuye como [dominio público](https://www.sqlite.org/copyright.html).

Revisar los avisos integrados en cada rueda, incluidas las bibliotecas nativas y los datos de proyección, si se redistribuye el entorno [Python](backend/requirements-lock.txt).

## Recursos excluidos de la distribución

La licencia MIT del código propio no concede permisos adicionales sobre recursos externos o restringidos.

Quedan fuera de la distribución:

- Pesos entrenados del checkpoint R2.
- Cuadernos originales de entrenamiento.
- Archivos del paquete institucional.
- Catálogo experimental detallado.
- Tablas de predicciones individuales.
- Capturas de uso interno.
- Datos personales e historial de usuarios.
- Credenciales y configuraciones privadas.

El acceso a estos recursos requiere autorización independiente de sus respectivos titulares.

Las métricas agregadas se distribuyen con autorización del responsable del proyecto.

El acceso a Copernicus Data Space Ecosystem se rige por las condiciones aplicables a la cuenta de cada usuario.

## Alcance de la licencia

EuroSAT Observatory distribuye su código y documentación originales bajo MIT, sin extender automáticamente dicha licencia a los datos, imágenes, modelos, bibliotecas o servicios de terceros.

Los nombres EuroSAT, Copernicus, Sentinel y OpenStreetMap se utilizan con fines descriptivos y de atribución.

La inclusión de estos recursos no implica afiliación, patrocinio, certificación ni respaldo por parte de sus respectivos titulares.