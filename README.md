# EuroSAT Observatory

Comparative neural network study for Sentinel-2 land cover classification using EuroSAT, with ResNet18 inference, Grad-CAM and geographic scene analysis.

**Clasificación de imágenes de Sentinel-2 con redes neuronales** · v2.0.0

¿Cómo cambia el rendimiento al pasar de descriptores clásicos a una CNN, una ResNet18 o un transformer? Este proyecto compara ocho sistemas sobre 27 000 parches RGB de EuroSAT. Una aplicación local permite inspeccionar las predicciones, explorar Grad-CAM y clasificar escenas por parches.

[Metodología](docs/METODOLOGIA.md) · [Instalación](docs/INSTALACION.md) · [Demostración en Puno](docs/INTEGRACION_COPERNICUS.md#demostración-en-puno) · [Cita](CITATION.cff)

## Resultados experimentales

**ResNet18 con ajuste fino (R2)** obtuvo el mayor F1 macro medio en validación, 98,61 %. La comparación incluye dos líneas base y seis redes, con tres semillas por red. La selección se hizo con validación. La prueba quedó reservada para la evaluación final.

| ID | Sistema | F1 macro validación (%) | F1 macro prueba (%) | Exactitud prueba (%) |
|---|---|---:|---:|---:|
| B0 | Clase mayoritaria | 1,99 | 2,00 | 11,09 |
| B1 | HOG + regresión logística | 65,51 | 66,04 | 67,70 |
| N1 | MLP | 63,23 | 62,18 | 63,46 |
| N2 | CNN personalizada | 93,03 | 93,23 | 93,46 |
| R0 | ResNet18 desde cero | 95,56 | 94,91 | 95,09 |
| R1 | ResNet18 congelada | 93,08 | 92,36 | 92,61 |
| **R2** | **ResNet18 fine-tuning** | **98,61** | **98,16** | **98,23** |
| T1 | ViT-Tiny fine-tuning | 98,46 | 98,13 | 98,21 |

Cada fila de red muestra la **media de tres ejecuciones**. Las líneas base tienen una ejecución. Cifras redondeadas a dos decimales desde [las métricas originales](backend/assets/metricas.json). La diferencia entre R2 y ViT-Tiny es pequeña y no establece superioridad estadística.

### Modelo desplegado

La aplicación ejecuta **R2, semilla 2, época 18**. Este checkpoint obtuvo **98,40 % de exactitud** y **98,31 % de F1 macro** en los 4050 parches de prueba, con 3985 aciertos y 65 errores. Los [resultados del checkpoint](backend/assets/modelo.json) corresponden a una sola ejecución. Las puntuaciones softmax se muestran sin calibrar.

## Demostración

![Clasificación por parches de una escena de Puno e inspección de las diez puntuaciones](docs/evidencias/fase-04-3/puno-mosaico.png)

En Puno, Perú, el sistema descargó una escena Sentinel-2B L2A de 512 × 512 píxeles del 14 de julio de 2025. Se clasificaron 64 parches de 64 × 64. El [mapa](docs/evidencias/fase-04-3/puno-clasificacion.png) y la [explicación de un parche](docs/evidencias/fase-04-3/puno-gradcam.png) muestran el flujo completo.

Contains modified Copernicus Sentinel data 2025. Cartografía © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).

**Límite de interpretación.** Perú está fuera del dominio geográfico evaluado. Los 64 resultados describen decisiones de R2, sin etiquetas de referencia para medir su exactitud local. El mosaico no equivale a segmentación semántica ni acredita superficies. Grad-CAM indica activación relativa por clase y no demuestra causalidad.

## Qué se puede reproducir

| Acceso | Contenido |
|---|---|
| Incluido en el árbol preparado | Código, métricas agregadas, manifiesto del modelo, diez ejemplos de validación, controles numéricos, pruebas y capturas públicas. Se puede compilar la interfaz y probarla con respuestas simuladas |
| Restringido y necesario para iniciar la API | Checkpoint R2 verificado por SHA-256. Habilita inferencia local, lotes, historial, explicación y escenas sin conexión externa |
| Restringido y opcional | El catálogo detallado de **Laboratorio → Experimentos** requiere el paquete autorizado. La distribución pública excluye originales, predicciones individuales y el catálogo |
| Servicio externo opcional | Selección con Leaflet y OpenStreetMap. La consulta y descarga de escenas requieren credenciales propias de [Copernicus Data Space](docs/INTEGRACION_COPERNICUS.md) |

El proyecto conserva resultados experimentales congelados. Los materiales públicos permiten revisar el protocolo y las métricas. La reproducción íntegra del entrenamiento requiere recursos adicionales.

## Checkpoint R2

El servidor necesita los pesos autorizados de R2. La [guía del checkpoint](docs/INSTALACION.md#2-checkpoint-r2) detalla cómo identificarlos y validar su SHA-256. Sin ellos puedes revisar las métricas, compilar la interfaz y ejecutar las pruebas con respuestas simuladas.

## Ejecutar y revisar

El backend usa FastAPI, PyTorch en CPU, PyProj y SQLite. El cliente usa React, TypeScript, Vite, Tailwind CSS, shadcn/ui y Recharts. Sigue la [guía de Windows y Linux](docs/INSTALACION.md) para instalar, verificar los activos, iniciar en `127.0.0.1` y ejecutar las pruebas. Consulta las [pruebas de regresión](docs/INSTALACION.md#5-pruebas-de-regresión) y el [código de v2.0.0](https://github.com/AlexDanielQT/EuroSAT-Observatory/tree/v2.0.0).

## Autoría y uso

Autor del software · [AlexDanielQT](https://github.com/AlexDanielQT). Para citar la aplicación usa [CITATION.cff](CITATION.cff). Cita también el [trabajo de Helber et al. sobre EuroSAT](https://github.com/phelber/EuroSAT) cuando utilices sus datos.

El código propio se ofrece bajo [MIT](LICENSE). Las imágenes, la cartografía, las fuentes y las dependencias se rigen por sus [avisos de terceros](THIRD_PARTY_NOTICES.md). React Leaflet aplica condiciones adicionales de uso. Consulta la [política de seguridad](SECURITY.md) y el [registro de cambios](CHANGELOG.md).
