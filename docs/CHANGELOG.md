# Changelog

All notable changes to AiScan will be documented in this file.
Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)

## [Unreleased]

## [9.1] - 2026-12-31

### Added

- Ajuste «Dar por pagadas las formas de pago con plazo 0», activado por defecto. Al desactivarlo, solo quedan pagadas las facturas cuya forma de pago tenga «Pagado» en su ficha, y el recibo de las demás conserva el vencimiento de la factura (#168).

### Fixed

- La revisión propone la forma de pago de la ficha del proveedor en lugar de la predeterminada de la empresa, también al buscarlo a mano, elegirlo entre varios candidatos o enlazarlo por su CIF. Si el usuario elige otra, se respeta aunque después cambie de proveedor (#166).

## [9.0] - 2026-12-10

### Changed

- Las facturas se importan en la divisa predeterminada de la empresa sin convertir los importes extraídos. La divisa original se conserva en las observaciones y en un aviso, la factura queda editable cuando no coincide para revisar los importes antes de contabilizarla, y los precios de compra del proveedor no se actualizan con importes sin convertir (#162).

## [8.9] - 2026-11-22

### Added

- `InvoiceEnricher`: el emparejado de proveedor, artículos y facturas duplicadas del análisis sale del controlador a un servicio público, para que otros plugins (como AIScanConnect) no tengan que copiarlo (#151).
- `InvoiceMapper` acepta `'unlinked' => true` en una línea para importarla sin artículo, y `'_idfile'` para enlazar a la factura un adjunto que ya existe sin copiarlo (#151).
- Sección «Integración con otros plugins» en el README con las clases que se mantienen estables, y un test que las usa como lo hacen esos plugins (#151).

### Fixed

- Con el proveedor reconocido, una línea cuya descripción coincide con un único artículo se enlaza a ese artículo y no al producto habitual del proveedor.
- Analizar sin un país configurado ya no deja el país vacío en los ajustes en memoria; FacturaScripts usaba ese valor para cargar los datos iniciales de tablas nuevas (impuestos, productos) y elegía los de otro país.
- El recargo de equivalencia de cada línea es el de su impuesto definitivo, y no el del impuesto con el que se creó la línea; un recargo explícito se respeta, también con coma decimal (#157).
- En la revisión, los totales incluyen el recargo de equivalencia, y «Más opciones» permite ver y corregir el % de recargo de cada línea (#157).
- Los modelos GPT-6 y posteriores reciben `max_completion_tokens` en lugar de `max_tokens` y no reciben `temperature`, que devolvían un error HTTP 400 (#155).
- La vista previa del PDF en navegadores móviles sin visor de PDF muestra un enlace para abrir el archivo en lugar de un recuadro vacío (#150).

## [8.8] - 2026-10-20

Correcciones de la revisión del equipo de FacturaScripts para el catálogo.

### Security

- El historial escapa el HTML de nombres de archivo, proveedores, números y descripciones, y recorta cada texto a la longitud de su columna (#129).
- Las acciones de AiScan que escriben datos o llaman a la IA exigen el token del formulario (`multireqtoken`) (#129).
- El historial de importaciones es de solo lectura también por POST: rechaza `save`, `insert` y `delete`, y ya no muestra el botón de guardar (#129, #147).
- Gemini recibe la clave API en la cabecera `x-goog-api-key`, no en la URL (#130).

### Added

- Tarea cron que borra cada hora los temporales de `MyFiles/aiscan_tmp` de más de 24 horas (#130).
- Claves foráneas e índices en el historial (lote → documentos → líneas) y en los alias de proveedor; al actualizar se borran antes las filas huérfanas (#136).
- Aviso cuando la factura trae una divisa que no existe en FacturaScripts (#134).
- Si se intenta crear un proveedor con un CIF que ya existe, se enlaza el existente (#134).
- La zona de subida se puede usar con el teclado (#135).
- `make js` y pruebas que comprueban que el JS publicado coincide con sus fuentes y que todas sus traducciones existen (#137, #147).

### Changed

- El JS de la pantalla de revisión se divide en fragmentos en `Assets/JS/workflow/` y se genera con `make js` (#137).
- Los cuatro buscadores (producto predeterminado, modal de producto, producto de la línea y proveedor) comparten un único código, y ninguno pinta resultados viejos encima de los nuevos (#147).
- El proveedor solo se empareja automáticamente si coincide el nombre o la razón social completa; los parecidos quedan como sugerencias (#134).
- Se usan las clases `Dinamic\Lib` para `Calculator`, `ReceiptGenerator` y `RegimenIVA` (#136).
- El ZIP de la release ya no incluye archivos de desarrollo (`.agents/`, `AGENTS.md`, `GEMINI.md`, `FORJA.md`, `docker/`, `docs/`) (#136).

### Fixed

- El IVA que falta en una línea se infiere del desglose; una línea con tipo y sin código usa el impuesto de ese tipo, y en modo total la base ya no es el total con IVA (#131).
- `ProductMatcher` y el historial leen `referencia` y `descripcion`, así que las líneas sin referencia ya no acaban siempre en el producto habitual del proveedor (#132).
- El estado «Recibida» se busca por sus propiedades y no por el nombre, que cambia con el idioma (#133).
- Si la importación falla a medias, la factura se descarta en vez de quedarse grabada y duplicarse al reintentar; el documento escaneado sigue disponible (#133).
- La pantalla de revisión ya no repinta el documento abierto mientras se analizan otros, ni rompe un modal abierto (#135).
- Los importes se leen bien en cualquier idioma («1,234.56», «1 234,56»…) (#135).
- Los errores HTTP de las peticiones se tratan como error en lugar de como respuesta válida (#135).
- Traducciones que faltaban (`discarded`, `imported`, `permission-denied`, el enlace al historial) y el tipo de importación del historial (#136, #147).

## [8.7] y anteriores

### Added

- Añade pruebas de los endpoints, vistas, importación, adjuntos y proveedores con transporte simulado; exige 90 % de cobertura PHP en CI y publica el reporte en Codecov.

- **Varios modelos por proveedor** (#89): los campos `openai_model`,
  `gemini_model`, `mistral_model`, `grok_model` y `custom_model` aceptan una
  lista separada por comas; el primer modelo de la lista es el predeterminado.
- La pantalla de escaneo tiene un selector **Modelo de IA** con las
  combinaciones `Proveedor — Modelo` disponibles, preseleccionando la
  predeterminada.
- **Re-analizar** es ahora un botón dividido: el botón repite el modelo usado y
  el desplegable permite re-analizar esa factura con cualquier otro modelo
  configurado, sin volver a subir el documento ni cambiar la configuración.
- Las respuestas de análisis incluyen `_model` además de `_provider`, para que
  la ficha indique con qué modelo se analizó.
- **xAI Grok** como proveedor de primera clase (`grok_api_key` / `grok_model`,
  default `grok-4.5`). Docker acepta `XAI_API_KEY`. También se puede seguir
  usando Grok vía endpoint compatible con OpenAI (`https://api.x.ai/v1`).

### Changed

- Sube `min_version` a 2025.7: la pantalla de escaneo usa `Controller::view()`, que no existe en versiones anteriores del núcleo.
- Las peticiones Chat Completions adaptan `temperature` / `max_tokens` /
  `max_completion_tokens` al modelo (GPT-5 y o-series no envían `temperature`).
- Gemini construye `generationConfig` según la familia del modelo: Gemini 3.x
  usa `thinkingLevel` y omite `temperature`; Gemini 2.5 Flash sigue pudiendo
  desactivar thinking con `thinkingBudget: 0`.

### Fixed

- Replace removed `toolBox()->i18nLog()` with `Tools::log()` when validating scan logs on FacturaScripts 2025+.

- **Totales inflados en facturas por arancel** (#97): en una minuta de
  honorarios del Registro Mercantil la columna «Honorarios» es la tarifa
  unitaria y no cuadra con la columna «Total» porque se aplican reducciones
  (R.D.L. 6/1999 y 6/2000). AiScan recalculaba la factura como
  `cantidad × tarifa` y salía una base de 63,13 € y un total de 67,55 €, en
  lugar de los 54,47 € y 58,28 € impresos en el documento. Ahora se pide a la
  IA el importe impreso de cada línea (`pvptotal`) y, cuando esos importes
  reproducen la base imponible declarada mejor que los precios unitarios, el
  precio unitario se recalcula a partir del importe de la línea.

- **Importación fallida con "No se pudieron calcular las líneas"** (#93): la IA
  puede devolver en la línea un `codimpuesto` que no existe en la instalación
  (p. ej. `IGICEXENTO` en una factura exenta de IGIC) o el texto legal completo
  en `excepcioniva`. Al grabar la línea saltaba la clave ajena contra
  `impuestos` (o el texto excedía la columna), la factura quedaba en boceto a
  0 € y sin pagar, y el error no decía nada. Ahora el código de impuesto se
  valida contra los impuestos instalados, la excepción de IVA solo se acepta si
  es uno de los códigos del core, el mensaje incluye el error real y la cabecera
  creada se deshace en lugar de dejar el boceto huérfano. El respaldo por tipo
  nunca cruza regímenes fiscales (IVA / IGIC / IPSI): se descartan primero los
  impuestos que no son del régimen de la empresa y solo vale si queda
  exactamente uno; si no, se corta el import con un mensaje en vez de elegir uno
  al azar. Además,
  al reimportar sobre una factura existente, guardar la cabecera y sustituir las
  líneas es ahora atómico: si falla, la factura conserva sus líneas y el número,
  la fecha y las observaciones anteriores.
- **404 al abrir el historial de importaciones** (#93): `ModelClass::url()`
  concatena el prefijo de listado con el nombre del modelo, así que el enlace
  apuntaba a `ListAiScanHistoryAiScanImportBatch`. Ahora devuelve
  `ListAiScanHistory`.
- **Gemini 3.x HTTP 400 INVALID_ARGUMENT**: el plugin enviaba siempre
  `temperature: 0` y `thinkingConfig.thinkingBudget: 0`, argumentos inválidos
  en `gemini-3.6-flash`, `gemini-3.1-pro` y el resto de Gemini 3. No había
  lista blanca de modelos: el identificador ya era texto libre. También se
  ignoran las partes `thought` de la respuesta para no mezclar el razonamiento
  con el JSON extraído.

- **Convertir imagen a PDF no cambiaba el nombre** (#80): tras marcar la
  casilla, el análisis y el adjunto seguían mostrando `factura.jpeg` porque el
  cliente no aplicaba el `original_name` del servidor. Ahora la revisión, el
  resumen de importación y el archivo adjunto usan `factura.pdf`. También se
  invalida la caché del JS al cambiar el fichero (la versión del plugin sigue
  en 1.0).
- **Cola de archivos en la subida** (#84): al elegir o soltar más ficheros se
  añaden a la lista en vez de sustituirla. Cada uno tiene un botón para
  quitarlo si se ha añadido por error. La cola se bloquea al pulsar
  «Subir y analizar» para no añadir ni quitar durante la subida.
- **Cantidad 0 en líneas de prepago/abono** (#82): al importar, `cantidad = 0`
  (p. ej. línea de «ya pagado» de Leroy Merlin) se conservaba como 1 porque
  `empty(0)` en PHP es verdadero y el mapper forzaba `max(1, cantidad)`.
  Solo se usa 1 si la cantidad falta; 0 y precios negativos se importan tal cual
  (también si la línea no tiene descripción).
- **No importar sin datos vitales** (#78): si faltan número, fecha, nombre del
  proveedor o CIF/NIF (y no hay proveedor emparejado), se desactiva «Marcar como
  lista para importar», se bloquea la aprobación en lote y el servidor rechaza la
  importación. Se muestra un aviso recomendando completar los campos o
  re-analizar (con otro proveedor de IA si conviene).
- **Producto predeterminado del proveedor** (#76): un único control de búsqueda y
  selección (sin campo «Referencia» ni botón de guardado separados), se guarda al
  elegir el producto, se puede limpiar con ×, teclado usable (↑/↓/Enter/Esc) y
  textos traducidos vía `window.aiscanI18n` (ya no se muestran claves internas).
- **Códigos de excepción de IVA obsoletos** (#95): el desplegable de la pantalla
  de revisión estaba codificado a mano con la lista antigua
  (`ES_PASSIVE_SUBJECT`, `ES_ART_7`, `ES_N1`…). FacturaScripts 2026 los renombró
  (`ES_84`, `ES_7`, `ES_OTHER_NOT_SUBJECT`…) y solo los migra una vez, así que lo
  que guardaba AiScan ya no se reconocía: el editor de la factura perdía el valor
  al guardar y el PDF imprimía el código en crudo. Ahora la lista la envía el
  core (`RegimenIVA::allExceptions()`), válida tanto en 2025 como en 2026.

### Added

- **Convertir imagen a PDF** (#80): casilla opcional en la subida. La foto se
  envuelve en un PDF de una página (sin recorte de sombras) para escanearla y
  adjuntarla a la factura como PDF. Se aplica la orientación EXIF de los JPEG
  (fotos de móvil) y, si la conversión falla, se borran el temporal y el PDF
  parcial.
- **Descuento por importe o por %** (#81): en los tres puntos de cada línea se
  puede escribir el descuento en euros o en porcentaje; el otro valor se
  calcula solo. La IA puede devolver `dtoimporte` cuando el ticket descuenta
  dinero (p. ej. Leroy Merlin) y se convierte a `dtopor` para FacturaScripts.
- **Playground / Docker listos para facturar con IGIC**: `blueprint.json` configura empresa
  canaria, impuesto por defecto `IGIC7`, plan contable (`defaultplan`), formas de pago/serie
  y productos con IGIC; `docker/setup-aiscan.php` alinea empresa, defaults, **serie A**,
  **ejercicio abierto del año en curso** y plan contable en el stack local para poder crear
  asientos al importar facturas de compra.
- **Entrada manual ante fallo de IA** (#67): si el escaneo falla (red, HTTP, JSON inválido,
  sin API key) o el usuario elige «Entrada manual», el panel lateral se muestra vacío y
  editable con un aviso no bloqueante. El guardado/importación funciona igual que con
  datos escaneados.

### Added

- **Memoria de alias de proveedor** (#71): si el usuario corrige el proveedor en la revisión,
  se guarda una huella (CIF normalizado / nombre / IBAN / email → `codproveedor`) y en imports
  posteriores se reutiliza **antes** del matching difuso. Solo se escribe en elecciones
  explícitas (búsqueda, desambiguación, crear proveedor); nunca en auto-match.

### Fixed

- Matching de proveedor por CIF/NIF: normalización de formato (mayúsculas, espacios, puntos,
  guiones, prefijo `ES`) al comparar, compartida con las huellas de alias (#70 / #71)
- Producto por defecto del proveedor (#69): se recuerda y aplica en facturas siguientes
  (incluido modo total), se rellena al cargar/guardar el pin en la UI y se expone
  `_product_suggestion` aunque no haya líneas extraídas
- Producto habitual del proveedor (#53): limpia referencias inventadas por la IA, sugiere al
  elegir proveedor en la revisión, y si el histórico no tiene referencias enlazadas intenta
  emparejar por **descripción** de líneas anteriores
- Forma de pago duplicada (subida + revisión): solo se muestra en el panel de revisión (#57)
- Contado / tarjeta (plazo 0 o `FormaPago.pagado`) dejan la factura y los recibos como **pagados**,
  con vencimiento en la fecha de la factura, aunque el seed de FacturaScripts tenga `pagado=false` (#57)
- Badges de confianza: umbrales <50% rojo, 50–80% amarillo, ≥80% verde; si falta el CIF
  (u otro campo vacío) se muestra **0% en rojo** aunque la IA devuelva 70% (#56)
- Sin CIF/NIF del proveedor, el documento pasa a **necesita revisión** con aviso explícito (#56)

### Added

- **Modo mock de depuración** (sin IA): con `debug_mode` activo aparece el proveedor `mock` y
  un panel para elegir/rotar fixtures de `Test/fixtures/responses/`. Documentado en QUICKSTART
  y AGENTS.md. Sirve para validar UI y la sugerencia de producto (#53) sin claves API.
- Selector **Importar como proveedor / acreedor** en la pantalla de subida y en el panel de revisión.
  Al crear o reutilizar un tercero se aplica el flag `Proveedor.acreedor` de FacturaScripts, que decide
  la subcuenta contable especial (PROVEE vs ACREED). Cubre la parte contable de #58 y #59.
- Agent skills architecture in `.agents/` with 8 specialized skills (ADR-0001)
- ADR framework in `docs/adr/` for tracking architectural decisions
- This changelog

### Fixed

- Align AiScan image attachments with the core FacturaScripts upload flow so private `myft` URLs for JPG/JPEG
  use the same staging path as manual uploads
