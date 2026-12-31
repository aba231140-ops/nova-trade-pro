
"use client";

import { useEffect, useState } from "react";

function formatAmount(value, maximum = 8) {
  const number = Number(value);

  if (!Number.isFinite(number)) return "--";

  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: maximum,
  }).format(number);
}

export default function LiveSpotMarketsPanel({ user }) {
  const [markets, setMarkets] = useState([]);
  const [marketId, setMarketId] = useState("");
  const [side, setSide] = useState("buy");
  const [amount, setAmount] = useState("25");
  const [quote, setQuote] = useState(null);
  const [loading, setLoading] = useState(true);
  const [quoting, setQuoting] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;

    async function loadMarkets() {
      if (!user) {
        setMarkets([]);
        setLoading(false);
        return;
      }

      try {
        const token = await user.getIdToken();

        const response = await fetch("/api/live-spot/markets", {
          headers: {
            Authorization: `Bearer ${token}`,
          },
          cache: "no-store",
        });

        const result = await response.json();

        if (!response.ok || !result.success) {
          throw new Error(result.message || "Chargement impossible.");
        }

        if (!active) return;

        const verified = (result.markets || []).filter(
          (market) =>
            market.contractVerified === true &&
            market.liquidityVerified === true
        );

        setMarkets(verified);

        if (verified.length > 0) {
          setMarketId((current) =>
            verified.some((market) => market.id === current)
              ? current
              : verified[0].id
          );
        }
      } catch (err) {
        console.error("Chargement Spot LIVE :", err);

        if (active) {
          setError("Impossible de charger les marchés LIVE.");
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    loadMarkets();

    return () => {
      active = false;
    };
  }, [user]);

  async function requestQuote(event) {
    event.preventDefault();

    if (!user || quoting) return;

    const selectedMarket = markets.find(
      (market) => market.id === marketId
    );

    if (!selectedMarket) {
      setError("Veuillez sélectionner un marché vérifié.");
      return;
    }

    const numericAmount = Number(amount);

    if (
      !Number.isFinite(numericAmount) ||
      numericAmount <= 0
    ) {
      setError("Veuillez saisir un montant valide.");
      return;
    }

    setQuoting(true);
    setQuote(null);
    setError("");
    setMessage("");

    try {
      const token = await user.getIdToken();

      const response = await fetch("/api/live-spot/quote", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          marketId,
          side,
          amountIn: amount.trim(),
        }),
        cache: "no-store",
      });

      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(
          result.message || "Cotations momentanément indisponibles."
        );
      }

      setQuote(result);
      setMessage("Cotation LIVE obtenue. Aucune transaction envoyée.");
    } catch (err) {
      console.error("Cotation Spot LIVE :", err);
      setError(
        err.message || "Impossible d'obtenir une cotation LIVE."
      );
    } finally {
      setQuoting(false);
    }
  }

  const selectedMarket = markets.find(
    (market) => market.id === marketId
  );

  return (
    <section className="trading-section" id="live-spot-terminal">
      <div className="trading-heading">
        <div>
          <span className="trading-eyebrow">
            NOVA DEX EXECUTION ENGINE
          </span>
          <h2>Spot Trading LIVE</h2>
          <p>
            Cotations décentralisées sur BNB Smart Chain.
          </p>
        </div>

        <span className="trading-demo-badge">
          LIVE · READ ONLY
        </span>
      </div>

      {!user ? (
        <div className="trading-login-message">
          <p>Connectez-vous pour accéder au terminal Spot LIVE.</p>
        </div>
      ) : loading ? (
        <div className="trading-chart-panel">
          Chargement des marchés vérifiés...
        </div>
      ) : error && markets.length === 0 ? (
        <div className="trading-message error">{error}</div>
      ) : markets.length === 0 ? (
        <div className="trading-chart-panel">
          Aucun marché n'a encore passé les contrôles techniques.
        </div>
      ) : (
        <>
          <div className="trading-chart-panel">
            <div className="trading-chart-header">
              <div>
                <span className="trading-chart-eyebrow">
                  BNB SMART CHAIN · BEP-20 · CHAIN ID 56
                </span>
                <h3>Marchés disponibles pour cotation</h3>
              </div>
            </div>

            <div className="trading-orders">
              {markets.map((market) => (
                <div
                  className="trading-order-row"
                  key={market.id}
                  style={{
                    border:
                      marketId === market.id
                        ? "1px solid #2878f0"
                        : undefined,
                    borderRadius: "10px",
                    padding: "12px",
                    marginBottom: "8px",
                    cursor: "pointer",
                  }}
                  onClick={() => {
                    setMarketId(market.id);
                    setQuote(null);
                    setError("");
                    setMessage("");
                  }}
                >
                  <div>
                    <strong>
                      {market.baseAsset}/{market.quoteAsset}
                    </strong>
                    <p>
                      {market.enabled
                        ? "Marché activé"
                        : "Cotation technique uniquement"}
                    </p>
                  </div>

                  <span style={{ color: "#34d399" }}>
                    Vérifié
                  </span>
                </div>
              ))}
            </div>
          </div>

          <form
            className="trading-form"
            onSubmit={requestQuote}
          >
            <div className="trading-heading">
              <h3>Obtenir une cotation</h3>
              <span className="trading-demo-badge">
                SANS TRANSACTION
              </span>
            </div>

            <label htmlFor="live-spot-market">
              Paire de trading
            </label>

            <select
              id="live-spot-market"
              value={marketId}
              onChange={(event) => {
                setMarketId(event.target.value);
                setQuote(null);
                setError("");
                setMessage("");
              }}
            >
              {markets.map((market) => (
                <option key={market.id} value={market.id}>
                  {market.baseAsset}/{market.quoteAsset}
                </option>
              ))}
            </select>

            <label>Sens de l'opération</label>

            <div className="trading-side-switch">
              <button
                type="button"
                className={side === "buy" ? "active buy" : ""}
                onClick={() => {
                  setSide("buy");
                  setQuote(null);
                }}
              >
                Acheter
              </button>

              <button
                type="button"
                className={side === "sell" ? "active sell" : ""}
                onClick={() => {
                  setSide("sell");
                  setQuote(null);
                }}
              >
                Vendre
              </button>
            </div>

            <label htmlFor="live-spot-amount">
              {side === "buy"
                ? "Montant à utiliser en USDT"
                : `Quantité de ${selectedMarket?.baseAsset || "l'actif"} à vendre`}
            </label>

            <input
              id="live-spot-amount"
              type="number"
              min="0.000000000000000001"
              step="any"
              value={amount}
              onChange={(event) => {
                setAmount(event.target.value);
                setQuote(null);
                setMessage("");
              }}
              required
            />

            <button
              type="submit"
              className={`trading-submit ${side}`}
              disabled={quoting || !marketId}
            >
              {quoting
                ? "Calcul de la cotation..."
                : "Obtenir la cotation LIVE"}
            </button>

            {error && (
              <p className="trading-message error">{error}</p>
            )}

            {message && (
              <p className="trading-message success">{message}</p>
            )}
          </form>

          {quote && (
            <div className="trading-chart-panel">
              <div className="trading-heading">
                <div>
                  <span className="trading-eyebrow">
                    PANCAKESWAP · BNB SMART CHAIN
                  </span>
                  <h3>Résultat de la cotation</h3>
                </div>

                <span className="trading-demo-badge">
                  LECTURE SEULE
                </span>
              </div>

              <div className="trading-account-summary">
                <div>
                  <small>Vous fournissez</small>
                  <strong>
                    {formatAmount(quote.amountIn)} {quote.assetIn}
                  </strong>
                </div>

                <div>
                  <small>Vous recevriez</small>
                  <strong style={{ color: "#34d399" }}>
                    {formatAmount(quote.amountOut)} {quote.assetOut}
                  </strong>
                </div>

                <div>
                  <small>Impact estimé</small>
                  <strong>
                    {quote.priceImpactPercent === null
                      ? "--"
                      : `${quote.priceImpactPercent.toFixed(4)} %`}
                  </strong>
                </div>

                <div>
                  <small>Pools comparés</small>
                  <strong>{quote.poolsQuoted}</strong>
                </div>
              </div>

              <div className="trading-orders">
                <div className="trading-order-row">
                  <span>Meilleur protocole</span>
                  <strong>{quote.bestPool.protocol}</strong>
                </div>

                <div className="trading-order-row">
                  <span>Frais du pool</span>
                  <strong>{quote.bestPool.poolFeeBps} bps</strong>
                </div>

                <div className="trading-order-row">
                  <span>Adresse du pool</span>
                  <strong style={{ fontSize: "11px" }}>
                    {quote.bestPool.address}
                  </strong>
                </div>

                <div className="trading-order-row">
                  <span>Expiration de la cotation</span>
                  <strong>
                    {new Date(quote.expiresAt).toLocaleTimeString("fr-FR")}
                  </strong>
                </div>
              </div>

              <p className="trading-chart-note">
                Cette estimation n'est pas un ordre. Aucun portefeuille
                n'a été débité, aucune signature demandée et aucune
                transaction blockchain envoyée.
              </p>
            </div>
          )}
        </>
      )}
    </section>
  );
}
