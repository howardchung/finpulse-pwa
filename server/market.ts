export const YAHOO_SP500_YTD_URL =
  'https://query1.finance.yahoo.com/v8/finance/chart/%5EGSPC?range=ytd&interval=1d';

export interface Sp500YtdPayload {
  symbol: string;
  name: string;
  basePrice: number;
  currentPrice: number;
  ytdReturnPct: number;
  series: Array<{ date: string; close: number; pctReturn: number }>;
  fetchedAt: number;
}

export async function fetchSp500Ytd(fetchImpl: typeof fetch = fetch): Promise<Sp500YtdPayload> {
  const yfRes = await fetchImpl(YAHOO_SP500_YTD_URL, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      'User-Agent': 'Mozilla/5.0',
    },
  });

  if (!yfRes.ok) {
    throw new Error(`Market data provider returned HTTP ${yfRes.status}`);
  }

  const data = (await yfRes.json()) as {
    chart?: {
      result?: Array<{
        meta?: {
          symbol?: string;
          regularMarketPrice?: number;
          chartPreviousClose?: number;
        };
        timestamp?: number[];
        indicators?: {
          quote?: Array<{ close?: Array<number | null> }>;
        };
      }>;
    };
  };

  const result = data.chart?.result?.[0];
  const timestamps = result?.timestamp || [];
  const closes = result?.indicators?.quote?.[0]?.close || [];

  const validPoints: Array<{ date: string; close: number }> = [];
  for (let i = 0; i < timestamps.length; i++) {
    const close = closes[i];
    if (typeof close === 'number' && Number.isFinite(close)) {
      const date = new Date(timestamps[i] * 1000).toISOString().slice(0, 10);
      validPoints.push({ date, close });
    }
  }

  if (validPoints.length === 0) {
    throw new Error('No S&P 500 YTD price points available');
  }

  const basePrice =
    typeof result?.meta?.chartPreviousClose === 'number' &&
    result.meta.chartPreviousClose > 0
      ? result.meta.chartPreviousClose
      : validPoints[0].close;

  const currentPrice =
    typeof result?.meta?.regularMarketPrice === 'number' &&
    result.meta.regularMarketPrice > 0
      ? result.meta.regularMarketPrice
      : validPoints[validPoints.length - 1].close;

  const series = validPoints.map((pt) => ({
    date: pt.date,
    close: Math.round(pt.close * 100) / 100,
    pctReturn: Math.round(((pt.close - basePrice) / basePrice) * 10000) / 100,
  }));

  return {
    symbol: '^GSPC',
    name: 'S&P 500',
    basePrice: Math.round(basePrice * 100) / 100,
    currentPrice: Math.round(currentPrice * 100) / 100,
    ytdReturnPct: Math.round(((currentPrice - basePrice) / basePrice) * 10000) / 100,
    series,
    fetchedAt: Date.now(),
  };
}
