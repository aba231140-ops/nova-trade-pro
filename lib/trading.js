
import { auth, db } from "@/lib/firebase";
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
} from "firebase/firestore";

const MARKET_SYMBOLS = ["BTC", "ETH", "SOL", "BNB"];
const MAX_MARKET_AGE_MS = 150000;

async function readResponse(response, defaultMessage) {
  let data;

  try {
    data = await response.json();
  } catch {
    throw new Error(defaultMessage);
  }

  if (!response.ok || !data.success) {
    throw new Error(data.message || defaultMessage);
  }

  return data;
}

export async function getDemoTradingState() {
  const user = auth.currentUser;

  if (!user) {
    throw new Error("Veuillez vous connecter.");
  }

  const token = await user.getIdToken();

  const response = await fetch("/api/trading", {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`,
    },
    cache: "no-store",
  });

  return readResponse(
    response,
    "Impossible de charger le compte démo."
  );
}

export async function placeDemoOrder({
  side,
  symbol,
  quantity,
  orderType = "market",
  limitPrice,
}) {
  const user = auth.currentUser;

  if (!user) {
    throw new Error("Veuillez vous connecter.");
  }

  const token = await user.getIdToken();
  const idempotencyKey = crypto.randomUUID();

  const response = await fetch("/api/trading", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({
      side,
      symbol,
      quantity,
      orderType,
      ...(orderType === "limit" ? { limitPrice } : {}),
    }),
  });

  return readResponse(
    response,
    "Impossible d'exécuter l'ordre."
  );
}

// Flux événementiel des cotations publiques.
export function subscribeToMarketPrices({ onPrices, onError }) {
  const marketRef = doc(db, "marketPrices", "current");

  return onSnapshot(
    marketRef,
    (snapshot) => {
      if (!snapshot.exists()) {
        onPrices({
          prices: {},
          source: null,
          sources: {},
          updatedAt: null,
          isFresh: false,
        });
        return;
      }

      const data = snapshot.data();
      const prices = {};

      for (const symbol of MARKET_SYMBOLS) {
        const value = Number(data[symbol]);

        if (Number.isFinite(value) && value > 0) {
          prices[symbol] = value;
        }
      }

      const updatedAt = data.updatedAt?.toDate?.() || null;
      const age = updatedAt
        ? Date.now() - updatedAt.getTime()
        : Infinity;

      const isFresh =
        MARKET_SYMBOLS.every((symbol) => prices[symbol] > 0) &&
        age >= -30000 &&
        age <= MAX_MARKET_AGE_MS;

      onPrices({
        prices,
        source: data.source || null,
        sources: data.sources || {},
        updatedAt,
        isFresh,
      });
    },
    (error) => {
      if (onError) onError(error);
    }
  );
}

// Synchronisation instantanée du compte et des ordres.
export function subscribeToDemoTradingState(
  uid,
  { onAccount, onOrders, onError }
) {
  const accountRef = doc(db, "demoAccounts", uid);

  const ordersRef = query(
    collection(db, "demoAccounts", uid, "orders"),
    orderBy("createdAt", "desc"),
    limit(50)
  );

  const unsubscribeAccount = onSnapshot(
    accountRef,
    (snapshot) => {
      if (!snapshot.exists()) {
        onAccount(null);
        return;
      }

      const data = snapshot.data();

      onAccount({
        balance: (data.balanceCents || 0) / 100,
        positions: data.positions || {},
      });
    },
    onError
  );

  const unsubscribeOrders = onSnapshot(
    ordersRef,
    (snapshot) => {
      const orders = snapshot.docs.map((orderDoc) => ({
        id: orderDoc.id,
        ...orderDoc.data(),
      }));

      onOrders(orders);
    },
    onError
  );

  return () => {
    unsubscribeAccount();
    unsubscribeOrders();
  };
}
