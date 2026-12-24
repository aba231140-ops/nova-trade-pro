
import { adminAuth, adminDb } from "@/lib/firebase-admin";
import { FieldValue } from "firebase-admin/firestore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SYMBOLS = ["BTC", "ETH", "SOL", "BNB"];
const INITIAL_BALANCE_CENTS = 2500000;
const UNIT_SCALE = 100000000;
const MAX_MARKET_AGE_MS = 180000;

async function authenticate(request) {
  const authorization = request.headers.get("authorization");

  if (!authorization?.startsWith("Bearer ")) {
    throw new Error("UNAUTHORIZED");
  }

  return adminAuth.verifyIdToken(authorization.slice(7));
}

// Lire exclusivement les cours publiés par le moteur de marché.
async function getLiveMarketPrices() {
  const snapshot = await adminDb
    .collection("marketPrices")
    .doc("current")
    .get();

  if (!snapshot.exists) {
    throw new Error("MARKET_DATA_UNAVAILABLE");
  }

  const data = snapshot.data();
  const updatedAt = data.updatedAt;

  if (!updatedAt || typeof updatedAt.toMillis !== "function") {
    throw new Error("MARKET_DATA_UNAVAILABLE");
  }

  const timestamp = updatedAt.toMillis();
  const age = Date.now() - timestamp;

  if (age < -30000 || age > MAX_MARKET_AGE_MS) {
    throw new Error("MARKET_DATA_UNAVAILABLE");
  }

  const prices = {};
  const pricesCents = {};

  for (const symbol of SYMBOLS) {
    const price = data[symbol];

    if (
      typeof price !== "number" ||
      !Number.isFinite(price) ||
      price <= 0
    ) {
      throw new Error("MARKET_DATA_UNAVAILABLE");
    }

    prices[symbol] = price;
    pricesCents[symbol] = Math.round(price * 100);
  }

  return {
    prices,
    pricesCents,
    source: data.source || "public-market-feed",
    sources: data.sources || {},
    updatedAt: new Date(timestamp).toISOString(),
  };
}

async function getOrCreateAccount(uid) {
  const accountRef = adminDb.collection("demoAccounts").doc(uid);

  await adminDb.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(accountRef);

    if (!snapshot.exists) {
      transaction.set(accountRef, {
        balanceCents: INITIAL_BALANCE_CENTS,
        positions: {},
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
  });

  const snapshot = await accountRef.get();
  return snapshot.data();
}

// Traiter les ordres limites avec les cours réels du moteur.
async function processPendingOrders(uid, pricesCents) {
  const accountRef = adminDb.collection("demoAccounts").doc(uid);

  const pendingSnapshot = await accountRef
    .collection("orders")
    .where("status", "==", "pending")
    .limit(50)
    .get();

  for (const pendingDoc of pendingSnapshot.docs) {
    await adminDb.runTransaction(async (transaction) => {
      const orderSnapshot = await transaction.get(pendingDoc.ref);

      if (!orderSnapshot.exists) return;

      const order = orderSnapshot.data();

      if (order.status !== "pending") return;

      const marketPriceCents = pricesCents[order.symbol];

      if (
        !marketPriceCents ||
        !Number.isSafeInteger(order.quantityUnits) ||
        !Number.isSafeInteger(order.limitPriceCents)
      ) {
        return;
      }

      const triggered =
        order.side === "buy"
          ? marketPriceCents <= order.limitPriceCents
          : marketPriceCents >= order.limitPriceCents;

      if (!triggered) return;

      const accountSnapshot = await transaction.get(accountRef);

      if (!accountSnapshot.exists) {
        transaction.update(pendingDoc.ref, {
          status: "rejected",
          rejectionReason: "Compte démo introuvable.",
          processedAt: FieldValue.serverTimestamp(),
        });
        return;
      }

      const account = accountSnapshot.data();
      const positions = { ...(account.positions || {}) };

      const position = positions[order.symbol] || {
        quantityUnits: 0,
        costCents: 0,
      };

      const totalCents = Math.round(
        (marketPriceCents * order.quantityUnits) / UNIT_SCALE
      );

      let balanceCents = account.balanceCents;
      let quantityUnits = position.quantityUnits;
      let costCents = position.costCents;

      if (order.side === "buy") {
        if (balanceCents < totalCents) {
          transaction.update(pendingDoc.ref, {
            status: "rejected",
            rejectionReason: "Solde démo insuffisant au déclenchement.",
            processedAt: FieldValue.serverTimestamp(),
          });
          return;
        }

        balanceCents -= totalCents;
        quantityUnits += order.quantityUnits;
        costCents += totalCents;
      } else if (order.side === "sell") {
        if (quantityUnits < order.quantityUnits) {
          transaction.update(pendingDoc.ref, {
            status: "rejected",
            rejectionReason: "Quantité d'actif insuffisante au déclenchement.",
            processedAt: FieldValue.serverTimestamp(),
          });
          return;
        }

        const costRemoved = Math.round(
          (costCents * order.quantityUnits) / quantityUnits
        );

        balanceCents += totalCents;
        quantityUnits -= order.quantityUnits;
        costCents = Math.max(0, costCents - costRemoved);
      } else {
        return;
      }

      if (quantityUnits === 0) {
        delete positions[order.symbol];
      } else {
        positions[order.symbol] = {
          quantityUnits,
          costCents,
        };
      }

      transaction.update(accountRef, {
        balanceCents,
        positions,
        updatedAt: FieldValue.serverTimestamp(),
      });

      transaction.update(pendingDoc.ref, {
        status: "executed",
        price: marketPriceCents / 100,
        total: totalCents / 100,
        executedAt: FieldValue.serverTimestamp(),
      });
    });
  }
}

// GET : compte, cours en direct et historique.
export async function GET(request) {
  try {
    const decoded = await authenticate(request);

// Créer le compte dès la connexion, indépendamment du flux de marché.
// Les comptes existants ne sont jamais réinitialisés.
await getOrCreateAccount(decoded.uid);

const market = await getLiveMarketPrices();
    await processPendingOrders(decoded.uid, market.pricesCents);

    const accountRef = adminDb
      .collection("demoAccounts")
      .doc(decoded.uid);

    const [accountSnapshot, ordersSnapshot] = await Promise.all([
      accountRef.get(),
      accountRef
        .collection("orders")
        .orderBy("createdAt", "desc")
        .limit(50)
        .get(),
    ]);

    const account = accountSnapshot.data();

    const orders = ordersSnapshot.docs.map((doc) => ({
      id: doc.id,
      ...doc.data(),
    }));

    return Response.json({
      success: true,
      account: {
        balance: account.balanceCents / 100,
        positions: account.positions || {},
      },
      prices: market.prices,
      marketData: {
        source: market.source,
        sources: market.sources,
        updatedAt: market.updatedAt,
      },
      orders,
    });
  } catch (error) {
    if (error.message === "UNAUTHORIZED") {
      return Response.json(
        { success: false, message: "Connexion requise." },
        { status: 401 }
      );
    }

    if (error.message === "MARKET_DATA_UNAVAILABLE") {
      return Response.json(
        {
          success: false,
          message: "Cours de marché indisponibles ou trop anciens. Les opérations sont temporairement suspendues.",
        },
        { status: 503 }
      );
    }

    console.error("Erreur chargement trading démo :", error);

    return Response.json(
      { success: false, message: "Impossible de charger le compte démo." },
      { status: 500 }
    );
  }
}

// POST : ordres Market et Limit basés sur les cours du moteur.
export async function POST(request) {
  try {
    const decoded = await authenticate(request);
    const body = await request.json();

    const {
      side,
      symbol,
      quantity,
      orderType = "market",
      limitPrice,
    } = body;

    if (!["buy", "sell"].includes(side)) {
      return Response.json(
        { success: false, message: "Type d'ordre invalide." },
        { status: 400 }
      );
    }

    if (!SYMBOLS.includes(symbol)) {
      return Response.json(
        { success: false, message: "Actif non disponible." },
        { status: 400 }
      );
    }

    if (!["market", "limit"].includes(orderType)) {
      return Response.json(
        { success: false, message: "Type d'ordre non pris en charge." },
        { status: 400 }
      );
    }

    if (
      typeof quantity !== "number" ||
      !Number.isFinite(quantity) ||
      quantity <= 0 ||
      quantity > 1000000
    ) {
      return Response.json(
        { success: false, message: "Quantité invalide." },
        { status: 400 }
      );
    }

    const quantityUnits = Math.round(quantity * UNIT_SCALE);

    if (
      quantityUnits <= 0 ||
      Math.abs(quantity - quantityUnits / UNIT_SCALE) > 0.000000001
    ) {
      return Response.json(
        { success: false, message: "Précision de quantité invalide." },
        { status: 400 }
      );
    }

    let limitPriceCents = null;

    if (orderType === "limit") {
      if (
        typeof limitPrice !== "number" ||
        !Number.isFinite(limitPrice) ||
        limitPrice <= 0 ||
        limitPrice > 1000000000
      ) {
        return Response.json(
          { success: false, message: "Prix limite invalide." },
          { status: 400 }
        );
      }

      limitPriceCents = Math.round(limitPrice * 100);

      if (limitPriceCents <= 0) {
        return Response.json(
          { success: false, message: "Prix limite invalide." },
          { status: 400 }
        );
      }
    }

    const idempotencyKey = request.headers.get("idempotency-key");

    if (
      !idempotencyKey ||
      !/^[a-zA-Z0-9_-]{8,100}$/.test(idempotencyKey)
    ) {
      return Response.json(
        { success: false, message: "Identifiant d'ordre invalide." },
        { status: 400 }
      );
    }

    // Aucun ordre ne peut utiliser un cours statique ou périmé.
    const market = await getLiveMarketPrices();
    const marketPriceCents = market.pricesCents[symbol];

    const accountRef = adminDb
      .collection("demoAccounts")
      .doc(decoded.uid);

    const orderRef = accountRef
      .collection("orders")
      .doc(idempotencyKey);

    const result = await adminDb.runTransaction(async (transaction) => {
      const orderSnapshot = await transaction.get(orderRef);
      const accountSnapshot = await transaction.get(accountRef);

      if (orderSnapshot.exists) {
        if (!accountSnapshot.exists) {
          throw new Error("ACCOUNT_NOT_FOUND");
        }

        return {
          duplicate: true,
          order: orderSnapshot.data(),
          account: accountSnapshot.data(),
        };
      }

      const account = accountSnapshot.exists
        ? accountSnapshot.data()
        : {
            balanceCents: INITIAL_BALANCE_CENTS,
            positions: {},
          };

      const positions = { ...(account.positions || {}) };

      const currentPosition = positions[symbol] || {
        quantityUnits: 0,
        costCents: 0,
      };

      const shouldExecute =
        orderType === "market" ||
        (side === "buy"
          ? marketPriceCents <= limitPriceCents
          : marketPriceCents >= limitPriceCents);

      if (!shouldExecute) {
        const pendingOrder = {
          side,
          symbol,
          orderType,
          quantity: quantityUnits / UNIT_SCALE,
          quantityUnits,
          limitPrice: limitPriceCents / 100,
          limitPriceCents,
          status: "pending",
          createdAt: FieldValue.serverTimestamp(),
        };

        if (!accountSnapshot.exists) {
          transaction.set(accountRef, {
            balanceCents: INITIAL_BALANCE_CENTS,
            positions: {},
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });
        }

        transaction.create(orderRef, pendingOrder);

        return {
          duplicate: false,
          order: pendingOrder,
          account: {
            balanceCents: account.balanceCents,
            positions,
          },
        };
      }

      const totalCents = Math.round(
        (marketPriceCents * quantityUnits) / UNIT_SCALE
      );

      if (totalCents <= 0) {
        throw new Error("INVALID_TOTAL");
      }

      let balanceCents = account.balanceCents;
      let quantityNow = currentPosition.quantityUnits;
      let costCents = currentPosition.costCents;

      if (side === "buy") {
        if (balanceCents < totalCents) {
          throw new Error("INSUFFICIENT_BALANCE");
        }

        balanceCents -= totalCents;
        quantityNow += quantityUnits;
        costCents += totalCents;
      } else {
        if (quantityNow < quantityUnits) {
          throw new Error("INSUFFICIENT_ASSET");
        }

        const costRemoved = Math.round(
          (costCents * quantityUnits) / quantityNow
        );

        balanceCents += totalCents;
        quantityNow -= quantityUnits;
        costCents = Math.max(0, costCents - costRemoved);
      }

      if (quantityNow === 0) {
        delete positions[symbol];
      } else {
        positions[symbol] = {
          quantityUnits: quantityNow,
          costCents,
        };
      }

      const order = {
        side,
        symbol,
        orderType,
        quantity: quantityUnits / UNIT_SCALE,
        quantityUnits,
        price: marketPriceCents / 100,
        total: totalCents / 100,
        status: "executed",
        createdAt: FieldValue.serverTimestamp(),
        ...(orderType === "limit"
          ? {
              limitPrice: limitPriceCents / 100,
              limitPriceCents,
            }
          : {}),
      };

      transaction.set(accountRef, {
        balanceCents,
        positions,
        updatedAt: FieldValue.serverTimestamp(),
        ...(accountSnapshot.exists
          ? {}
          : { createdAt: FieldValue.serverTimestamp() }),
      });

      transaction.create(orderRef, order);

      return {
        duplicate: false,
        order,
        account: {
          balanceCents,
          positions,
        },
      };
    });

    return Response.json({
      success: true,
      duplicate: result.duplicate,
      order: {
        ...result.order,
        id: idempotencyKey,
      },
      account: {
        balance: result.account.balanceCents / 100,
        positions: result.account.positions || {},
      },
    });
  } catch (error) {
    if (error.message === "UNAUTHORIZED") {
      return Response.json(
        { success: false, message: "Connexion requise." },
        { status: 401 }
      );
    }

    if (error.message === "MARKET_DATA_UNAVAILABLE") {
      return Response.json(
        {
          success: false,
          message: "Cours de marché indisponibles ou trop anciens. L'ordre n'a pas été exécuté.",
        },
        { status: 503 }
      );
    }

    if (error.message === "INSUFFICIENT_BALANCE") {
      return Response.json(
        { success: false, message: "Solde démo insuffisant." },
        { status: 400 }
      );
    }

    if (error.message === "INSUFFICIENT_ASSET") {
      return Response.json(
        { success: false, message: "Quantité d'actif insuffisante." },
        { status: 400 }
      );
    }

    if (error.message === "INVALID_TOTAL") {
      return Response.json(
        { success: false, message: "Montant d'ordre invalide." },
        { status: 400 }
      );
    }

    console.error("Erreur trading démo :", error);

    return Response.json(
      { success: false, message: "Impossible d'exécuter cet ordre." },
      { status: 500 }
    );
  }
}

