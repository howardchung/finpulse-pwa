export const YAHOO_SP500_YTD_URL =
  'https://query1.finance.yahoo.com/v8/finance/chart/%5EGSPC?range=ytd&interval=1d';

export interface Sp500YtdPayload {
  symbol: string;
  name: string;
  year: number;
  basePrice: number;
  currentPrice: number;
  ytdReturnPct: number;
  series: Array<{ date: string; close: number; pctReturn: number }>;
  fetchedAt: number;
}

function getMarketYear(date: Date): number {
  return Number(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      year: 'numeric',
    }).format(date)
  );
}

export async function fetchSp500Ytd(
  fetchImpl: typeof fetch = fetch,
  referenceDate: Date = new Date()
): Promise<Sp500YtdPayload> {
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

  const targetYear = getMarketYear(referenceDate);
  const yearStart = `${targetYear}-01-01`;
  const yearEnd = `${targetYear}-12-31`;
  const ytdPoints = validPoints.filter((pt) => pt.date >= yearStart && pt.date <= yearEnd);

  // Before the first trading day of the new calendar year (e.g. Jan 1–3 on a holiday/weekend),
  // Yahoo's `range=ytd` still returns the previous year's full series. Anchor the new year at 0%
  // using the prior year's closing price instead of publishing last year's YTD return.
  if (ytdPoints.length === 0) {
    const priorClose =
      typeof result?.meta?.regularMarketPrice === 'number' &&
      result.meta.regularMarketPrice > 0
        ? result.meta.regularMarketPrice
        : validPoints[validPoints.length - 1].close;
    const roundedClose = Math.round(priorClose * 100) / 100;
    return {
      symbol: '^GSPC',
      name: 'S&P 500',
      year: targetYear,
      basePrice: roundedClose,
      currentPrice: roundedClose,
      ytdReturnPct: 0,
      series: [{ date: yearStart, close: roundedClose, pctReturn: 0 }],
      fetchedAt: referenceDate.getTime(),
    };
  }

  const priorYearPoints = validPoints.filter((pt) => pt.date < yearStart);
  const basePrice =
    typeof result?.meta?.chartPreviousClose === 'number' &&
    result.meta.chartPreviousClose > 0
      ? result.meta.chartPreviousClose
      : priorYearPoints.length > 0
      ? priorYearPoints[priorYearPoints.length - 1].close
      : ytdPoints[0].close;

  const currentPrice =
    typeof result?.meta?.regularMarketPrice === 'number' &&
    result.meta.regularMarketPrice > 0
      ? result.meta.regularMarketPrice
      : ytdPoints[ytdPoints.length - 1].close;

  const series = ytdPoints.map((pt) => ({
    date: pt.date,
    close: Math.round(pt.close * 100) / 100,
    pctReturn: Math.round(((pt.close - basePrice) / basePrice) * 10000) / 100,
  }));

  return {
    symbol: '^GSPC',
    name: 'S&P 500',
    year: targetYear,
    basePrice: Math.round(basePrice * 100) / 100,
    currentPrice: Math.round(currentPrice * 100) / 100,
    ytdReturnPct: Math.round(((currentPrice - basePrice) / basePrice) * 10000) / 100,
    series,
    fetchedAt: referenceDate.getTime(),
  };
}
