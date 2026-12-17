# Seguridad

## Comunicar un problema

Para la serie 2.x, usa **Security → Report a vulnerability** en el [repositorio](https://github.com/AlexDanielQT/EuroSAT-Observatory) si el responsable ha habilitado los [informes privados de GitHub](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability). Si esta opción no está disponible, solicita al responsable un canal privado mediante una incidencia que solo pida contacto. Evita divulgar en público detalles de vulnerabilidades, claves, tokens, rutas personales, escenas, coordenadas o datos del historial.

Incluye versión, entorno, impacto y pasos mínimos con datos sintéticos. No se garantiza un plazo de respuesta. Si una credencial queda expuesta, revócala en el proveedor y revisa su uso. Retirarla de la copia más reciente no la invalida.

## Operación local

- Escucha en `127.0.0.1` con un proceso. La API permite consultar y eliminar historial sin autenticación. No la expongas mediante túneles ni servidores públicos.
- Obtén el checkpoint de una fuente autorizada y verifica el tamaño y SHA-256 [documentados](docs/INSTALACION.md) antes de cargarlo. No desactives los controles ni sustituyas los archivos de referencia.
- Mantén las credenciales CDSE exclusivamente en el proceso servidor. El acceso al mapa y las solicitudes del proveedor revelan información geográfica a servicios externos. Usa la vía local para escenas sensibles.
- Mantén bases, catálogos y originales fuera de Git y del directorio público. Revisa las exportaciones y las capturas antes de compartirlas. Para las pruebas utiliza `EUROSAT_DB` temporal y `EUROSAT_CAPTURE=0`.
