/// <reference types="@cloudflare/workers-types" />

export interface FxSuccessResponse {
  ok: true;
  source: string;
  eurToUsdRate: number;
  gbpToUsdRate: number;
  date: string;
  error: null;
}

export interface FxErrorResponse {
  ok: false;
  source: 'FALLBACK_ERROR';
  eurToUsdRate: null;
  gbpToUsdRate: null;
  date: null;
  error: string;
}

const FX_TIMEOUT_MS = 6000;
const FRANKFURTER_URL = 'https://api.frankfurter.dev/v1/latest?base=EUR&symbols=USD,GBP';
const OPEN_ER_API_URL = 'https://open.er-api.com/v6/latest/EUR';

function roundRate(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function jsonResponse(body: FxSuccessResponse | FxErrorResponse, cacheControl: string): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cacheControl,
    },
  });
}

async function fetchJsonWithTimeout(url: string): Promise<unknown> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), FX_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP_${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timeoutId);
  }
}

function computeRates(usdPerEur: unknown, gbpPerEur: unknown): {
  eurToUsdRate: number;
  gbpToUsdRate: number;
} | null {
  if (
    typeof usdPerEur !== 'number' ||
    typeof gbpPerEur !== 'number' ||
    !Number.isFinite(usdPerEur) ||
    !Number.isFinite(gbpPerEur) ||
    usdPerEur <= 0 ||
    gbpPerEur <= 0
  ) {
    return null;
  }

  return {
    eurToUsdRate: roundRate(usdPerEur),
    gbpToUsdRate: roundRate(usdPerEur / gbpPerEur),
  };
}

export const onRequestGet: PagesFunction = async () => {
  // 1. Fuente principal: Banco Central Europeo vía Frankfurter API (sin API key)
  try {
    const data = (await fetchJsonWithTimeout(FRANKFURTER_URL)) as {
      date?: string;
      rates?: { USD?: number; GBP?: number };
    };
    const rates = computeRates(data?.rates?.USD, data?.rates?.GBP);
    if (rates) {
      return jsonResponse(
        {
          ok: true,
          source: 'BCE / Frankfurter',
          eurToUsdRate: rates.eurToUsdRate,
          gbpToUsdRate: rates.gbpToUsdRate,
          date: typeof data.date === 'string' && data.date ? data.date : new Date().toISOString().slice(0, 10),
          error: null,
        },
        'public, max-age=3600',
      );
    }
  } catch {
    // Continúa al respaldo gratuito
  }

  // 2. Respaldo gratuito sin API key: Open ER-API
  try {
    const data = (await fetchJsonWithTimeout(OPEN_ER_API_URL)) as {
      result?: string;
      time_last_update_utc?: string;
      rates?: { USD?: number; GBP?: number };
    };
    const rates = computeRates(data?.rates?.USD, data?.rates?.GBP);
    if (rates) {
      const parsedDate =
        typeof data.time_last_update_utc === 'string' && !Number.isNaN(Date.parse(data.time_last_update_utc))
          ? new Date(data.time_last_update_utc).toISOString().slice(0, 10)
          : new Date().toISOString().slice(0, 10);

      return jsonResponse(
        {
          ok: true,
          source: 'Open ER-API',
          eurToUsdRate: rates.eurToUsdRate,
          gbpToUsdRate: rates.gbpToUsdRate,
          date: parsedDate,
          error: null,
        },
        'public, max-age=3600',
      );
    }
  } catch {
    // Ambos proveedores fallaron
  }

  return jsonResponse(
    {
      ok: false,
      source: 'FALLBACK_ERROR',
      eurToUsdRate: null,
      gbpToUsdRate: null,
      date: null,
      error: 'No se pudo consultar Frankfurter (BCE) ni Open ER-API.',
    },
    'no-store',
  );
};
