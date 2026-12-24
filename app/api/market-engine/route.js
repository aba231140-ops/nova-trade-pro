
import { timingSafeEqual } from "node:crypto";
import { adminDb } from "@/lib/firebase-admin";
import { FieldPath, FieldValue } from "firebase-admin/firestore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SYMBOLS = ["BTC", "ETH", "SOL", "BNB"];
const UNIT_SCALE = 100000000;
const MAX_ACCOUNTS_PER_RUN = 20;
const MAX_ORDERS_PER_ACCOUNT = 20;

function isAuthorized(request) {
  const secret = process.env.CRON_SECRET;
  const authorization = request.headers.get("authorization");

  if (!secret || !authorization?.startsWith("Bearer ")) {
    return false;
  }

  const supplied = authorization.slice(7);
  const expectedBuffer = Buffer.from(secret);
  const suppliedBuffer = Buffer.from(supplied);

  return (
    expectedBuffer.length === suppliedBuffer.length &&
    timingSafeEqual(expectedBuffer, suppliedBuffer)
  );
}

function validatePrices(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const prices = {};

  for (const symbol of SYMBOLS) {
    const price = value[symbol];

    if (
      typeof price !== "number" ||
      !Number.isFinite(price) ||
      price <= 0 ||
      price > 1000000000
    ) {
      return null;
    }

    prices[symbol] = Math.round(price * 100);
  }

  return prices;
}

function validateSources(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const allowed = [
    "okx-public-spot",
    "binance-public-spot",
  ];

  const sources = {};

  for (const symbol of SYMBOLS) {
    if (!allowed.includes(value[symbol])) {
      return null;
    }

    sources[symbol] = value[symbol];
  }

  return sources;
}

async function processAccount(accountRef, prices) {
  const pendingSnapshot = await accountRef
    .collection("orders")
    .where("status", "==", "pending")
    .limit(MAX_ORDERS_PER_ACCOUNT)
    .get();

  let executed = 0;

  for (const pendingDoc of pendingSnapshot.docs) {
    const wasExecuted = await adminDb.runTransaction(async (transaction) => {
      const orderSnapshot = await transaction.get(pendingDoc.ref);

      if (!orderSnapshot.exists) return false;

      const order = orderSnapshot.data();

      if (
        order.status !== "pending" ||
        !prices[order.symbol] ||
        !Number.isSafeInteger(order.quantityUnits) ||
        !Number.isSafeInteger(order.limitPriceCents)
      ) {
        return false;
      }

      const marketPriceCents = prices[order.symbol];

      const triggered =
        order.side === "buy"
          ? marketPriceCents <= order.limitPriceCents
          : marketPriceCents >= order.limitPriceCents;

      if (!triggered) return false;

      const accountSnapshot = await transaction.get(accountRef);

      if (!accountSnapshot.exists) {
        transaction.update(pendingDoc.ref, {
          status: "rejected",
          rejectionReason: "Compte démo introuvable.",
          processedAt: FieldValue.serverTimestamp(),
        });

        return false;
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

          return false;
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

          return false;
        }

        const costRemoved = Math.round(
          (costCents * order.quantityUnits) / quantityUnits
        );

        balanceCents += totalCents;
        quantityUnits -= order.quantityUnits;
        costCents = Math.max(0, costCents - costRemoved);
      } else {
        return false;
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

      return true;
    });

    if (wasExecuted) executed += 1;
  }

  return executed;
}

export async function POST(request) {
  if (!isAuthorized(request)) {
    return Response.json(
      { success: false, message: "Accès non autorisé." },
      { status: 401 }
    );
  }

  try {
    const body = await request.json();
    const prices = validatePrices(body?.prices);
const sources = validateSources(body?.sources);

    if (!prices || !sources) {
      return Response.json(
        { success: false, message: "Données de marché invalides." },
        { status: 400 }
      );
    }

    const marketRef = adminDb.collection("marketPrices").doc("current");

    await marketRef.set({
      BTC: prices.BTC / 100,
      ETH: prices.ETH / 100,
      SOL: prices.SOL / 100,
      BNB: prices.BNB / 100,
      source:
  new Set(Object.values(sources)).size === 1
    ? Object.values(sources)[0]
    : "mixed-public-spot",
sources,
      updatedAt: FieldValue.serverTimestamp(),
    });

    const stateRef = adminDb
      .collection("marketEngine")
      .doc("state");

    const stateSnapshot = await stateRef.get();
    const lastAccountId = stateSnapshot.data()?.lastAccountId;

    const accountsRef = adminDb.collection("demoAccounts");

    let query = accountsRef
      .orderBy(FieldPath.documentId())
      .limit(MAX_ACCOUNTS_PER_RUN);

    if (lastAccountId) {
      const lastAccountSnapshot = await accountsRef
        .doc(lastAccountId)
        .get();

      if (lastAccountSnapshot.exists) {
        query = accountsRef
          .orderBy(FieldPath.documentId())
          .startAfter(lastAccountSnapshot)
          .limit(MAX_ACCOUNTS_PER_RUN);
      }
    }

    let accountsSnapshot = await query.get();

    if (accountsSnapshot.empty && lastAccountId) {
      accountsSnapshot = await accountsRef
        .orderBy(FieldPath.documentId())
        .limit(MAX_ACCOUNTS_PER_RUN)
        .get();
    }

    let executedOrders = 0;

    for (const accountDoc of accountsSnapshot.docs) {
      executedOrders += await processAccount(
        accountDoc.ref,
        prices
      );
    }

    const nextCursor =
      accountsSnapshot.docs.length === MAX_ACCOUNTS_PER_RUN
        ? accountsSnapshot.docs[
            accountsSnapshot.docs.length - 1
          ].id
        : null;

    await stateRef.set({
      lastAccountId: nextCursor,
      updatedAt: FieldValue.serverTimestamp(),
    });

    return Response.json({
      success: true,
      processedAccounts: accountsSnapshot.size,
      executedOrders,
      prices: {
        BTC: prices.BTC / 100,
        ETH: prices.ETH / 100,
        SOL: prices.SOL / 100,
        BNB: prices.BNB / 100,
      },
    });
  } catch (error) {
    console.error("Erreur moteur de marché :", error);

    return Response.json(
      {
        success: false,
        message: "Le moteur de marché n'a pas pu traiter les données.",
      },
      { status: 500 }
    );
  }
}
