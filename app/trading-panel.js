
"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  getDemoTradingState,
  placeDemoOrder,
  subscribeToDemoTradingState,
  subscribeToMarketPrices,
} from "@/lib/trading";

const CHART_TIMEFRAMES = [
  { label: "1m", value: "1m" },
  { label: "5m", value: "5m" },
  { label: "15m", value: "15m" },
  { label: "30m", value: "30m" },
  { label: "1H", value: "1H" },
  { label: "4H", value: "4H" },
  { label: "1D", value: "1D" },
  { label: "1W", value: "1W" },
];

const OKX_INSTRUMENTS = {
  BTC: "BTC-USDT",
  ETH: "ETH-USDT",
  SOL: "SOL-USDT",
  BNB: "BNB-USDT",
};

function TradingCandleChart({ candles }) {
  const visible = candles.slice(-65);

  if (!visible.length) {
    return <div className="trading-chart-empty">Chargement du graphique...</div>;
  }

  const width = 1000;
  const height = 300;
  const top = 15;
  const bottom = 15;
  const left = 10;
  const right = 10;

  const highest = Math.max(...visible.map((c) => c.high));
  const lowest = Math.min(...visible.map((c) => c.low));
  const range = highest - lowest || highest * 0.01;
  const chartHeight = height - top - bottom;
  const step = (width - left - right) / visible.length;
  const candleWidth = Math.max(3, Math.min(10, step * 0.62));

  const y = (value) =>
    top + ((highest - value) / range) * chartHeight;

  return (
    <div className="trading-live-chart">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        role="img"
        aria-label="Graphique des chandeliers en temps réel"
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
              className="trading-chart-grid"
            />
          );
        })}

        {visible.map((candle, index) => {
          const center = left + step * index + step / 2;
          const rising = candle.close >= candle.open;
          const color = rising ? "#16c784" : "#ea3943";
          const bodyTop = y(Math.max(candle.open, candle.close));
          const bodyBottom = y(Math.min(candle.open, candle.close));

          return (
            <g key={`${candle.time}-${index}`}>
              <line
                x1={center}
                x2={center}
                y1={y(candle.high)}
                y2={y(candle.low)}
                stroke={color}
                strokeWidth="1.3"
              />
              <rect
                x={center - candleWidth / 2}
                y={bodyTop}
                width={candleWidth}
                height={Math.max(1.5, bodyBottom - bodyTop)}
                fill={color}
                rx="0.7"
              />
            </g>
          );
        })}
      </svg>

      <div className="trading-chart-axis">
        <span>
          {new Date(visible[0].time * 1000).toLocaleString("fr-FR")}
        </span>
        <span>
          {new Date(visible[visible.length - 1].time * 1000).toLocaleString("fr-FR")}
        </span>
      </div>
    </div>
  );
}


export default function TradingPanel({ user, initialSymbol = "BTC" }) {
  const [symbol, setSymbol] = useState(initialSymbol);
  useEffect(() => {
  if (
    ["BTC", "ETH", "SOL", "BNB"].includes(initialSymbol)
  ) {
    setSymbol(initialSymbol);
  }
}, [initialSymbol]);
  const [side, setSide] = useState("buy");
  const [orderType, setOrderType] = useState("market");
  const [quantity, setQuantity] = useState("0.001");
  const [limitPrice, setLimitPrice] = useState("95000");

  const [account, setAccount] = useState(null);
  const [prices, setPrices] = useState({});
const [marketFresh, setMarketFresh] = useState(false);
const [marketUpdatedAt, setMarketUpdatedAt] = useState(null);
const [marketSource, setMarketSource] = useState(null);
  const [orders, setOrders] = useState([]);
  
const [chartCandles, setChartCandles] = useState([]);
const [chartTimeframe, setChartTimeframe] = useState("1m");
const [chartStatus, setChartStatus] = useState("connecting");
const [chartLoading, setChartLoading] = useState(true);
  

  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState("");
  const [messageType, setMessageType] = useState("");
  useEffect(() => {
  const unsubscribe = subscribeToMarketPrices({
    onPrices(data) {
      setPrices(data.prices || {});
      setMarketFresh(data.isFresh);
      setMarketUpdatedAt(data.updatedAt);
      setMarketSource(data.source);
    },
    onError(error) {
      console.error("Flux de cotations NOVATRADE :", error);
      setMarketFresh(false);
    },
  });

  return unsubscribe;
}, []);
  
useEffect(() => {
  if (!marketFresh || !marketUpdatedAt) return;

  const updatedAt = marketUpdatedAt.getTime();

  if (!Number.isFinite(updatedAt)) {
    setMarketFresh(false);
    return;
  }

  const remaining = 150000 - (Date.now() - updatedAt);

  if (remaining <= 0) {
    setMarketFresh(false);
    return;
  }

  const timeoutId = setTimeout(() => {
    setMarketFresh(false);
  }, remaining);

  return () => clearTimeout(timeoutId);
}, [marketFresh, marketUpdatedAt]);
  
useEffect(() => {
  const instrument = OKX_INSTRUMENTS[symbol];

  if (!instrument) return;

  let active = true;
  let socket = null;
  let reconnectTimer = null;
  let heartbeatTimer = null;
  let reconnectDelay = 1000;
  let controller = null;

  const channel = `candle${chartTimeframe}`;

  setChartCandles([]);
  setChartLoading(true);
  setChartStatus("connecting");

  function updateCandle(raw) {
    if (!Array.isArray(raw) || raw.length < 9) return null;

    const candle = {
      time: Math.floor(Number(raw[0]) / 1000),
      open: Number(raw[1]),
      high: Number(raw[2]),
      low: Number(raw[3]),
      close: Number(raw[4]),
      volume: Number(raw[5]),
      confirmed: raw[8] === "1",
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

  function connectSocket() {
    if (!active) return;

    try {
      socket = new WebSocket(
        "wss://ws.okx.com:8443/ws/v5/business"
      );

      socket.onopen = () => {
        if (!active) return;

        reconnectDelay = 1000;
        setChartStatus("live");

        socket.send(JSON.stringify({
          op: "subscribe",
          args: [
            {
              channel,
              instId: instrument,
            },
          ],
        }));

        heartbeatTimer = setInterval(() => {
          if (socket?.readyState === WebSocket.OPEN) {
            socket.send("ping");
          }
        }, 25000);
      };

      socket.onmessage = (event) => {
        if (!active) return;

        if (event.data === "pong") return;

        try {
          const payload = JSON.parse(event.data);

          if (payload.event === "error") {
            console.error("Erreur WebSocket OKX :", payload);
            setChartStatus("offline");
            return;
          }

          if (
            payload.arg?.channel !== channel ||
            payload.arg?.instId !== instrument ||
            !Array.isArray(payload.data)
          ) {
            return;
          }

          const incoming = payload.data
            .map(updateCandle)
            .filter(Boolean);

          if (!incoming.length) return;

          setChartCandles((previous) => {
            const next = [...previous];

            for (const candle of incoming) {
              const index = next.findIndex(
                (item) => item.time === candle.time
              );

              if (index >= 0) {
                next[index] = candle;
              } else {
                next.push(candle);
              }
            }

            next.sort((a, b) => a.time - b.time);

            return next.slice(-100);
          });

          setChartLoading(false);
          setChartStatus("live");
        } catch (error) {
          console.error("Lecture du flux OKX :", error);
        }
      };

      socket.onerror = () => {
        if (active) setChartStatus("reconnecting");
      };

      socket.onclose = () => {
        clearInterval(heartbeatTimer);

        if (!active) return;

        setChartStatus("reconnecting");

        reconnectTimer = setTimeout(() => {
          connectSocket();
        }, reconnectDelay);

        reconnectDelay = Math.min(reconnectDelay * 2, 30000);
      };
    } catch (error) {
      console.error("Connexion WebSocket OKX :", error);

      if (active) {
        setChartStatus("reconnecting");
        reconnectTimer = setTimeout(connectSocket, reconnectDelay);
        reconnectDelay = Math.min(reconnectDelay * 2, 30000);
      }
    }
  }

  async function loadHistory() {
    controller = new AbortController();

    try {
      const response = await fetch(
        `/api/market-data?symbol=${symbol}&bar=${chartTimeframe}`,
        {
          cache: "no-store",
          signal: controller.signal,
        }
      );

      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error("Historique du marché indisponible.");
      }

      if (!active) return;

      setChartCandles(result.candles || []);
      setChartLoading(false);

      connectSocket();
    } catch (error) {
      if (error.name === "AbortError" || !active) return;

      console.error("Chargement historique OKX :", error);
      setChartLoading(false);
      setChartStatus("offline");

      // Le WebSocket peut néanmoins fournir les prochaines bougies.
      connectSocket();
    }
  }

  loadHistory();

  return () => {
    active = false;

    controller?.abort();
    clearTimeout(reconnectTimer);
    clearInterval(heartbeatTimer);

    if (socket) {
      socket.onclose = null;
      socket.close();
    }
  };
}, [symbol, chartTimeframe]);

  


  useEffect(() => {
  if (!user) {
    setAccount(null);
    setOrders([]);
    setLoading(false);
    return;
  }

  let active = true;

  setLoading(true);

  // Initialiser le compte côté serveur.
  // Le serveur crée 25 000 $ uniquement si le compte n'existe pas.
  getDemoTradingState().catch((error) => {
    if (!active) return;

    console.error(
      "Initialisation du compte Paper Trading :",
      error
    );
  });

  // Écouter ensuite les mises à jour Firestore en temps réel.
  const unsubscribe = subscribeToDemoTradingState(user.uid, {
    onAccount(data) {
      if (!active) return;

      setAccount(data);
      setLoading(false);
    },

    onOrders(data) {
      if (!active) return;

      setOrders(data);
    },

    
onError(error) {
  if (!active) return;

  console.error(
    "Erreur de synchronisation du compte Paper Trading :",
    error
  );

  setMessage(
    "Synchronisation momentanément indisponible. Vos données restent protégées."
  );
  setMessageType("error");
  setLoading(false);
},
    
  });

  return () => {
    active = false;
    unsubscribe();
  };
}, [user?.uid]);


  async function handleOrder(event) {
    event.preventDefault();
    if (!marketFresh) {
  setMessage("Cotations indisponibles ou trop anciennes. Ordre suspendu.");
  setMessageType("error");
  return;
    }

    if (submitting) return;

    const amount = Number(quantity);
    const limit = Number(limitPrice);

    if (!Number.isFinite(amount) || amount <= 0) {
      setMessage("Veuillez saisir une quantité valide.");
      setMessageType("error");
      return;
    }

    if (
      orderType === "limit" &&
      (!Number.isFinite(limit) || limit <= 0)
    ) {
      setMessage("Veuillez saisir un prix limite valide.");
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
        orderType,
        ...(orderType === "limit" ? { limitPrice: limit } : {}),
      });

      setAccount(result.account);

      setOrders((previous) => [
        result.order,
        ...previous.filter((order) => order.id !== result.order.id),
      ]);

      if (result.duplicate) {
        setMessage("Cet ordre avait déjà été enregistré.");
      } else if (result.order.status === "pending") {
        setMessage("Ordre Limit enregistré. En attente de déclenchement.");
      } else {
        setMessage(
          `${side === "buy" ? "Achat" : "Vente"} démo exécuté avec succès.`
        );
      }

      setMessageType("success");
    
} catch (error) {
  console.error("Erreur interne lors de la soumission d'un ordre :", error);

  const safeMessages = [
    "Connexion requise.",
    "Cours de marché indisponibles ou trop anciens. L'ordre n'a pas été exécuté.",
    "Solde démo insuffisant.",
    "Quantité d'actif insuffisante.",
    "Montant d'ordre invalide.",
    "Type d'ordre invalide.",
    "Actif non disponible.",
    "Type d'ordre non pris en charge.",
    "Quantité invalide.",
    "Précision de quantité invalide.",
    "Prix limite invalide.",
    "Identifiant d'ordre invalide.",
  ];

  const userMessage = safeMessages.includes(error.message)
    ? error.message
    : "Impossible d'exécuter cet ordre pour le moment. Veuillez réessayer.";

  setMessage(userMessage);
  setMessageType("error");
} finally {
  setSubmitting(false);
}

  }

  const price = prices[symbol] || 0;
  const total = price * Number(quantity || 0);
  const pendingOrders = orders.filter(
    (order) => order.status === "pending"
  );

  function getOrderStatus(status) {
    switch (status) {
      case "pending":
        return "En attente";
      case "executed":
        return "Exécuté";
      case "rejected":
        return "Rejeté";
      default:
        return status || "Inconnu";
    }
  }

  return (
    <section className="trading-section" id="trading">
      <div className="trading-heading">
        <div>
          <span className="trading-eyebrow">NOVA EXECUTION ENGINE</span>
          <h2>Terminal de trading</h2>
          <p>
            Exécutez et gérez vos ordres dans un environnement de simulation.
          </p>
    
<span
  className="trading-demo-badge"
  style={{
    display: "inline-block",
    marginTop: "10px",
    borderColor: marketFresh
      ? "#10b98145"
      : marketUpdatedAt
        ? "#f59e0b55"
        : "#64748b55",
    color: marketFresh
      ? "#6ee7b7"
      : marketUpdatedAt
        ? "#fbbf24"
        : "#94a3b8",
    background: marketFresh
      ? "#10b98112"
      : marketUpdatedAt
        ? "#f59e0b12"
        : "#64748b12",
  }}
>
  {marketFresh
    ? "MARCHÉ SYNCHRONISÉ"
    : marketUpdatedAt
      ? "FLUX MOMENTANÉMENT INDISPONIBLE"
      : "CONNEXION AU MARCHÉ"}
</span>

        </div>
        <span className="trading-demo-badge">PAPER TRADING</span>
      </div>

      {!user ? (
        <div className="trading-login-message">
          <p>
            Connectez-vous pour accéder à votre compte de trading démo.
          </p>
          <Link href="/connexion">Se connecter</Link>
        </div>
      ) : (
        
<>
  <div className="trading-chart-panel">
    <div className="trading-chart-header">
      <div>
        <span className="trading-chart-eyebrow">
          OKX PUBLIC SPOT · {symbol}/USDT
        </span>
        <h3>Graphique de marché</h3>
      </div>

      <span className={`trading-chart-status ${chartStatus}`}>
        {chartStatus === "live"
          ? "● EN DIRECT"
          : chartStatus === "connecting"
            ? "CONNEXION..."
            : chartStatus === "reconnecting"
              ? "RECONNEXION..."
              : "FLUX INDISPONIBLE"}
      </span>
    </div>

    <div className="trading-chart-timeframes">
      {CHART_TIMEFRAMES.map((item) => (
        <button
          type="button"
          key={item.value}
          className={
            chartTimeframe === item.value ? "active" : ""
          }
          onClick={() => setChartTimeframe(item.value)}
        >
          {item.label}
        </button>
      ))}
    </div>

    {chartLoading && chartCandles.length === 0 ? (
      <div className="trading-chart-empty">
        Chargement des chandeliers historiques...
      </div>
    ) : (
      <TradingCandleChart candles={chartCandles} />
    )}

    <p className="trading-chart-note">
      Données analytiques OKX actualisées par WebSocket.
      Les ordres démo utilisent toujours les cotations NOVATRADE.
    </p>
  </div>

  <div className="trading-account-summary">

            <div>
              <small>Solde disponible</small>
              <strong>
                {loading
                  ? "Chargement..."
                  : account
                    ? `$${account.balance.toLocaleString("en-US", {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}`
                    : "--"}
              </strong>
            </div>

            <div>
              <small>Actifs détenus</small>
              <strong>
                {Object.keys(account?.positions || {}).length}
              </strong>
            </div>

            <div>
              <small>Ordres en attente</small>
              <strong>{pendingOrders.length}</strong>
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

            <label htmlFor="trading-order-type">Type d'ordre</label>
            <select
              id="trading-order-type"
              value={orderType}
              onChange={(event) => setOrderType(event.target.value)}
            >
              <option value="market">Market — Exécution immédiate</option>
              <option value="limit">Limit — Prix défini</option>
            </select>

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

            {orderType === "limit" && (
              <>
                <label htmlFor="trading-limit-price">
                  Prix limite en USD
                </label>
                <input
                  id="trading-limit-price"
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={limitPrice}
                  onChange={(event) => setLimitPrice(event.target.value)}
                  required
                />
                <p className="trading-hint">
                  {side === "buy"
  ? "L'achat sera déclenché lorsque le prix du marché sera inférieur ou égal à votre prix limite."
  : "La vente sera déclenchée lorsque le prix du marché sera supérieur ou égal à votre prix limite."}
                </p>
              </>
            )}

            <div className="trading-estimate">
              <span>Prix du marché actuel</span>
              <strong>
                ${price.toLocaleString("en-US", {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </strong>

              <span>Montant estimé au prix actuel</span>
              <strong>
                ${total.toLocaleString("en-US", {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </strong>
            </div>

            <button
              type="submit"
              className={`trading-submit ${side}`}
              disabled={submitting || loading || !price || !account || !marketFresh}
            >
              {submitting
                ? "Traitement en cours..."
                : orderType === "limit"
                  ? "Placer l'ordre Limit"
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
            <div className="trading-heading">
  <h3>Ordres en attente</h3>
</div>

            {pendingOrders.length === 0 ? (
              <p>Aucun ordre en attente.</p>
            ) : (
              pendingOrders.map((order) => (
                <div className="trading-order-row" key={order.id}>
                  <strong>{order.symbol}</strong>
                  <span>
                    {order.side === "buy" ? "Achat" : "Vente"}
                  </span>
                  <span>
                    Limite : $
                    {Number(order.limitPrice).toLocaleString("en-US", {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </span>
                  <strong>{getOrderStatus(order.status)}</strong>
                </div>
              ))
            )}
          </div>

          <div className="trading-orders">
            <h3>Historique des ordres</h3>

            {orders.length === 0 ? (
              <p>Aucun ordre enregistré pour le moment.</p>
            ) : (
              orders.map((order) => (
                <div className="trading-order-row" key={order.id}>
                  <strong>{order.symbol}</strong>

                  <span className={order.side === "buy" ? "positive" : "negative"}>
                    {order.side === "buy" ? "Achat" : "Vente"}
                  </span>

                  <span>
                    {order.orderType === "limit" ? "Limit" : "Market"}
                  </span>

                  <strong>
                    {order.status === "pending"
                      ? "En attente"
                      : order.status === "rejected"
                        ? "Rejeté"
                        : `$${Number(order.total || 0).toFixed(2)}`}
                  </strong>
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

