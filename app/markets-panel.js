
"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Search,
  ArrowUpDown,
  ArrowRight,
  RefreshCw,
} from "lucide-react";

const MARKET_LIST = [
  {
    name: "Bitcoin",
    symbol: "BTC/USDT",
    asset: "BTC",
    icon: "₿",
    color: "#F7931A",
  },
  {
    name: "Ethereum",
    symbol: "ETH/USDT",
    asset: "ETH",
    icon: "Ξ",
    color: "#8295F7",
  },
  {
    name: "Solana",
    symbol: "SOL/USDT",
    asset: "SOL",
    icon: "◎",
    color: "#9B8CFF",
  },
  {
    name: "BNB",
    symbol: "BNB/USDT",
    asset: "BNB",
    icon: "◆",
    color: "#F3BA2F",
  },
];

const TIMEFRAMES = [
  { label: "1m", value: "1m" },
  { label: "5m", value: "5m" },
  { label: "15m", value: "15m" },
  { label: "30m", value: "30m" },
  { label: "1H", value: "1H" },
  { label: "4H", value: "4H" },
  { label: "1D", value: "1D" },
  { label: "1W", value: "1W" },
];

function formatPrice(value) {
  if (!Number.isFinite(value) || value <= 0) return "--";

  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 8,
  }).format(value);
}

function formatVolume(value) {
  if (!Number.isFinite(value)) return "--";

  return new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 2,
  }).format(value);
}

function formatPercent(value) {
  if (!Number.isFinite(value)) return "--";

  return `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
}
function mergeCandles(existing = [], incoming = []) {
  const byTime = new Map();

  [...existing, ...incoming].forEach(candle => {
    byTime.set(candle.time, candle);
  });

  return [...byTime.values()].sort(
    (a, b) => a.time - b.time
  );
}



function CandleChart({
  candles = [],
  onLoadOlder,
  loadingOlder = false,
  hasMore = true,
}) {
  const [visibleCount, setVisibleCount] = useState(50);
  const [startIndex, setStartIndex] = useState(0);
  const [followLatest, setFollowLatest] = useState(true);
  const [selectedIndex, setSelectedIndex] = useState(null);

  const [showMA5, setShowMA5] = useState(false);
  const [showMA10, setShowMA10] = useState(false);
  const [showMA20, setShowMA20] = useState(false);
  const [showVolume, setShowVolume] = useState(true);

  if (candles.length === 0) {
    return (
      <div className="market-chart-empty">
        Chargement des données du graphique...
      </div>
    );
  }

  const maxStart = Math.max(0, candles.length - visibleCount);

  const effectiveStart = followLatest
    ? maxStart
    : Math.min(startIndex, maxStart);

  const visibleCandles = candles.slice(
    effectiveStart,
    effectiveStart + visibleCount
  );

  const width = 1000;
  const height = 370;
  const left = 12;
  const right = 92;
  const top = 18;
  const priceBottom = showVolume ? 245 : 330;
  const volumeTop = 270;
  const volumeBottom = 330;

  const plotWidth = width - left - right;
  const priceHeight = priceBottom - top;
  const step = plotWidth / visibleCandles.length;
  const candleWidth = Math.max(3, Math.min(11, step * 0.62));

  const maxPrice = Math.max(...visibleCandles.map(c => c.high));
  const minPrice = Math.min(...visibleCandles.map(c => c.low));
  const priceRange = maxPrice - minPrice || maxPrice * 0.01;

  const maxVolume = Math.max(
    ...visibleCandles.map(c => Number(c.volume) || 0),
    1
  );

  const y = value =>
    top + ((maxPrice - value) / priceRange) * priceHeight;

  const volumeY = value =>
    volumeBottom -
    ((Number(value) || 0) / maxVolume) *
      (volumeBottom - volumeTop);

  const activeCandle =
    selectedIndex !== null &&
    visibleCandles[selectedIndex]
      ? visibleCandles[selectedIndex]
      : visibleCandles[visibleCandles.length - 1];

  const formatAxisPrice = value =>
    new Intl.NumberFormat("en-US", {
      maximumFractionDigits: value < 1 ? 6 : 2,
    }).format(value);

  const formatVolumeValue = value =>
    new Intl.NumberFormat("en-US", {
      notation: "compact",
      maximumFractionDigits: 2,
    }).format(value || 0);

  const formatTime = timestamp =>
    new Date(timestamp * 1000).toLocaleString("fr-FR", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });

  function calculateAverage(period) {
    return visibleCandles.map((candle, index) => {
      const globalIndex = effectiveStart + index;

      if (globalIndex < period - 1) return null;

      const values = candles
        .slice(globalIndex - period + 1, globalIndex + 1)
        .map(item => item.close);

      if (values.length !== period) return null;

      return values.reduce((sum, value) => sum + value, 0) / period;
    });
  }

  function averagePath(period) {
    const values = calculateAverage(period);
    let path = "";

    values.forEach((value, index) => {
      if (value === null) return;

      const x = left + step * index + step / 2;
      const pointY = y(value);

      path += `${path ? "L" : "M"} ${x} ${pointY} `;
    });

    return path;
  }

  function moveBackward() {
    setFollowLatest(false);
    setSelectedIndex(null);
    setStartIndex(Math.max(0, effectiveStart - 10));
  }

  function moveForward() {
    const nextStart = Math.min(maxStart, effectiveStart + 10);

    setSelectedIndex(null);

    if (nextStart >= maxStart) {
      setFollowLatest(true);
    } else {
      setFollowLatest(false);
      setStartIndex(nextStart);
    }
  }

  function zoomIn() {
    setVisibleCount(current => Math.max(15, current - 10));
    setSelectedIndex(null);
  }

  function zoomOut() {
    setVisibleCount(current => Math.min(100, current + 10));
    setSelectedIndex(null);
  }

  function goToLatest() {
    setFollowLatest(true);
    setSelectedIndex(null);
  }

  const priceLevels = [0, 1, 2, 3, 4].map(
    index => maxPrice - (priceRange * index) / 4
  );

  const timeIndexes = [
    0,
    Math.floor((visibleCandles.length - 1) / 3),
    Math.floor(((visibleCandles.length - 1) * 2) / 3),
    visibleCandles.length - 1,
  ];

  return (
    <div className="market-candle-chart">

      <div className="market-chart-controls">

        <div className="market-chart-navigation">
          <button
  type="button"
  onClick={() => {
    if (effectiveStart === 0) {
      onLoadOlder?.();
    } else {
      moveBackward();
    }
  }}
  disabled={
    effectiveStart === 0 &&
    (!hasMore || loadingOlder)
  }
>
  {loadingOlder
    ? "Chargement..."
    : effectiveStart === 0
      ? hasMore
        ? "← Plus ancien"
        : "Début historique"
      : "← Précédent"}
</button>

          <button
            type="button"
            onClick={moveForward}
            disabled={effectiveStart >= maxStart}
          >
            Suivant →
          </button>

          <button
            type="button"
            onClick={goToLatest}
          >
            Dernières bougies
          </button>
        </div>

        <div className="market-chart-zoom">
          <button type="button" onClick={zoomIn}>
            −
          </button>

          <span>{visibleCount} bougies</span>

          <button type="button" onClick={zoomOut}>
            +
          </button>
        </div>

      </div>

      <div className="market-chart-history-slider">
        <input
          type="range"
          min="0"
          max={maxStart}
          step="1"
          value={effectiveStart}
          onChange={event => {
            setFollowLatest(false);
            setSelectedIndex(null);
            setStartIndex(Number(event.target.value));
          }}
          aria-label="Navigation dans l'historique des bougies"
        />

        <div>
          <span>Plus ancien</span>
          <span>Plus récent</span>
        </div>
      </div>

      <div className="market-chart-indicators">

        <span>INDICATEURS</span>

        <button
          type="button"
          className={showMA5 ? "active" : ""}
          aria-pressed={showMA5}
          onClick={() => setShowMA5(value => !value)}
        >
          MA5
        </button>

        <button
          type="button"
          className={showMA10 ? "active" : ""}
          aria-pressed={showMA10}
          onClick={() => setShowMA10(value => !value)}
        >
          MA10
        </button>

        <button
          type="button"
          className={showMA20 ? "active" : ""}
          aria-pressed={showMA20}
          onClick={() => setShowMA20(value => !value)}
        >
          MA20
        </button>

        <button
          type="button"
          className={showVolume ? "active" : ""}
          aria-pressed={showVolume}
          onClick={() => setShowVolume(value => !value)}
        >
          Volume
        </button>

      </div>

      <div className="market-chart-ohlc">
        <span>O <strong>{formatAxisPrice(activeCandle.open)}</strong></span>
        <span>H <strong className="positive">{formatAxisPrice(activeCandle.high)}</strong></span>
        <span>L <strong className="negative">{formatAxisPrice(activeCandle.low)}</strong></span>
        <span>C <strong>{formatAxisPrice(activeCandle.close)}</strong></span>
        <span>VOL <strong>{formatVolumeValue(activeCandle.volume)}</strong></span>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        role="img"
        aria-label="Graphique interactif en chandeliers"
      >

        {priceLevels.map((level, index) => (
          <g key={index}>
            <line
              x1={left}
              x2={width - right}
              y1={y(level)}
              y2={y(level)}
              className="market-chart-gridline"
            />

            <text
              x={width - right + 9}
              y={y(level) + 4}
              className="market-chart-price-label"
            >
              {formatAxisPrice(level)}
            </text>
          </g>
        ))}

        {showVolume && (
          <line
            x1={left}
            x2={width - right}
            y1={volumeTop - 9}
            y2={volumeTop - 9}
            className="market-chart-separator"
          />
        )}

        {visibleCandles.map((candle, index) => {
          const centerX = left + step * index + step / 2;
          const rising = candle.close >= candle.open;
          const color = rising ? "#16c784" : "#ea3943";

          const bodyTop = y(Math.max(candle.open, candle.close));
          const bodyBottom = y(Math.min(candle.open, candle.close));
          const bodyHeight = Math.max(1.5, bodyBottom - bodyTop);

          const volumeHeight =
            volumeBottom - volumeY(candle.volume);

          return (
            <g
              key={`${candle.time}-${index}`}
              onClick={() => setSelectedIndex(index)}
              className="market-chart-candle"
            >

              {selectedIndex === index && (
                <line
                  x1={centerX}
                  x2={centerX}
                  y1={top}
                  y2={showVolume ? volumeBottom : priceBottom}
                  className="market-chart-crosshair"
                />
              )}

              <line
                x1={centerX}
                x2={centerX}
                y1={y(candle.high)}
                y2={y(candle.low)}
                stroke={color}
                strokeWidth="1.3"
              />

              <rect
                x={centerX - candleWidth / 2}
                y={bodyTop}
                width={candleWidth}
                height={bodyHeight}
                fill={color}
                rx="0.7"
              />

              {showVolume && (
                <rect
                  x={centerX - candleWidth / 2}
                  y={volumeY(candle.volume)}
                  width={candleWidth}
                  height={Math.max(1, volumeHeight)}
                  fill={color}
                  opacity="0.65"
                />
              )}

            </g>
          );
        })}

        {showMA5 && (
          <path
            d={averagePath(5)}
            fill="none"
            stroke="#facc15"
            strokeWidth="2"
          />
        )}

        {showMA10 && (
          <path
            d={averagePath(10)}
            fill="none"
            stroke="#38bdf8"
            strokeWidth="2"
          />
        )}

        {showMA20 && (
          <path
            d={averagePath(20)}
            fill="none"
            stroke="#c084fc"
            strokeWidth="2"
          />
        )}

        {timeIndexes.map((index, position) => {
          const candle = visibleCandles[index];
          const x = left + step * index + step / 2;

          return (
            <text
              key={`${candle.time}-${position}`}
              x={x}
              y={height - 13}
              textAnchor="middle"
              className="market-chart-time-label"
            >
              {formatTime(candle.time)}
            </text>
          );
        })}

      </svg>

      <div className="market-chart-legend">
        {showMA5 && <span>MA5 · Jaune</span>}
        {showMA10 && <span>MA10 · Bleu</span>}
        {showMA20 && <span>MA20 · Violet</span>}

        {showVolume && (
          <>
            <span>
              <i className="positive-bg" />
              Volume des bougies haussières
            </span>

            <span>
              <i className="negative-bg" />
              Volume des bougies baissières
            </span>
          </>
        )}

        <span>
          Bougie {activeCandle.confirmed ? "confirmée" : "en formation"}
        </span>

        <span>{formatTime(activeCandle.time)}</span>
      </div>

    </div>
  );
}



export default function MarketsPanel({
  prices = {},
  marketFresh = false,
  marketUpdatedAt = null,
  marketSources = {},
  onSelectMarket,
}) {
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState("name");
  const [sortDirection, setSortDirection] = useState("asc");

  const [selectedAsset, setSelectedAsset] = useState("BTC");
  const [timeframe, setTimeframe] = useState("1H");

  const [marketData, setMarketData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [dataError, setDataError] = useState("");
  const [historyLoading, setHistoryLoading] = useState(false);

  useEffect(() => {
    let active = true;
    let controller;

    async function loadMarketData() {
      controller?.abort();
      controller = new AbortController();

      try {
        const response = await fetch(
          `/api/market-data?symbol=${selectedAsset}&bar=${timeframe}`,
          {
            method: "GET",
            cache: "no-store",
            signal: controller.signal,
          }
        );

        const result = await response.json();

        if (!response.ok || !result.success) {
          throw new Error(
            result.message || "Données de marché indisponibles."
          );
        }

        if (active) {
  setMarketData(previous => {
    const sameMarket =
      previous &&
      previous.symbol === result.symbol &&
      previous.interval === result.interval;

    if (!sameMarket) {
      return result;
    }

    const merged = mergeCandles(
      previous.candles,
      result.candles
    );

    return {
      ...result,
      candles: merged,
      hasMore:
        previous.hasMore === false
          ? false
          : result.hasMore,
      oldestCursor: merged[0]?.time
        ? merged[0].time * 1000
        : null,
    };
  });

  setDataError("");
  setLoading(false);
        }
        }
      } catch (error) {
        if (error.name === "AbortError") return;

        if (active) {
          setDataError(
            error.message || "Impossible de charger les données."
          );
          setLoading(false);
        }
      }
    }

    setLoading(true);
setHistoryLoading(false);
setMarketData(null);
loadMarketData();

    const interval = setInterval(loadMarketData, 30000);

    return () => {
      active = false;
      clearInterval(interval);
      controller?.abort();
    };
  }, [selectedAsset, timeframe]);
async function loadOlderCandles() {
  if (
    historyLoading ||
    !marketData ||
    marketData.hasMore === false ||
    !marketData.oldestCursor
  ) {
    return;
  }

  setHistoryLoading(true);

  try {
    const params = new URLSearchParams({
      symbol: selectedAsset,
      bar: timeframe,
      after: String(marketData.oldestCursor),
    });

    const response = await fetch(
      `/api/market-data?${params.toString()}`,
      {
        method: "GET",
        cache: "no-store",
      }
    );

    const result = await response.json();

    if (!response.ok || !result.success) {
      throw new Error(
        result.message ||
        "Impossible de charger les anciennes bougies."
      );
    }

    setMarketData(previous => {
      if (
        !previous ||
        previous.symbol !== selectedAsset ||
        previous.interval !== timeframe
      ) {
        return previous;
      }

      const merged = mergeCandles(
        result.candles || [],
        previous.candles || []
      );

      return {
        ...previous,
        candles: merged,
        hasMore: result.hasMore === true,
        oldestCursor: merged[0]?.time
          ? merged[0].time * 1000
          : null,
      };
    });
  } catch (error) {
    console.error(
      "Historical candles loading error:",
      error
    );
  } finally {
    setHistoryLoading(false);
  }
}

  const filteredMarkets = useMemo(() => {
    const normalizedSearch = search.trim().toLowerCase();

    const result = MARKET_LIST.filter((market) => {
      return (
        market.name.toLowerCase().includes(normalizedSearch) ||
        market.asset.toLowerCase().includes(normalizedSearch) ||
        market.symbol.toLowerCase().includes(normalizedSearch)
      );
    });

    result.sort((a, b) => {
      let comparison = 0;

      if (sortBy === "price") {
        comparison =
          (marketData?.tickers?.[a.asset]?.price || prices[a.asset] || 0) -
          (marketData?.tickers?.[b.asset]?.price || prices[b.asset] || 0);
      } else if (sortBy === "change") {
        comparison =
          (marketData?.tickers?.[a.asset]?.change24h || 0) -
          (marketData?.tickers?.[b.asset]?.change24h || 0);
      } else {
        comparison = a.name.localeCompare(b.name);
      }

      return sortDirection === "asc" ? comparison : -comparison;
    });

    return result;
  }, [search, sortBy, sortDirection, prices, marketData]);

  const selectedMarket = MARKET_LIST.find(
    (market) => market.asset === selectedAsset
  );

  const selectedStats = marketData?.tickers?.[selectedAsset];
  const selectedPrice = selectedStats?.price || prices[selectedAsset];
  const candles = marketData?.candles || [];

  function toggleSort() {
    if (sortBy === "name") {
      setSortBy("price");
      setSortDirection("desc");
      return;
    }

    if (sortBy === "price") {
      setSortBy("change");
      setSortDirection("desc");
      return;
    }

    setSortBy("name");
    setSortDirection("asc");
  }

  function tradeSelectedMarket() {
    if (!marketFresh || !(prices[selectedAsset] > 0)) return;

    onSelectMarket?.(selectedAsset);
  }

  return (
    <section className="professional-markets">
      <div className="professional-markets-header">
        <div>
          <span className="professional-markets-eyebrow">
            NOVATRADE PRO · SPOT MARKET
          </span>

          <h1>Marchés</h1>

          <p>
            Analysez les marchés surveillés et accédez aux données
            publiques de cotation.
          </p>
        </div>

        <div
          className={`professional-market-status ${
            marketFresh ? "is-live" : "is-offline"
          }`}
        >
          <span />
          {marketFresh ? "MARCHÉ EN DIRECT" : "FLUX INDISPONIBLE"}
        </div>
      </div>

      <div className="professional-market-overview">
        <div className="professional-market-stat">
          <span>Marchés surveillés</span>
          <strong>{MARKET_LIST.length}</strong>
        </div>

        <div className="professional-market-stat">
          <span>Source analytique</span>
          <strong>{marketData?.source || "Connexion..."}</strong>
        </div>

        <div className="professional-market-stat">
          <span>Intervalle du graphique</span>
          <strong>{timeframe}</strong>
        </div>
      </div>

      <div className="market-detail-panel">
        <div className="market-detail-heading">
          <div className="market-detail-identity">
            <span
              className="professional-market-icon"
              style={{
                color: selectedMarket?.color,
                borderColor: `${selectedMarket?.color}55`,
              }}
            >
              {selectedMarket?.icon}
            </span>

            <div>
              <span className="professional-markets-eyebrow">
                MARCHÉ SÉLECTIONNÉ
              </span>
              <h2>{selectedMarket?.name}</h2>
              <small>{selectedMarket?.symbol}</small>
            </div>
          </div>

          <button
            type="button"
            className="professional-market-trade"
            disabled={!marketFresh || !(prices[selectedAsset] > 0)}
            onClick={tradeSelectedMarket}
          >
            Trader {selectedAsset}
            <ArrowRight size={15} />
          </button>
        </div>

        <div className="market-detail-price-row">
          <strong className="market-detail-price">
            {selectedPrice > 0 ? `$${formatPrice(selectedPrice)}` : "--"}
          </strong>

          {selectedStats && (
            <span
              className={`market-change ${
                selectedStats.change24h >= 0 ? "positive" : "negative"
              }`}
            >
              {formatPercent(selectedStats.change24h)} (24 h)
            </span>
          )}
        </div>

        <div className="market-detail-stats">
          <div>
            <span>Plus haut 24 h</span>
            <strong>
              {selectedStats
                ? `$${formatPrice(selectedStats.high24h)}`
                : "--"}
            </strong>
          </div>

          <div>
            <span>Plus bas 24 h</span>
            <strong>
              {selectedStats
                ? `$${formatPrice(selectedStats.low24h)}`
                : "--"}
            </strong>
          </div>

          <div>
            <span>Volume 24 h</span>
            <strong>
              {selectedStats
                ? formatVolume(selectedStats.volume24h)
                : "--"}
            </strong>
          </div>

          <div>
            <span>Valeur échangée 24 h</span>
            <strong>
              {selectedStats
                ? `$${formatVolume(selectedStats.turnover24h)}`
                : "--"}
            </strong>
          </div>
        </div>

        <div className="market-chart-heading">
          <div>
            <h3>Graphique des prix</h3>
            <span>Chandeliers OHLC · Source OKX</span>
          </div>

          <div className="market-chart-refresh">
            <RefreshCw
              size={14}
              className={loading ? "market-refresh-spinning" : ""}
            />
            {loading ? "Actualisation..." : "Actualisé automatiquement"}
          </div>
        </div>

        <div className="market-timeframes">
          {TIMEFRAMES.map((item) => (
            <button
              type="button"
              key={item.value}
              className={
                timeframe === item.value ? "active" : ""
              }
              onClick={() => setTimeframe(item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>

        {dataError ? (
          <div className="market-chart-error">
            {dataError}
            <button
              type="button"
              onClick={() => setTimeframe((current) => current)}
            >
              Réessayer
            </button>
          </div>
        ) : (
          <CandleChart
  candles={candles}
  onLoadOlder={loadOlderCandles}
  loadingOlder={historyLoading}
  hasMore={marketData?.hasMore !== false}
/>
        )}

        <p className="market-chart-source">
          Source : {marketData?.source || "OKX Public Spot"} ·
          {" "}Données historiques fournies par l'API publique.
        </p>
      </div>

      <div className="professional-market-toolbar">
        <div className="professional-market-search">
          <Search size={17} />

          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Rechercher un actif ou une paire..."
            aria-label="Rechercher un marché"
          />
        </div>

        <button
          type="button"
          className="professional-market-sort"
          onClick={toggleSort}
        >
          <ArrowUpDown size={15} />
          Trier par{" "}
          {sortBy === "name"
            ? "nom"
            : sortBy === "price"
              ? "prix"
              : "variation 24 h"}
          <span>{sortDirection === "asc" ? "↑" : "↓"}</span>
        </button>
      </div>

      <div className="professional-market-table-wrap">
        <table className="professional-market-table">
          <thead>
            <tr>
              <th>Actif</th>
              <th>Paire</th>
              <th>Dernier prix</th>
              <th>Variation 24 h</th>
              <th>Volume 24 h</th>
              <th>Source</th>
              <th>Action</th>
            </tr>
          </thead>

          <tbody>
            {filteredMarkets.map((market) => {
              const stats = marketData?.tickers?.[market.asset];
              const price = stats?.price || prices[market.asset];

              return (
                <tr
                  key={market.asset}
                  className={
                    selectedAsset === market.asset
                      ? "market-row-selected"
                      : ""
                  }
                  onClick={() => setSelectedAsset(market.asset)}
                >
                  <td>
                    <div className="professional-market-asset">
                      <span
                        className="professional-market-icon"
                        style={{
                          color: market.color,
                          borderColor: `${market.color}55`,
                        }}
                      >
                        {market.icon}
                      </span>

                      <span>
                        <strong>{market.name}</strong>
                        <small>{market.asset}</small>
                      </span>
                    </div>
                  </td>

                  <td>{market.symbol}</td>

                  <td className="professional-market-price">
                    {price > 0 ? `$${formatPrice(price)}` : "--"}
                  </td>

                  <td>
                    {stats ? (
                      <span
                        className={`market-change ${
                          stats.change24h >= 0 ? "positive" : "negative"
                        }`}
                      >
                        {formatPercent(stats.change24h)}
                      </span>
                    ) : "--"}
                  </td>

                  <td>
                    {stats ? formatVolume(stats.volume24h) : "--"}
                  </td>

                  <td>
                    <span className="professional-market-source">
                      {marketData?.source || "OKX Public Spot"}
                    </span>
                  </td>

                  <td>
                    <button
                      type="button"
                      className="professional-market-trade"
                      disabled={!marketFresh || !(prices[market.asset] > 0)}
                      onClick={(event) => {
                        event.stopPropagation();
                        onSelectMarket?.(market.asset);
                      }}
                    >
                      Trader
                      <ArrowRight size={14} />
                    </button>
                  </td>
                </tr>
              );
            })}

            {filteredMarkets.length === 0 && (
              <tr>
                <td colSpan={7} className="professional-market-empty">
                  Aucun marché ne correspond à votre recherche.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <p className="professional-market-footnote">
        {marketFresh
          ? `Flux de cotation du moteur synchronisé · ${
              marketUpdatedAt
                ? marketUpdatedAt.toLocaleTimeString("fr-FR")
                : "Synchronisation..."
            }`
          : "Le flux de cotation du moteur n'est pas considéré comme actuel. Le passage au trading reste indisponible."}
      </p>

      <div className="professional-market-notice">
        Les statistiques et graphiques analytiques proviennent
        séparément de l'API publique OKX. Ils ne modifient pas les
        cours utilisés par le moteur de trading.
      </div>
    </section>
  );
}
