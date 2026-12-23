import { adminAuth, adminDb } from "@/lib/firebase-admin";
import { FieldValue } from "firebase-admin/firestore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Prix fixes de simulation — aucune cotation réelle.
const MARKET_PRICES = {
  BTC: 97842.5,
  ETH: 3482.16,
  SOL: 186.42,
  BNB: 712.8,
};

const INITIAL_BALANCE_CENTS = 2500000;
const UNIT_SCALE = 100000000;

async function authenticate(request) {
  const authorization = request.headers.get("authorization");

  if (!authorization?.startsWith("Bearer ")) {
    throw new Error("UNAUTHORIZED");
  }

  const token = authorization.slice(7);
  return adminAuth.verifyIdToken(token);
}

function getPriceCents(symbol) {
  const price = MARKET_PRICES[symbol];
  return price ? Math.round(price * 100) : null;
}

// Lire ou initialiser le compte démo sans écraser un compte existant.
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

// GET : consulter le solde, les positions et l'historique.
export async function GET(request) {
  try {
    const decoded = await authenticate(request);
    const account = await getOrCreateAccount(decoded.uid);

    const ordersSnapshot = await adminDb
      .collection("demoAccounts")
      .doc(decoded.uid)
      .collection("orders")
      .orderBy("createdAt", "desc")
      .limit(20)
      .get();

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
      prices: MARKET_PRICES,
      orders,
    });
  } catch (error) {
    if (error.message === "UNAUTHORIZED") {
      return Response.json(
        { success: false, message: "Connexion requise." },
        { status: 401 }
      );
    }

    return Response.json(
      { success: false, message: "Impossible de charger le compte démo." },
      { status: 500 }
    );
  }
}

// POST : exécuter un achat ou une vente simulée.
export async function POST(request) {
  try {
    const decoded = await authenticate(request);
    const body = await request.json();

    const { side, symbol, quantity } = body;

    if (!["buy", "sell"].includes(side)) {
      return Response.json(
        { success: false, message: "Type d'ordre invalide." },
        { status: 400 }
      );
    }

    if (!Object.prototype.hasOwnProperty.call(MARKET_PRICES, symbol)) {
      return Response.json(
        { success: false, message: "Actif non disponible." },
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

    const priceCents = getPriceCents(symbol);
    const totalCents = Math.round(
      (priceCents * quantityUnits) / UNIT_SCALE
    );

    if (totalCents <= 0) {
      return Response.json(
        { success: false, message: "Montant d'ordre invalide." },
        { status: 400 }
      );
    }

    const accountRef = adminDb.collection("demoAccounts").doc(decoded.uid);
    const orderRef = accountRef.collection("orders").doc(idempotencyKey);

    const result = await adminDb.runTransaction(async (transaction) => {
      const orderSnapshot = await transaction.get(orderRef);
      const accountSnapshot = await transaction.get(accountRef);

      // Empêcher l'exécution répétée d'un même ordre.
      if (orderSnapshot.exists) {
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

      const balanceCents = account.balanceCents;
      const positions = { ...(account.positions || {}) };
      const currentPosition = positions[symbol] || {
        quantityUnits: 0,
        costCents: 0,
      };

      let newBalance = balanceCents;
      let newQuantity = currentPosition.quantityUnits;
      let newCost = currentPosition.costCents;

      if (side === "buy") {
        if (balanceCents < totalCents) {
          throw new Error("INSUFFICIENT_BALANCE");
        }

        newBalance -= totalCents;
        newQuantity += quantityUnits;
        newCost += totalCents;
      } else {
        if (currentPosition.quantityUnits < quantityUnits) {
          throw new Error("INSUFFICIENT_ASSET");
        }

        const costRemoved = Math.round(
          (currentPosition.costCents * quantityUnits) /
            currentPosition.quantityUnits
        );

        newBalance += totalCents;
        newQuantity -= quantityUnits;
        newCost = Math.max(0, currentPosition.costCents - costRemoved);
      }

      if (newQuantity === 0) {
        delete positions[symbol];
      } else {
        positions[symbol] = {
          quantityUnits: newQuantity,
          costCents: newCost,
        };
      }

      const order = {
        side,
        symbol,
        quantity: quantityUnits / UNIT_SCALE,
        price: priceCents / 100,
        total: totalCents / 100,
        status: "executed",
        createdAt: FieldValue.serverTimestamp(),
      };

      transaction.set(accountRef, {
        balanceCents: newBalance,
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
          balanceCents: newBalance,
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

    console.error("Erreur trading démo :", error);

    return Response.json(
      { success: false, message: "Impossible d'exécuter cet ordre." },
      { status: 500 }
    );
  }
}
