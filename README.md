# AiScan para FacturaScripts

[![Probar en Playground](https://img.shields.io/badge/Playground-Probar%20ahora-007bff)](https://erseco.github.io/facturascripts-playground/?blueprint=https%3A%2F%2Fraw.githubusercontent.com%2Ferseco%2Ffacturascripts-plugin-AiScan%2Frefs%2Fheads%2Fmain%2Fblueprint.json)
[![Versión](https://img.shields.io/github/v/release/erseco/facturascripts-plugin-AiScan?label=versi%C3%B3n)](https://github.com/erseco/facturascripts-plugin-AiScan/releases/latest)
[![CI](https://github.com/erseco/facturascripts-plugin-AiScan/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/erseco/facturascripts-plugin-AiScan/actions/workflows/ci.yml)
[![Cobertura](https://codecov.io/gh/erseco/facturascripts-plugin-AiScan/branch/main/graph/badge.svg)](https://codecov.io/gh/erseco/facturascripts-plugin-AiScan)
[![FacturaScripts mínimo](https://img.shields.io/badge/dynamic/regex?url=https%3A%2F%2Fraw.githubusercontent.com%2Ferseco%2Ffacturascripts-plugin-AiScan%2Fmain%2Ffacturascripts.ini&search=min_version%5Cs*%3D%5Cs*(%5B%5Cd.%5D%2B)&replace=%E2%89%A5%20%241&label=FacturaScripts&color=007bff)](https://facturascripts.com)

Plugin de IA para importar facturas de proveedor en FacturaScripts. Sube uno o varios PDFs o imágenes, deja que la IA extraiga los datos y revísalos antes de crear las facturas de compra.

## Cómo funciona

AiScan tiene su propia pantalla dentro del menú **Compras**. Desde ella puedes subir uno o varios archivos a la vez (PDFs, imágenes), seleccionar el proveedor de IA y lanzar el análisis de todos los documentos en paralelo.

Cada documento se procesa de forma independiente y el resultado se presenta en un panel de revisión donde puedes validar o corregir proveedor, cabecera, impuestos y líneas antes de importar la factura. Si subes varios archivos, un asistente te guía documento a documento.

<p align="center">
  <img src=".github/screenshot.png" alt="Ventana de escaneo y revisión de factura" width="700">
</p>

## Características

- **Pantalla dedicada de importación**: accesible desde el menú de Compras, permite subir múltiples archivos de golpe
- **Procesamiento en paralelo**: analiza varios documentos simultáneamente para ahorrar tiempo
- **Asistente multi-documento**: navega entre los documentos subidos revisando y corrigiendo cada uno
- **Extracción asistida por IA**: soporta OpenAI, Google Gemini, Mistral, xAI Grok y endpoints compatibles con OpenAI
- **IA local en Google Chrome**: también puede usar la `Browser Prompt API` de Chrome para ejecutar el análisis en local, sin enviar la factura a servicios externos
- **Detalle de líneas editable**: modal de edición para cada línea con búsqueda de productos, impuestos, retenciones y descuento en % o en importe (se calcula el otro valor)
- **Detección de proveedores y productos**: empareja automáticamente proveedores por NIF/CIF o nombre, y busca productos existentes por SKU o descripción
- **Actualización opcional de stock y compra**: al importar puedes activar que las líneas actualicen existencias y datos de compra de productos ya vinculados
- **Validación y normalización**: revisa el esquema devuelto por la IA antes de mapearlo a la factura
- **Adjunta el original**: guarda el PDF o imagen subida como archivo adjunto de la factura; opcionalmente convierte fotos a PDF de una página antes de escanear y adjuntar
- **Prompt base + instrucciones adicionales**: el prompt de extracción se mantiene actualizado con cada versión del plugin; el usuario puede añadir instrucciones propias que se concatenan al prompt base
- **Compatibilidad**: FacturaScripts 2025.7 y PHP 8.1 o superior

## Configuración

Tras instalar el plugin, entra en **Administración > AiScan** desde el panel de administración.

<p align="center">
  <img src=".github/screenshot-settings.png" alt="Pantalla de configuración de AiScan" width="700">
</p>

- **Proveedor de IA predeterminado**: OpenAI, Google Gemini, Mistral, xAI Grok, un endpoint compatible con OpenAI o la `Browser Prompt API`
- **Modelos**: uno o varios identificadores de modelo separados por comas (campo de texto libre; no hay lista blanca).
  **El primero de la lista es el predeterminado** de ese proveedor. Ejemplos:
  - OpenAI: `gpt-5-nano, gpt-5, gpt-5.6`
  - Gemini: `gemini-2.5-flash-lite, gemini-3.6-flash, gemini-3.1-pro`
  - Grok: `grok-4.5, grok-4.6`

  Al analizar una factura se usa el proveedor predeterminado con el primer modelo de su lista, pero el
  selector **Modelo de IA** de la pantalla de escaneo permite elegir cualquier otra combinación
  `Proveedor — Modelo` sin tocar la configuración.
- **Peticiones en paralelo**: número máximo de documentos que se analizan simultáneamente
- **Dar por pagadas las formas de pago con plazo 0**: activada por defecto. Si la desactivas, solo quedan pagadas las facturas cuya forma de pago tenga «Pagado» en su ficha; útil si tienes transferencias o domiciliaciones con plazo 0
- **Modo depuración**: guarda más información en logs para diagnosticar respuestas del proveedor
- **Extensiones permitidas**: define qué tipos de archivo se aceptan
- **Instrucciones adicionales**: permite añadir indicaciones extra al prompt de extracción (se puede consultar el prompt base desde un botón en la misma pantalla)

## Proveedores compatibles

- **OpenAI**: requiere clave API de OpenAI. Los modelos GPT-5 / o-series usan `max_completion_tokens` y no envían `temperature`.
- **Google Gemini**: requiere clave API de Google AI Studio. Gemini 3.x (`gemini-3.6-flash`, `gemini-3.1-pro`, …) usa `thinkingLevel` y no envía `temperature` ni `thinkingBudget` (esos parámetros provocan HTTP 400).
- **Mistral**: requiere clave API de Mistral
- **xAI Grok**: requiere clave API de xAI (`XAI_API_KEY` en Docker). Endpoint `https://api.x.ai/v1`. También se puede usar como endpoint compatible con OpenAI.
- **OpenAI compatible**: válido para servicios como Ollama, LM Studio, xAI u otros endpoints con API compatible
- **Browser Prompt API (experimental)**: usa el motor de IA integrado en Google Chrome para procesar el documento en local, sin claves API ni envío de datos a la nube. Para usarlo necesitas una versión compatible de Google Chrome con las funciones de IA activadas. Más información: <https://developer.chrome.com/docs/ai/prompt-api>

## Uso

1. Ve a **Compras > AiScan** en el menú principal.
2. Sube uno o varios PDFs o imágenes.
3. Selecciona el modelo de IA (`Proveedor — Modelo`) o déjalo en el predeterminado.
4. El análisis se lanza automáticamente en paralelo.
5. Revisa los datos extraídos de cada documento: proveedor, cabecera, líneas e impuestos.
6. En el resumen de importación, activa opcionalmente la actualización de stock y datos de compra si quieres aplicar las líneas al almacén.
7. Corrige lo necesario y confirma para crear la factura de compra.
8. Si has subido varios archivos, el asistente te lleva al siguiente documento.

### Re-analizar con otro modelo

Si la extracción de una factura no es buena, no hace falta volver a subir el documento ni cambiar la
configuración del plugin:

- **Re-analizar** repite el análisis con el mismo modelo que se usó.
- La flecha del botón despliega la lista de modelos configurados: al elegir uno, esa factura se vuelve
  a analizar con él (se mantiene el modo líneas / totales). El pie del documento indica siempre con qué
  modelo se analizó, y el resultado se revisa antes de importar.

## Detección de proveedores y productos

AiScan intenta emparejar automáticamente el proveedor extraído con los proveedores existentes en FacturaScripts, primero por NIF/CIF y después por nombre. Si hay varias coincidencias, permite elegir el proveedor correcto.

También intenta reutilizar productos existentes a partir del SKU o de la descripción de las líneas cuando encuentra una coincidencia clara. El usuario puede buscar y seleccionar manualmente un producto desde el modal de detalle de cada línea.

## Integración con otros plugins

AiScan se centra en extraer los datos de la factura y crear la factura de proveedor. La recepción por correo, el
análisis en segundo plano y la bandeja de documentos los cubre [AIScanConnect](https://facturascripts.com/plugins/aiscanconnect),
un complemento de otro desarrollador que funciona sobre AiScan.

Los plugins que usan AiScan pueden contar con estas clases de `Lib/`. Un cambio incompatible en ellas se anotará en el
CHANGELOG, y `Test/main/AddonContractTest.php` comprueba que siguen funcionando tal y como las usan esos plugins.

| Clase | Uso estable |
|---|---|
| `AiScanSettings` | `isEnabled()`, `getDefaultProvider()`, `getDefaultModel($provider)`, `getMaxUploadSizeMb()`, `getAllowedExtensions()` |
| `ExtractionService` | `getAvailableModels()`; `extractFromFile($path, $mime, $provider, $importMode, $historicalContext, $mockFixture, $model)` devuelve una factura o `['_multi_invoice' => true, 'invoices' => [...]]` |
| `InvoiceEnricher` | `enrich($invoice)` empareja proveedor, artículos y duplicados; `findDuplicateInvoice($invoice)` |
| `SupplierMatcher` | `findMatch($supplier)` devuelve `match_status`, `supplier`, `candidates` y `match_source` |
| `ProductMatcher` | `findReference($line, $suggestedReference)`; se puede heredar |
| `HistoricalContextService` | `buildContext($codproveedor)`, `formatForPrompt($context)`, `getSuggestedProduct($codproveedor)` |
| `SchemaValidator` | `completeMatchedSupplierTaxId($invoice, $taxId)` |
| `InvoiceMapper` | constructor con `productMatcher:`; `mapToInvoice($invoice, $invoiceId, $importMode, $updateStock)` devuelve `success`, `invoice_id`, `errors` y `warnings` |
| `ImageToPdfConverter` | `isConvertibleImage($mime)`, `convert($path, $mime, $originalName)` |

Para los plugins que revisan la extracción por su cuenta, `mapToInvoice` acepta además:

- `'unlinked' => true` en una línea: se importa sin artículo, sin buscar coincidencias ni usar el producto habitual del
  proveedor.
- `'_idfile' => <id>`: enlaza a la factura un `AttachedFile` que ya existe, sin copiarlo, en lugar del temporal de
  `_upload`.

La versión de `facturascripts.ini` solo es la real en el ZIP de cada release; en el código fuente pone `1.0`. Si tu plugin
comprueba la versión de AiScan, instálalo desde el ZIP.

## Instalación

1. Descarga el ZIP desde [Releases](../../releases/latest)
2. Ve a **Panel de Admin > Plugins** en FacturaScripts
3. Sube el archivo ZIP y activa el plugin
4. Entra en **Administración > AiScan** y configura el proveedor de IA que quieras usar

## Requisitos

- FacturaScripts 2025.7 o superior
- PHP 8.1 o superior

## Solución de problemas

### Enlaces privados `myft` para JPG/JPEG

AiScan ahora adjunta imágenes siguiendo el mismo flujo base que usa FacturaScripts al subir archivos desde la
biblioteca: el archivo se coloca temporalmente en `MyFiles/` y después `AttachedFile` lo mueve a la carpeta
fechada definitiva. Esto evita diferencias de ruta entre las imágenes importadas por AiScan y los adjuntos
creados manualmente.

Si en Hostinger/LiteSpeed un JPG/JPEG sigue fallando con `El token de acceso ... no es válido o ha caducado`,
el problema ya no está en AiScan sino en la capa de hosting. En ese caso:

- mantén `MyFiles` privado;
- excluye `/MyFiles/` de la caché/optimización de imágenes de LiteSpeed;
- asegúrate de que el servidor preserva el parámetro de consulta `myft` en las peticiones de imágenes.

## Desarrollo

- `make upd` — arranca los contenedores Docker
- `make lint` — comprueba el estilo de código
- `make format` — corrige automáticamente el estilo
- `make test` — ejecuta los tests unitarios
- `make package VERSION=1.0.0` — genera el ZIP de distribución

## Licencia

LGPL-3.0. Ver [LICENSE](LICENSE) para más detalles.
