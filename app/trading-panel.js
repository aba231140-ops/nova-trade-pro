"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  getDemoTradingState,
  placeDemoOrder,
} from "@/lib/trading";

export default function TradingPanel({ user }) {
  const [symbol, setSymbol] = useState("BTC");
  const [side, setSide] = useState("buy");
  const [quantity, setQuantity] = useState("0.001");
  const [account, setAccount] = useState(null);
  const [prices, setPrices] = useState({});
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState("");
  const [messageType, setMessageType] = useState("");

  async function loadAccount() {
    setLoading(true);

    try {
      const data = await getDemoTradingState();
      setAccount(data.account);
      setPrices(data.prices);
      setOrders(data.orders || []);
      setMessage("");
    } catch (error) {
      setMessage(error.message);
      setMessageType("error");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (user) {
      loadAccount();
    } else {
      setAccount(null);
      setOrders([]);
    }
  }, [user?.uid]);

  async function handleOrder(event) {
    event.preventDefault();

    if (submitting) return;

    const amount = Number(quantity);

    if (!Number.isFinite(amount) || amount <= 0) {
      setMessage("Veuillez saisir une quantité valide.");
      setMessageType("error");
      return;
    }

    setSubmitting(true);
    setMessage("");

    try {
      const result = await placeDemoOrder({
        side,
        symbol,
        quantity: amount,
      });

      setAccount(result.account);

      setOrders((previous) => [
        result.order,
        ...previous.filter((order) => order.id !== result.order.id),
      ]);

      setMessage(
        result.duplicate
          ? "Cet ordre avait déjà été exécuté."
          : `${side === "buy" ? "Achat" : "Vente"} démo exécuté avec succès.`
      );

      setMessageType("success");
    } catch (error) {
      setMessage(error.message || "Impossible d'exécuter cet ordre.");
      setMessageType("error");
    } finally {
      setSubmitting(false);
    }
  }

  const price = prices[symbol] || 0;
  const total = price * Number(quantity || 0);

  return (
    <section className="trading-section" id="trading">
      <div className="trading-heading">
        <div>
          <span className="trading-eyebrow">NOVA EXECUTION ENGINE</span>
          <h2>Terminal de trading</h2>
          <p>Exécutez vos ordres dans un environnement de simulation.</p>
        </div>
        <span className="trading-demo-badge">PAPER TRADING</span>
      </div>

      {!user ? (
        <div className="trading-login-message">
          <p>Connectez-vous pour accéder à votre compte de trading démo.</p>
          <Link href="/connexion">Se connecter</Link>
        </div>
      ) : (
        <>
          <div className="trading-account-summary">
            <div>
              <small>Solde disponible</small>
              <strong>
                {loading
                  ? "Chargement..."
                  : `$${(account?.balance ?? 0).toLocaleString("en-US", {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}`}
              </strong>
            </div>
            <div>
              <small>Actifs détenus</small>
              <strong>{Object.keys(account?.positions || {}).length}</strong>
            </div>
          </div>

          <form className="trading-form" onSubmit={handleOrder}>
            <div className="trading-side-switch">
              <button
                type="button"
                className={side === "buy" ? "active buy" : ""}
                onClick={() => setSide("buy")}
              >
                Acheter
              </button>

              <button
                type="button"
                className={side === "sell" ? "active sell" : ""}
                onClick={() => setSide("sell")}
              >
                Vendre
              </button>
            </div>

            <label htmlFor="trading-symbol">Actif</label>
            <select
              id="trading-symbol"
              value={symbol}
              onChange={(event) => setSymbol(event.target.value)}
            >
              <option value="BTC">Bitcoin (BTC)</option>
              <option value="ETH">Ethereum (ETH)</option>
              <option value="SOL">Solana (SOL)</option>
              <option value="BNB">BNB</option>
            </select>

            <label htmlFor="trading-quantity">Quantité</label>
            <input
              id="trading-quantity"
              type="number"
              min="0.00000001"
              step="0.00000001"
              value={quantity}
              onChange={(event) => setQuantity(event.target.value)}
              required
            />

            <div className="trading-estimate">
              <span>Prix simulé</span>
              <strong>${price.toLocaleString("en-US", {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}</strong>

              <span>Montant estimé</span>
              <strong>${total.toLocaleString("en-US", {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}</strong>
            </div>

            <button
              type="submit"
              className={`trading-submit ${side}`}
              disabled={submitting || loading || !price}
            >
              {submitting
                ? "Exécution en cours..."
                : side === "buy"
                  ? "Confirmer l'achat démo"
                  : "Confirmer la vente démo"}
            </button>

            {message && (
              <p className={`trading-message ${messageType}`}>
                {message}
              </p>
            )}
          </form>

          <div className="trading-positions">
            <h3>Mes positions</h3>

            {Object.entries(account?.positions || {}).length === 0 ? (
              <p>Aucune position ouverte.</p>
            ) : (
              Object.entries(account.positions).map(([asset, position]) => (
                <div className="trading-position-row" key={asset}>
                  <strong>{asset}</strong>
                  <span>
                    {(position.quantityUnits / 100000000).toFixed(8)}
                  </span>
                </div>
              ))
            )}
          </div>

          <div className="trading-orders">
            <h3>Derniers ordres</h3>

            {orders.length === 0 ? (
              <p>Aucun ordre exécuté pour le moment.</p>
            ) : (
              orders.map((order) => (
                <div className="trading-order-row" key={order.id}>
                  <strong>{order.symbol}</strong>
                  <span className={order.side === "buy" ? "positive" : "negative"}>
                    {order.side === "buy" ? "Achat" : "Vente"}
                  </span>
                  <strong>${Number(order.total).toFixed(2)}</strong>
                </div>
              ))
            )}
          </div>
        </>
      )}

      <p className="trading-disclaimer">
        Simulation uniquement. Aucun fonds réel et aucun ordre envoyé à une
        plateforme d'échange.
      </p>
    </section>
  );
}
