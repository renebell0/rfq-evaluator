# Evaluador RFQ · Generadores ISO 8528

**Demo:** https://rfq-evaluator.pages.dev/

Aplicación web y Edge API para extracción estructurada, deduplicación por huella SHA-256 y evaluación determinista de cotizaciones técnicas bajo norma **ISO 8528-1**.

---

## Arquitectura Técnica

```mermaid
flowchart LR
    UI["React + TypeScript (IndexedDB)"] -->|"SHA-256 pre-check"| HASH{"¿Hash existente?"}
    HASH -- "Sí" --> DET["Motor Determinista (src/domain/)"]
    HASH -- "No" --> EDGE["POST /api/extract (Cloudflare Pages Function)"]
    EDGE -->|"env.AI (Workers AI)"| LLM["@cf/meta/llama-3.2-1b-instruct"]
    EDGE -->|"Fallback / Sin binding"| LOCAL["Parser Local (src/domain/localExtractor.ts)"]
    LLM -->|"Verificación sourceExcerpt"| DET
    LOCAL --> DET
    FX["GET /api/fx (Frankfurter / open.er-api)"] --> DET
    DET --> UI
```

### Stack y Módulos
* **Frontend:** React 19, Vite, TypeScript (`src/components/`, `src/services/storage.ts` con IndexedDB, `src/services/quoteIngestion.ts`).
* **Motor Determinista (`src/domain/`):**
  * `fingerprint.ts`: Normalización canónica y SHA-256 con Web Crypto API.
  * `localExtractor.ts`: Parser determinista sin dependencias externas.
  * `evaluator.ts`: Validación ISO 8528 (`kW COP`), conversión FX, detección de faltantes y ranking.
  * `rfiGenerator.ts` y `exporters.ts`: Generación de borradores RFI (`sendLocked: true`) y exportación `.md` / `.json`.
* **Edge Functions (`functions/api/`):**
  * `extract.ts`: Proxy serverless con sanitización de delimitadores `<supplier_quote>`, Workers AI (`@cf/meta/llama-3.2-1b-instruct` / `@cf/meta/llama-3.1-8b-instruct-fp8-fast`), respaldo opcional `GEMINI_API_KEY` y verificación literal de `sourceExcerpt`.
  * `fx.ts`: Consulta tasas de cambio desde `api.frankfurter.dev` con respaldo en `open.er-api.com` y caché Edge (`max-age=3600`).

---

## Ejecución Local

Requisitos: **Node.js 20+** y **npm**.

```bash
npm install
npm test          # Ejecuta suite Vitest (unitarias y estrés)
npm run typecheck # Verificación de tipos TypeScript (src/)
npm run dev       # Servidor local Vite (usa parser local en /api/extract)
npm run build     # Genera bundle de producción en dist/
```

---

## Despliegue en Cloudflare Pages

1. Conectar el repositorio en **Cloudflare Pages** con:
   * **Build command:** `npm run build`
   * **Build output directory:** `dist`
2. En **Settings -> Bindings**, agregar el binding de **Workers AI** con nombre `AI` (definido en `wrangler.jsonc`).
3. *(Opcional)* En **Settings -> Environment variables**, definir `GEMINI_API_KEY` como respaldo secundario (ver `.env.example`).
