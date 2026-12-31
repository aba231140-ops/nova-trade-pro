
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

function CandleChart({ candles = [] }) {
  const visibleCandles = candles.slice(-70);

  if (visibleCandles.length === 0) {
    return (
      <div className="market-chart-empty">
        Chargement des données du graphique...
      </div>
    );
  }

  const width = 1000;
  const height = 330;
  const left = 12;
  const right = 12;
  const top = 18;
  const bottom = 22;

  const values = visibleCandles.flatMap((candle) => [
    candle.high,
    candle.low,
  ]);

  const maxPrice = Math.max(...values);
  const minPrice = Math.min(...values);
  const range = maxPrice - minPrice || maxPrice * 0.01;
  const chartHeight = height - top - bottom;
  const chartWidth = width - left - right;
  const step = chartWidth / visibleCandles.length;
  const candleWidth = Math.max(3, Math.min(9, step * 0.62));

  const y = (price) =>
    top + ((maxPrice - price) / range) * chartHeight;

  return (
    <div className="market-candle-chart">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        role="img"
        aria-label="Graphique en chandeliers des prix"
      >
        {[0, 1, 2, 3, 4].map((line) => {
          const position = top + (chartHeight / 4) * line;

          return (
            <line
              key={line}
              x1={left}
              x2={width - right}
              y1={position}
              y2={position}
              className="market-chart-gridline"
            />
          );
        })}

        {visibleCandles.map((candle, index) => {
          const centerX = left + step * index + step / 2;
          const rising = candle.close >= candle.open;
          const candleColor = rising
            ? "#16c784"
            : "#ea3943";

          const bodyTop = y(Math.max(candle.open, candle.close));
          const bodyBottom = y(Math.min(candle.open, candle.close));
          const bodyHeight = Math.max(1.5, bodyBottom - bodyTop);

          return (
            <g key={`${candle.time}-${index}`}>
              <line
                x1={centerX}
                x2={centerX}
                y1={y(candle.high)}
                y2={y(candle.low)}
                stroke={candleColor}
                strokeWidth="1.2"
              />

              <rect
                x={centerX - candleWidth / 2}
                y={bodyTop}
                width={candleWidth}
                height={bodyHeight}
                fill={candleColor}
                rx="0.6"
              />
            </g>
          );
        })}
      </svg>

      <div className="market-chart-axis">
        <span>
          {new Date(visibleCandles[0].time * 1000).toLocaleString(
            "fr-FR",
            { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }
          )}
        </span>

        <span>
          {new Date(
            visibleCandles[visibleCandles.length - 1].time * 1000
          ).toLocaleString("fr-FR", {
            day: "2-digit",
            month: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
          })}
        </span>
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
          setMarketData(result);
          setDataError("");
          setLoading(false);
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
    loadMarketData();

    const interval = setInterval(loadMarketData, 30000);

    return () => {
      active = false;
      clearInterval(interval);
      controller?.abort();
    };
  }, [selectedAsset, timeframe]);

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
          <CandleChart candles={candles} />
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
