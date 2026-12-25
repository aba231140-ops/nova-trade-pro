
"use client";

import { useEffect, useState } from "react";
import { subscribeToDemoTradingState } from "@/lib/trading";

function formatDate(value) {
  const date =
    value?.toDate?.() ||
    (value?.seconds ? new Date(value.seconds * 1000) : null);

  if (!date || Number.isNaN(date.getTime())) {
    return "Date indisponible";
  }

  return date.toLocaleString("fr-FR", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function money(value) {
  const amount = Number(value);

  if (!Number.isFinite(amount)) return "--";

  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

export default function ActivityPanel({ user }) {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!user?.uid) {
      setOrders([]);
      setLoading(false);
      return;
    }

    setLoading(true);

    const unsubscribe = subscribeToDemoTradingState(user.uid, {
      onAccount() {},

      onOrders(data) {
        setOrders(data || []);
        setLoading(false);
        setError("");
      },

      onError(err) {
        console.error("Activité Paper Trading :", err);
        setError("Impossible de charger l’activité pour le moment.");
        setLoading(false);
      },
    });

    return unsubscribe;
  }, [user?.uid]);

  function statusLabel(status) {
    if (status === "pending") return "En attente";
    if (status === "executed") return "Exécuté";
    if (status === "rejected") return "Rejeté";
    return status || "Inconnu";
  }

  return (
    <section className="trading-section activity-page">
      <div className="trading-heading">
        <div>
          <span className="trading-eyebrow">NOVA ACCOUNT HISTORY</span>
          <h2>Activité</h2>
          <p>Historique des ordres de votre compte Paper Trading.</p>
        </div>

        <span className="trading-demo-badge">PAPER TRADING</span>
      </div>

      {!user ? (
        <div className="trading-login-message">
          <p>Connectez-vous pour consulter l’activité de votre compte.</p>
        </div>
      ) : loading ? (
        <p>Chargement de votre activité...</p>
      ) : error ? (
        <p className="trading-message error">{error}</p>
      ) : orders.length === 0 ? (
        <div className="trading-positions">
          <p>
            Aucun ordre enregistré pour le moment.
            Vos prochains ordres apparaîtront ici.
          </p>
        </div>
      ) : (
        <div className="trading-orders">
          <div className="trading-heading">
            <h3>Historique des ordres ({orders.length})</h3>
          </div>

          {orders.map((order) => (
            <article
              className="trading-order-row activity-order-row"
              key={order.id}
            >
              <div>
                <strong>{order.symbol || "--"}</strong>
                <small>{formatDate(order.createdAt)}</small>
              </div>

              <span className={order.side === "buy" ? "positive" : "negative"}>
                {order.side === "buy"
                  ? "Achat"
                  : order.side === "sell"
                    ? "Vente"
                    : "--"}
              </span>

              <span>
                {order.orderType === "limit" ? "Limit" : "Market"}
              </span>

              <span>
                {Number.isFinite(Number(order.quantity))
                  ? Number(order.quantity).toLocaleString("en-US", {
                      maximumFractionDigits: 8,
                    })
                  : "--"}
              </span>

              <strong>{money(order.total)}</strong>
              <span>{statusLabel(order.status)}</span>
            </article>
          ))}
        </div>
      )}

      <p className="trading-disclaimer">
        Historique privé associé à votre compte. Les opérations affichées
        sont des simulations et n’engagent aucun fonds réel.
      </p>
    </section>
  );
}
