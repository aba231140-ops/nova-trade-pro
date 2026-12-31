
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const OKX_BASE_URL = "https://www.okx.com/api/v5/market";

const SYMBOLS = {
  BTC: "BTC-USDT",
  ETH: "ETH-USDT",
  SOL: "SOL-USDT",
  BNB: "BNB-USDT",
};

const ALLOWED_BARS = [
  "1m",
  "5m",
  "15m",
  "30m",
  "1H",
  "2H",
  "4H",
  "6H",
  "12H",
  "1D",
  "1W",
];

async function fetchOKX(path) {
  const response = await fetch(`${OKX_BASE_URL}/${path}`, {
    method: "GET",
    headers: {
      Accept: "application/json",
    },
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });

  if (!response.ok) {
    throw new Error("Source de marché indisponible.");
  }

  const result = await response.json();

  if (result.code !== "0" || !Array.isArray(result.data)) {
    throw new Error("Réponse de marché invalide.");
  }

  return result.data;
}

function parseTicker(item) {
  const last = Number(item.last);
  const open = Number(item.open24h);
  const high = Number(item.high24h);
  const low = Number(item.low24h);
  const volume = Number(item.vol24h);
  const turnover = Number(item.volCcy24h);

  if (
    !Number.isFinite(last) ||
    !Number.isFinite(open) ||
    !Number.isFinite(high) ||
    !Number.isFinite(low) ||
    last <= 0 ||
    open <= 0
  ) {
    return null;
  }

  return {
    price: last,
    change24h: ((last - open) / open) * 100,
    high24h: high,
    low24h: low,
    volume24h: Number.isFinite(volume) ? volume : null,
    turnover24h: Number.isFinite(turnover) ? turnover : null,
    timestamp: Number(item.ts) || null,
  };
}

function parseCandle(item) {
  if (!Array.isArray(item) || item.length < 9) {
    return null;
  }

  const candle = {
    time: Math.floor(Number(item[0]) / 1000),
    open: Number(item[1]),
    high: Number(item[2]),
    low: Number(item[3]),
    close: Number(item[4]),
    volume: Number(item[5]),
    confirmed: item[8] === "1",
  };

  if (
    !Number.isFinite(candle.time) ||
    !Number.isFinite(candle.open) ||
    !Number.isFinite(candle.high) ||
    !Number.isFinite(candle.low) ||
    !Number.isFinite(candle.close) ||
    candle.open <= 0 ||
    candle.high <= 0 ||
    candle.low <= 0 ||
    candle.close <= 0
  ) {
    return null;
  }

  return candle;
}

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);

    const symbol = (
      searchParams.get("symbol") || "BTC"
    ).toUpperCase();

    const bar = searchParams.get("bar") || "1H";

    if (!Object.prototype.hasOwnProperty.call(SYMBOLS, symbol)) {
      return NextResponse.json(
        {
          success: false,
          message: "Actif non pris en charge.",
        },
        { status: 400 }
      );
    }

    if (!ALLOWED_BARS.includes(bar)) {
      return NextResponse.json(
        {
          success: false,
          message: "Intervalle de graphique non pris en charge.",
        },
        { status: 400 }
      );
    }

    const instrument = SYMBOLS[symbol];

    const tickerPath =
      "tickers?instType=SPOT";

    
    const after = searchParams.get("after");
    const before = searchParams.get("before");

    const candleParams = new URLSearchParams({
      instId: instrument,
      bar,
      limit: "100",
    });

    if (after && /^\d+$/.test(after)) {
      candleParams.set("after", after);
    }

    if (before && /^\d+$/.test(before)) {
      candleParams.set("before", before);
    }

    const candleEndpoint = after
      ? "history-candles"
      : "candles";

    const candlePath =
      `${candleEndpoint}?${candleParams.toString()}`;


    const [tickerData, candleData] = await Promise.all([
      fetchOKX(tickerPath),
      fetchOKX(candlePath),
    ]);

    const tickers = {};

    for (const [asset, instId] of Object.entries(SYMBOLS)) {
      const item = tickerData.find(
        (ticker) => ticker.instId === instId
      );

      if (item) {
        const parsed = parseTicker(item);

        if (parsed) {
          tickers[asset] = parsed;
        }
      }
    }

    const candles = candleData
      .map(parseCandle)
      .filter(Boolean)
      .reverse();

    if (!tickers[symbol] || (candles.length === 0 && !after)) {
      return NextResponse.json(
        {
          success: false,
          message: "Données de marché temporairement indisponibles.",
        },
        { status: 503 }
      );
    }

    return NextResponse.json({
      success: true,
      source: "OKX Public Spot",
      symbol,
      instrument,
      interval: bar,
      tickers,
      candles,
      hasMore: candleData.length === 100,
oldestCursor: candles[0]?.time
  ? candles[0].time * 1000
  : null,
      updatedAt: Date.now(),
    });
  } catch (error) {
    console.error("Market data API error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Impossible de récupérer les données de marché.",
      },
      { status: 502 }
    );
  }
}
