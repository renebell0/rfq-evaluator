# Evaluador RFQ · Generadores ISO 8528

**Demo en vivo (Cloudflare Pages):** https://rfq-evaluator.pages.dev/

Aplicación de evaluación técnico-comercial para cotizaciones de grupos electrógenos bajo norma **ISO 8528**, diseñada con arquitectura híbrida de **extracción asistida por IA en el Edge** y **motor de evaluación 100% determinista**.

---

## 1. Arquitectura: Separación IA vs. Motor Determinista

El sistema separa estrictamente la **extracción de datos no estructurados** de la **lógica de decisión financiera y normativa**:

| Capa | Responsabilidad | Tecnología |
| :--- | :--- | :--- |
| **Extractor Edge (Opcional)** | Extrae campos estructurados (`ExtractedQuoteData`) y cita literal (`sourceExcerpt`) desde texto libre. **Nunca** calcula FX, **nunca** valida ISO 8528 y **nunca** rankea ofertas. | Cloudflare Pages Function (`functions/api/extract.ts`) + `gemini-2.5-flash` (`temperature: 0`, `responseSchema` estricto). |
| **Extractor Determinista Local** | Parser local sin IA (`src/domain/localExtractor.ts`) que actúa automáticamente cuando no hay `GEMINI_API_KEY`, en desarrollo local con Vite, o ante cualquier fallo/timeout de red. | TypeScript puro + expresiones regulares auditables. |
| **Motor Determinista** | Deduplicación previa por huella SHA-256 canónica (`src/domain/fingerprint.ts`), validación estricta **ISO 8528** (`kW` + `COP`, sin asumir factores de potencia ni equivalencias `PRP -> COP`), conversión FX configurable, detección de brechas (*gaps*), ranking ascendente por USD normalizado, generación de borradores RFI y exportación `.md`/`.json`. | TypeScript puro (`src/domain/evaluator.ts`, `rfiGenerator.ts`, `exporters.ts`). |
| **Interfaz Back-Office** | Matriz comparativa tabular, fila desplegable con trazabilidad (`sourceExcerpt`, método `AI_EDGE`/`LOCAL_FALLBACK`, hash SHA-256), borradores RFI editables con bloqueo de envío y bitácora de auditoría. | React 19 + Vite + TypeScript. |

---

## 2. Ejecución Local

### Requisitos previos
- Node.js 20+ y npm.

### Instalación y pruebas
```bash
npm install
npm test
```

### Desarrollo (Frontend + Fallback Determinista Local)
```bash
npm run dev
```
En modo `vite` puro, las llamadas a `POST /api/extract` conmutan automáticamente y de forma transparente al extractor determinista local (`LOCAL_FALLBACK`).

### Desarrollo Full-Stack con Cloudflare Pages Functions
Para probar `functions/api/extract.ts` localmente con Wrangler:
1. Copia `.env.example` a `.dev.vars` y asigna tu clave `GEMINI_API_KEY=...` (`.dev.vars` está ignorado por Git vía `*.local` / `.env` o asegúrate de no commitearlo).
2. Compila el frontend y levanta Pages Dev:
```bash
npm run build
npx wrangler pages dev ./dist
```

---

## 3. Despliegue en Cloudflare Pages (Free) + GitHub CI/CD

1. **Conectar repositorio en Cloudflare Dashboard**:
   - Ve a **Workers & Pages** → **Create** → **Pages** → **Connect to Git**.
   - Selecciona tu repositorio de GitHub y la rama de producción (`main`).
2. **Configuración de Build**:
   - **Framework preset**: `Vite` (o `None`).
   - **Build command**: `npm run build`
   - **Build output directory**: `dist` (alineado con `wrangler.jsonc`: `"pages_build_output_dir": "./dist"`).
3. **Configurar `GEMINI_API_KEY` como Secret (Obligatorio para modo `AI_EDGE`)**:
   - En el proyecto de Cloudflare Pages, ve a **Settings** → **Environment variables**.
   - Añade la variable `GEMINI_API_KEY` en **Production** (y **Preview** si deseas) marcando la opción **Encrypt** (*Secret*).
   - Si no se configura `GEMINI_API_KEY`, la función Edge responde `200 OK` con `{ mode: "LOCAL_FALLBACK", reason: "NO_API_KEY_CONFIGURED", extracted: null }` y la aplicación opera sin errores usando el motor local.
4. **CI/CD automático**:
   - Cada `push` a `main` dispara automáticamente el build de Vite y el despliegue de `dist/` junto con `functions/api/extract.ts`.

---

## 4. Análisis de Seguridad

- **Zero-Secrets Frontend**: `GEMINI_API_KEY` solo se lee en `context.env.GEMINI_API_KEY` dentro de la Pages Function en el servidor. Nunca se usa el prefijo `VITE_` ni se expone en el bundle del cliente, y la clave se envía en el header `x-goog-api-key` (nunca en query params de URL).
- **Sanitización de Delimitadores XML (Anti-Prompt Injection)**: Antes de enviar el texto del proveedor a Gemini, `functions/api/extract.ts` neutraliza cualquier etiqueta `<supplier_quote>` o `</supplier_quote>` (case-insensitive) presente en el texto no confiable y encapsula el contenido dentro de `<supplier_quote>...</supplier_quote>`, instruyendo al modelo a tratarlo exclusivamente como datos.
- **Validación de Entrada y Límites**: El endpoint exige método `POST`, `Content-Type: application/json`, texto no vacío y tamaño máximo de `16.384` caracteres (`HTTP 413` si se excede).
- **Verificación Anti-Alucinación (`sourceExcerpt`)**: El servidor verifica que el fragmento `sourceExcerpt` devuelto por Gemini exista realmente dentro del texto original (coincidencia literal o normalizada en espacios/mayúsculas). Si no coincide, descarta la salida de la IA y conmuta a `LOCAL_FALLBACK`.
- **Human-in-the-Loop (Send Lock)**: Los borradores RFI generados para proveedores con brechas o regímenes no comparables mantienen el botón **"Enviar correo"** permanentemente deshabilitado (`disabled` + candado). El operador humano debe revisar, editar si es necesario y copiar el borrador manualmente.

---

## 5. Manejo de Errores y Fallback Automático

La función `POST /api/extract` está diseñada para **nunca romper la interfaz**:
- Sin `GEMINI_API_KEY`: devuelve `{ mode: "LOCAL_FALLBACK", reason: "NO_API_KEY_CONFIGURED", extracted: null }`.
- Timeout de red (`> 8s` vía `AbortController`): devuelve `{ mode: "LOCAL_FALLBACK", reason: "GEMINI_TIMEOUT_8S", extracted: null }`.
- Cuota agotada (`HTTP 429`) o errores de proveedor (`5xx`): devuelve `{ mode: "LOCAL_FALLBACK", reason: "GEMINI_RATE_LIMITED_429" | "GEMINI_UPSTREAM_*", extracted: null }`.
- JSON inválido, esquema inconsistente o `sourceExcerpt` no verificado: devuelve `{ mode: "LOCAL_FALLBACK", reason: "...", extracted: null }`.

En todos los casos anteriores, el servicio cliente conmuta de forma transparente a `extractQuoteLocally(rawText)` y registra el método de extracción (`LOCAL_FALLBACK`) en la matriz y bitácora.

---

## 6. Desglose de Costos

| Concepto | Costo Estimado | Detalle |
| :--- | :--- | :--- |
| **Infraestructura (Cloudflare Pages Free)** | **$0.00 / mes** | Hosting estático ilimitado + hasta 100.000 invocaciones/día en Pages Functions. |
| **Extracción IA (`gemini-2.5-flash`)** | **~$0.0003 / cotización** | Aproximadamente 1.000–1.500 tokens de entrada y ~200 tokens JSON de salida por cotización. |
| **Cotizaciones Duplicadas** | **$0.00** | La huella canónica SHA-256 se calcula en el navegador antes de llamar a `/api/extract`; los duplicados exactos o equivalentes se bloquean sin consumir API. |
