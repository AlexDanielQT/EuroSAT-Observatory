# Metodología experimental

## Pregunta y muestra

Se compararon clasificadores de cobertura y uso del suelo sobre [EuroSAT RGB](https://github.com/phelber/EuroSAT), de Helber, Bischke, Dengel y Borth. Cada ejemplo es un parche de Sentinel-2 de 64 × 64 con una etiqueta global entre diez categorías. La numeración de 0 a 9, los nombres originales y sus traducciones se conservan en el [manifiesto de R2](../backend/assets/modelo.json).

La comprobación de las particiones originales registró 27 000 imágenes, huellas de píxeles únicas y 26 992 grupos sin cruce entre particiones. Los grupos evitan compartir sus miembros entre conjuntos. Esta comprobación no establece independencia espacial entre regiones.

| Partición | Parches | Uso |
|---|---:|---|
| Entrenamiento | 18 896 | Ajuste de los sistemas originales |
| Validación | 4054 | Selección de sistema y ejecución representativa |
| Prueba | 4050 | Evaluación final de decisiones congeladas |

## Sistemas y selección

- **B0 y B1** miden el rendimiento de elegir la clase mayoritaria y de utilizar descriptores HOG con regresión logística.
- **N1 y N2** comparan un perceptrón multicapa con una red convolucional personalizada.
- **R0, R1 y R2** comparan ResNet18 desde cero, con extractor congelado y con ajuste fino.
- **T1** aporta una referencia de atención visual mediante ViT-Tiny con ajuste fino.

Cada línea base aporta una ejecución. Cada red aporta tres, con semillas 0, 1 y 2. En total se registraron 20 ejecuciones. Se comparó el F1 macro medio en validación. Para la ejecución representativa se utilizó el F1 macro de validación, con desempate por menor pérdida logarítmica y luego menor semilla. La [tabla pública](../README.md#resultados-experimentales) procede de [metricas.json](../backend/assets/metricas.json). Los campos `val` y `test` son F1 macro. `accuracy` es la exactitud en prueba y `std` la desviación estándar muestral del F1 macro de prueba, ausente para las líneas base.

El F1 macro promedia el F1 de las diez clases con igual peso. La exactitud es la fracción de parches con acierto. Para las redes se promedian las métricas de las semillas. La desviación entre semillas no constituye un intervalo de confianza sobre la población ni mide la transferencia geográfica.

## Interpretación de R2

El sistema elegido fue R2. Su F1 macro medio de prueba fue 0,9815516907105962. La aplicación ejecuta **una sola ResNet18** de 11 181 642 parámetros, semilla 2, época 18. Los identificadores y el SHA-256 del artefacto se detallan en [Instalación](INSTALACION.md#2-checkpoint-r2).

| Partición del representante | Aciertos | Errores | Exactitud | F1 macro |
|---|---:|---:|---:|---:|
| Validación | 4006 | 48 | 0,9881598421312284 | 0,9876118697685424 |
| Prueba | 3985 | 65 | 0,9839506172839506 | 0,9831145638448346 |

La evaluación histórica utilizó CUDA con precisión mixta. El observatorio ejecuta CPU FP32. El preprocesamiento local parte de RGB uint8, ordena NCHW, divide por 255 e interpola bilinealmente a 224 × 224 con `align_corners=False`. Las medias son [0.485, 0.456, 0.406] y las desviaciones [0.229, 0.224, 0.225]. El orden visual por puntuación mantiene los ID originales.

Las puntuaciones softmax carecen de calibración posterior. Los diagramas del laboratorio describen el comportamiento observado. Grad-CAM pondera las activaciones de `layer4` con gradientes del logit objetivo. Su rejilla de 7 × 7 se normaliza por imagen y clase. El mapa ampliado no expresa probabilidades por píxel, causalidad ni magnitudes absolutas comparables.

## Reproducción y límites

| Material | Qué permite contrastar |
|---|---|
| Métricas, manifiesto y documentación públicos | Comparación agregada, redondeo de indicadores, identidad de R2 y protocolo |
| Diez [ejemplos de validación](../backend/assets/ejemplos/) y [controles](../tests/validation_r2.json) | Con el checkpoint autorizado, 100 puntuaciones y diez ganadoras. La paridad binaria de [Grad-CAM](../tests/gradcam_r2.json) requiere el entorno de referencia |
| Catálogo detallado autorizado | Curvas originales de R2 semilla 2, confusión, calibración y análisis interno de errores. La distribución pública excluye el catálogo y las tablas individuales |
| [Escena de Puno](INTEGRACION_COPERNICUS.md#demostración-en-puno) | Demostración de adquisición, control de calidad y clasificación de parches, sin exactitud de campo medida |

El campo `source` en los dos JSON de regresión identifica la copia de referencia distribuida en v2.0.0. La identidad del modelo se comprueba mediante `checkpoint_sha256`.

Los ejemplos sirven para regresión y no reemplazan la prueba completa. El repositorio no incluye los materiales necesarios para repetir el entrenamiento ni recomputar todas las métricas desde predicciones individuales. La transformación de Sentinel Hub y la clasificación de escenas se describen en la [guía geográfica](INTEGRACION_COPERNICUS.md). La resolución espacial común no garantiza equivalencia radiométrica. No se extrapola el 98,40 % a Perú.
