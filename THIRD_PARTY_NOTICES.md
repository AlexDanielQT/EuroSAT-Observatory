# Recursos y licencias de terceros

[MIT](LICENSE) cubre el código y la documentación originales de EuroSAT | Observatorio. Los datos, fuentes, bibliotecas y contenidos de terceros conservan sus condiciones. La aplicación no está afiliada a los autores de EuroSAT ni a los proveedores cartográficos.

## Material incluido

| Recurso | Procedencia y condiciones |
|---|---|
| Diez JPEG de validación en [backend/assets/ejemplos](backend/assets/ejemplos/) y los controles derivados en [gradcam_r2.npz](tests/gradcam_r2.npz) | [EuroSAT RGB](https://github.com/phelber/EuroSAT), publicado por los autores bajo [MIT](https://github.com/phelber/EuroSAT/blob/master/LICENSE). Copyright (c) 2023 Patrick Helber. Contiene datos Sentinel de Copernicus. Los JPEG de referencia no identifican el año de captura de cada escena original. Antes de su difusión, verificar la mención temporal que corresponde a los datos modificados de Copernicus con los responsables de EuroSAT |
| Imágenes de Puno, mosaicos, polígonos y Grad-CAM en [las evidencias de escenas](docs/evidencias/fase-04-3/) | Sentinel-2B L2A del 14 de julio de 2025, procesado mediante [Copernicus Data Space Ecosystem](https://dataspace.copernicus.eu/terms-and-conditions). **Contains modified Copernicus Sentinel data 2025.** Mantener esta mención junto a las reproducciones. [Aviso legal de Sentinel](https://sentinels.copernicus.eu/documents/247904/690755/Sentinel_Data_Legal_Notice) |
| Fondo cartográfico de los mapas y sus capturas | © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). Base de datos bajo [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Mantener atribución legible también en la reproducción estática, conforme a las [directrices de OSMF](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines). Las teselas se solicitan al navegar según la [política del servidor](https://operations.osmfoundation.org/policies/tiles/). No se distribuye un archivo de teselas |
| Componentes adaptados de [shadcn/ui](https://github.com/shadcn-ui/ui/blob/main/LICENSE.md) | [Componentes de interfaz](frontend/src/components/ui/). MIT, Copyright (c) 2023 shadcn |
| Manrope | Copyright 2019 The Manrope Project Authors. [SIL Open Font License 1.1](frontend/public/manrope-OFL.txt). El cliente incorpora el subconjunto latino de Fontsource al compilar y copia el aviso |

### Referencias académicas

Patrick Helber, Benjamin Bischke, Andreas Dengel y Damian Borth. *EuroSAT: A Novel Dataset and Deep Learning Benchmark for Land Use and Land Cover Classification*. IEEE JSTARS, 2019. Los mismos autores presentaron *Introducing EuroSAT: A Novel Dataset and Deep Learning Benchmark for Land Use and Land Cover Classification* en IGARSS 2018. Consultar las [referencias de los autores](https://github.com/phelber/EuroSAT#references).

### Avisos MIT de EuroSAT y shadcn/ui

Los avisos de copyright anteriores se conservan junto al siguiente texto común de permiso y garantía, reproducido en [LICENSE](LICENSE) desde “Permission is hereby granted” hasta el final. Para distribuir por separado los ejemplos o componentes, adjuntar el aviso del titular correspondiente y el texto íntegro de su licencia.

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

El árbol fuente distribuye manifiestos y archivos de bloqueo, sin las ruedas Python, `node_modules` ni `dist`. Una distribución compilada requiere conservar los avisos de los componentes efectivamente incluidos.

- **Cartografía.** Leaflet 1.9.4 usa [BSD-2-Clause](https://github.com/Leaflet/Leaflet/blob/v1.9.4/LICENSE). React Leaflet 5.0.0 y `@react-leaflet/core` 3.0.0 usan [Hippocratic License 2.1](https://github.com/PaulLeCam/react-leaflet/blob/v5.0.0/LICENSE.md), Copyright 2020 Paul Le Cam and contributors. Impone condiciones de uso vinculadas a derechos humanos y obligaciones de aviso. Conservar las licencias de ambos paquetes al distribuir el cliente. No presentar el conjunto de dependencias como MIT ni como exclusivamente sujeto a licencias [de código abierto según la OSI](https://opensource.org/osd).
- **Interfaz.** React, React DOM, Radix UI, Tailwind CSS, Recharts y Vite usan MIT. Class Variance Authority usa Apache-2.0. [Lucide](https://github.com/lucide-icons/lucide/blob/main/LICENSE) incluye componentes con licencias ISC y MIT de Feather. El [bloqueo npm](frontend/package-lock.json) también registra componentes con licencias ISC, BSD y 0BSD.
- **Procesamiento.** FastAPI y PyProj usan MIT. Pydantic usa MIT. PyTorch, torchvision, NumPy y Uvicorn incluyen avisos BSD. Pillow 13.0.0 declara MIT-CMU. Certifi utiliza MPL-2.0. SQLite se distribuye como [dominio público](https://www.sqlite.org/copyright.html). Revisar los avisos integrados en cada rueda, incluidas las bibliotecas nativas y los datos de proyección, si se redistribuye el entorno [Python](backend/requirements-lock.txt).

Quedan fuera del permiso de distribución del repositorio los pesos R2, cuadernos originales, archivos del paquete institucional, catálogo detallado, tablas de predicciones individuales, capturas internas y datos del usuario. Las métricas agregadas se publican con autorización del responsable. El acceso a CDSE se rige por las condiciones de la cuenta de cada usuario.
