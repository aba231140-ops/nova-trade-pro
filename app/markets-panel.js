
"use client";

import { useMemo, useState } from "react";
import { Search, ArrowUpDown, ArrowRight } from "lucide-react";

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

function formatPrice(value) {
  if (!Number.isFinite(value) || value <= 0) return "--";

  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 8,
  }).format(value);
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
          (prices[a.asset] || 0) - (prices[b.asset] || 0);
      } else {
        comparison = a.name.localeCompare(b.name);
      }

      return sortDirection === "asc" ? comparison : -comparison;
    });

    return result;
  }, [search, sortBy, sortDirection, prices]);

  function toggleSort() {
    if (sortBy === "name") {
      setSortBy("price");
      setSortDirection("desc");
      return;
    }

    setSortDirection((current) =>
      current === "asc" ? "desc" : "asc"
    );
  }

  const sourceLabel = (asset) => {
    if (marketSources[asset] === "okx-public-spot") {
      return "OKX Public Spot";
    }

    if (marketSources[asset] === "binance-public-spot") {
      return "Binance Public Spot";
    }

    return "Source publique";
  };

  return (
    <section className="professional-markets">
      <div className="professional-markets-header">
        <div>
          <span className="professional-markets-eyebrow">
            NOVATRADE PRO · SPOT MARKET
          </span>

          <h1>Marchés</h1>

          <p>
            Suivez les actifs disponibles et accédez directement
            à leur espace de trading.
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
          <span>Flux de cotation</span>
          <strong>{marketFresh ? "Actif" : "Indisponible"}</strong>
        </div>

        <div className="professional-market-stat">
          <span>Type de marché</span>
          <strong>Spot</strong>
        </div>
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
          Trier par {sortBy === "name" ? "nom" : "prix"}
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
              <th>Source</th>
              <th>État</th>
              <th>Action</th>
            </tr>
          </thead>

          <tbody>
            {filteredMarkets.map((market) => {
              const price = prices[market.asset];

              return (
                <tr key={market.asset}>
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
                    <span className="professional-market-source">
                      {sourceLabel(market.asset)}
                    </span>
                  </td>

                  <td>
                    <span
                      className={`professional-market-row-status ${
                        marketFresh && price > 0
                          ? "is-live"
                          : "is-offline"
                      }`}
                    >
                      {marketFresh && price > 0
                        ? "Disponible"
                        : "Indisponible"}
                    </span>
                  </td>

                  <td>
                    <button
                      type="button"
                      className="professional-market-trade"
                      disabled={!marketFresh || !(price > 0)}
                      onClick={() => onSelectMarket?.(market.asset)}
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
                <td colSpan={6} className="professional-market-empty">
                  Aucun marché ne correspond à votre recherche.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <p className="professional-market-footnote">
        {marketFresh
          ? `Cotations publiques synchronisées · Dernière mise à jour : ${
              marketUpdatedAt
                ? marketUpdatedAt.toLocaleTimeString("fr-FR")
                : "Synchronisation..."
            }`
          : "Les cotations ne sont pas considérées comme actuelles. Les actions de trading restent indisponibles."}
      </p>

      <div className="professional-market-notice">
        Les variations 24 h, volumes, plus hauts et plus bas ainsi que
        les graphiques historiques seront ajoutés avec leurs données
        de marché vérifiées. Aucune statistique estimée n'est affichée.
      </div>
    </section>
  );
}
