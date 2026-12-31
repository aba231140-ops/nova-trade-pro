
"use client";

import { useEffect, useState } from "react";

export default function LiveSpotMarketsPanel({ user }) {
  const [markets, setMarkets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;

    async function loadMarkets() {
      if (!user) {
        setMarkets([]);
        setLoading(false);
        return;
      }

      setLoading(true);
      setError("");

      try {
        const token = await user.getIdToken();

        const response = await fetch("/api/live-spot/markets", {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
          },
          cache: "no-store",
        });

        const result = await response.json();

        if (!response.ok || !result.success) {
          throw new Error(
            result.message || "Chargement des marchés impossible."
          );
        }

        if (active) {
          setMarkets(result.markets || []);
        }
      } catch (err) {
        console.error("Chargement des marchés Spot LIVE :", err);

        if (active) {
          setError(
            "Les marchés LIVE sont momentanément indisponibles."
          );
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

  return (
    <div className="trading-chart-panel">
      <div className="trading-chart-header">
        <div>
          <span className="trading-chart-eyebrow">
            BNB SMART CHAIN · BEP-20
          </span>
          <h3>Marchés Spot LIVE</h3>
        </div>

        <span className="trading-demo-badge">
          COMPTE RÉEL
        </span>
      </div>

      {loading ? (
        <p>Chargement des marchés...</p>
      ) : error ? (
        <p className="trading-message error">{error}</p>
      ) : markets.length === 0 ? (
        <p>Aucun marché enregistré pour le moment.</p>
      ) : (
        <div className="trading-orders">
          {markets.map((market) => (
            <div className="trading-order-row" key={market.id}>
              <div>
                <strong>
                  {market.baseAsset}/{market.quoteAsset}
                </strong>
                <p>{market.displayName}</p>
              </div>

              <span>
                {market.availableForTrading
                  ? "Vérifié"
                  : market.enabled
                    ? "Vérification requise"
                    : "En préparation"}
              </span>
            </div>
          ))}
        </div>
      )}

      <p className="trading-chart-note">
        Les marchés sont visibles dans le terminal.
        L'exécution réelle sera activée après validation du moteur DEX.
      </p>
    </div>
  );
}
