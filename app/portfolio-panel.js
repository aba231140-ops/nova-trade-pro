
"use client";

import { useEffect, useMemo, useState } from "react";
import {
  subscribeToDemoTradingState,
  subscribeToMarketPrices,
} from "@/lib/trading";

const UNIT_SCALE = 100000000;

function money(value) {
  if (!Number.isFinite(value)) return "--";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

function amount(value) {
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 8,
  }).format(value);
}

export default function PortfolioPanel({ user }) {
  const [account, setAccount] = useState(null);
  const [prices, setPrices] = useState({});
  const [marketFresh, setMarketFresh] = useState(false);
  const [updatedAt, setUpdatedAt] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user?.uid) {
      setAccount(null);
      setLoading(false);
      return;
    }

    let active = true;
    setLoading(true);

    const stopAccount = subscribeToDemoTradingState(user.uid, {
      onAccount(data) {
        if (!active) return;
        setAccount(data);
        setLoading(false);
      },
      onOrders() {},
      onError(error) {
        if (!active) return;
        console.error("Portefeuille :", error);
        setLoading(false);
      },
    });

    const stopMarket = subscribeToMarketPrices({
      onPrices(data) {
        if (!active) return;
        setPrices(data.prices || {});
        setMarketFresh(Boolean(data.isFresh));
        setUpdatedAt(data.updatedAt || null);
      },
      onError(error) {
        if (!active) return;
        console.error("Cours du portefeuille :", error);
        setMarketFresh(false);
      },
    });

    return () => {
      active = false;
      stopAccount();
      stopMarket();
    };
  }, [user?.uid]);

  useEffect(() => {
    if (!updatedAt) return;

    const remaining = 150000 - (Date.now() - updatedAt.getTime());

    if (remaining <= 0) {
      setMarketFresh(false);
      return;
    }

    const timer = setTimeout(() => setMarketFresh(false), remaining);
    return () => clearTimeout(timer);
  }, [updatedAt]);

  const portfolio = useMemo(() => {
    const positions = Object.entries(account?.positions || {})
      .map(([symbol, position]) => {
        const units = Number(position?.quantityUnits);
        const costCents = Number(position?.costCents);

        if (
          !Number.isSafeInteger(units) ||
          units <= 0 ||
          !Number.isSafeInteger(costCents) ||
          costCents < 0
        ) {
          return null;
        }

        const quantity = units / UNIT_SCALE;
        const invested = costCents / 100;
        const averagePrice = invested / quantity;
        const currentPrice = marketFresh ? Number(prices[symbol]) : 0;
        const validPrice =
          Number.isFinite(currentPrice) && currentPrice > 0;

        const currentValue = validPrice
          ? quantity * currentPrice
          : null;

        const pnl = currentValue === null
          ? null
          : currentValue - invested;

        return {
          symbol,
          quantity,
          invested,
          averagePrice,
          currentPrice: validPrice ? currentPrice : null,
          currentValue,
          pnl,
          pnlPercent:
            pnl !== null && invested > 0
              ? (pnl / invested) * 100
              : null,
        };
      })
      .filter(Boolean);

    const invested = positions.reduce(
      (sum, item) => sum + item.invested,
      0
    );

    const pricesAvailable =
      positions.length === 0 ||
      positions.every((item) => item.currentValue !== null);

    const marketValue = pricesAvailable
      ? positions.reduce(
          (sum, item) => sum + (item.currentValue || 0),
          0
        )
      : null;

    const pnl = marketValue === null
      ? null
      : marketValue - invested;

    const balance = Number(account?.balance);

    return {
      positions,
      invested,
      marketValue,
      pnl,
      pnlPercent:
        pnl !== null && invested > 0
          ? (pnl / invested) * 100
          : null,
      balance: Number.isFinite(balance) ? balance : null,
      equity:
        Number.isFinite(balance) && marketValue !== null
          ? balance + marketValue
          : null,
    };
  }, [account, prices, marketFresh]);

  const isPositive = (value) => value >= 0;

  return (
    <section className="trading-section" id="portfolio">
      <div className="trading-heading">
        <div>
          <span className="trading-eyebrow">
            NOVA ASSET MANAGEMENT
          </span>
          <h2>Mon portefeuille</h2>
          <p>
            Suivez vos actifs, leur valorisation et leur performance.
          </p>
        </div>
        <span className="trading-demo-badge">
          PORTEFEUILLE DÉMO
        </span>
      </div>

      {!user ? (
        <p>Connectez-vous pour consulter votre portefeuille.</p>
      ) : loading ? (
        <p>Synchronisation du portefeuille...</p>
      ) : !account ? (
        <p>Portefeuille momentanément indisponible.</p>
      ) : (
        <>
          <div
            className="trading-account-summary"
            style={{
              gridTemplateColumns:
                "repeat(auto-fit, minmax(145px, 1fr))",
            }}
          >
            <div>
              <small>Solde disponible</small>
              <strong>{money(portfolio.balance)}</strong>
            </div>

            <div>
              <small>Valeur des actifs</small>
              <strong>
                {portfolio.marketValue === null
                  ? "Cours indisponibles"
                  : money(portfolio.marketValue)}
              </strong>
            </div>

            <div>
              <small>Capital total</small>
              <strong>
                {portfolio.equity === null
                  ? "--"
                  : money(portfolio.equity)}
              </strong>
            </div>

            <div>
              <small>Profit / Perte non réalisé</small>
              <strong
                style={{
                  color:
                    portfolio.pnl === null
                      ? "#929db6"
                      : isPositive(portfolio.pnl)
                        ? "#34d399"
                        : "#fb7185",
                }}
              >
                {portfolio.pnl === null
                  ? "--"
                  : `${isPositive(portfolio.pnl) ? "+" : ""}${money(portfolio.pnl)}`}
              </strong>

              {portfolio.pnlPercent !== null && (
                <small>
                  {isPositive(portfolio.pnlPercent) ? "+" : ""}
                  {portfolio.pnlPercent.toFixed(2)} %
                </small>
              )}
            </div>
          </div>

          <div className="trading-positions">
            <div className="trading-heading">
              <h3>Actifs détenus</h3>
              <span className="trading-demo-badge">
                {marketFresh
                  ? "COURS À JOUR"
                  : "COURS NON ACTUALISÉS"}
              </span>
            </div>

            {portfolio.positions.length === 0 ? (
              <p>
                Aucun actif détenu. Vos positions apparaîtront ici
                après un achat démo.
              </p>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <div style={{ minWidth: "680px" }}>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns:
                        "0.7fr 1fr 1fr 1fr 1fr 1fr",
                      gap: 12,
                      padding: "12px 0",
                      color: "#929db6",
                      fontSize: 10,
                      borderBottom: "1px solid #ffffff18",
                    }}
                  >
                    <strong>Actif</strong>
                    <strong>Quantité</strong>
                    <strong>Prix moyen</strong>
                    <strong>Prix actuel</strong>
                    <strong>Valeur</strong>
                    <strong>Profit / Perte</strong>
                  </div>

                  {portfolio.positions.map((position) => (
                    <div
                      key={position.symbol}
                      style={{
                        display: "grid",
                        gridTemplateColumns:
                          "0.7fr 1fr 1fr 1fr 1fr 1fr",
                        gap: 12,
                        alignItems: "center",
                        padding: "15px 0",
                        borderBottom: "1px solid #ffffff12",
                        fontSize: 11,
                      }}
                    >
                      <strong>{position.symbol}</strong>
                      <span>{amount(position.quantity)}</span>
                      <span>{money(position.averagePrice)}</span>
                      <span>
                        {position.currentPrice === null
                          ? "--"
                          : money(position.currentPrice)}
                      </span>
                      <strong>
                        {position.currentValue === null
                          ? "--"
                          : money(position.currentValue)}
                      </strong>
                      <strong
                        style={{
                          color:
                            position.pnl === null
                              ? "#929db6"
                              : isPositive(position.pnl)
                                ? "#34d399"
                                : "#fb7185",
                        }}
                      >
                        {position.pnl === null
                          ? "--"
                          : `${isPositive(position.pnl) ? "+" : ""}${money(position.pnl)}`}
                        {position.pnlPercent !== null && (
                          <small style={{ display: "block" }}>
                            {isPositive(position.pnlPercent) ? "+" : ""}
                            {position.pnlPercent.toFixed(2)} %
                          </small>
                        )}
                      </strong>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <p className="trading-disclaimer">
            Les performances sont calculées à partir du coût enregistré
            des positions et des derniers cours publics disponibles.
            Elles sont non réalisées et propres à ce compte démo.
          </p>
        </>
      )}
    </section>
  );
}
