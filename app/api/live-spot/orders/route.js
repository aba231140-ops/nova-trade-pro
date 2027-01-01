
import { adminAuth, adminDb } from "@/lib/firebase-admin";
import { FieldValue } from "firebase-admin/firestore";
import { parseUnits } from "ethers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FEE_BPS = 50n;

function jsonError(message, status = 400) {
  return Response.json(
    { success: false, message },
    { status }
  );
}

async function authenticate(request) {
  const authorization = request.headers.get("authorization");

  if (!authorization?.startsWith("Bearer ")) {
    throw new Error("UNAUTHORIZED");
  }

  return adminAuth.verifyIdToken(authorization.slice(7));
}

function validId(value) {
  return (
    typeof value === "string" &&
    /^[a-zA-Z0-9_-]{16,80}$/.test(value)
  );
}

function validMarketId(value) {
  return (
    typeof value === "string" &&
    /^[A-Z0-9]+_USDT$/.test(value)
  );
}

function validDecimal(value, decimals) {
  if (
    typeof value !== "string" ||
    value.length > 50 ||
    !/^\d+(\.\d+)?$/.test(value) ||
    !Number.isInteger(decimals) ||
    decimals < 0 ||
    decimals > 36
  ) {
    return false;
  }

  return (value.split(".")[1] || "").length <= decimals;
}

function readUnits(account, field, asset) {
  const value = account[field]?.[asset];

  if (value === undefined || value === null) {
    if (field === "balanceUnits") {
      const legacy = account.balances?.[asset];

      if (
        legacy !== undefined &&
        legacy !== null &&
        !/^(?:0+(?:\.0*)?|0*\.0+)$/.test(String(legacy).trim())
      ) {
        throw new Error("LIVE_BALANCE_MIGRATION_REQUIRED");
      }
    }

    return 0n;
  }

  const text = String(value);

  if (!/^(0|[1-9]\d*)$/.test(text)) {
    throw new Error("INVALID_LIVE_BALANCE_UNITS");
  }

  return BigInt(text);
}

async function verifyWallet(account) {
  const addressIndex = account.depositAddressIndex;
  const expectedAddress = account.depositAddress;
  const workerUrl = process.env.WITHDRAWAL_WORKER_URL;
  const workerSecret = process.env.WITHDRAWAL_WORKER_SECRET;

  if (
    !Number.isSafeInteger(addressIndex) ||
    addressIndex < 0 ||
    addressIndex >= 0x80000000 ||
    typeof expectedAddress !== "string" ||
    !/^0x[a-fA-F0-9]{40}$/.test(expectedAddress)
  ) {
    throw new Error("LIVE_WALLET_NOT_READY");
  }

  if (!workerUrl || !workerSecret) {
    throw new Error("WALLET_VERIFICATION_UNAVAILABLE");
  }

  const response = await fetch(
    `${workerUrl.replace(/\/+$/, "")}/v1/spot/wallet/verify`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${workerSecret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        addressIndex,
        expectedAddress,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(30000),
    }
  );

  const result = await response.json().catch(() => null);

  if (
    !response.ok ||
    result?.ok !== true ||
    result?.verified !== true
  ) {
    throw new Error("LIVE_WALLET_VERIFICATION_FAILED");
  }
}

async function loadAuthorizedAccount(uid, requireTrading = true) {
  const accountRef = adminDb.collection("liveAccounts").doc(uid);
  const snapshot = await accountRef.get();

  if (!snapshot.exists) {
    throw new Error("LIVE_ACCOUNT_NOT_FOUND");
  }

  const account = snapshot.data();

  if (
    account.accountType !== "live" ||
    account.ownerUid !== uid
  ) {
    throw new Error("LIVE_ACCOUNT_ACCESS_DENIED");
  }

  if (
  requireTrading &&
  account.permissions?.trading !== true
) {
  throw new Error("LIVE_TRADING_NOT_AUTHORIZED");
  }

  return { accountRef, account };
}

async function loadVerifiedMarket(marketId) {
  const snapshot = await adminDb
    .collection("liveSpotMarkets")
    .doc(marketId)
    .get();

  if (!snapshot.exists) {
    throw new Error("MARKET_NOT_FOUND");
  }

  const market = snapshot.data();

  if (
    market.enabled !== true ||
    market.chainId !== 56 ||
    market.contractVerified !== true ||
    market.liquidityVerified !== true ||
    marketId !== `${market.baseAsset}_USDT` ||
    !Number.isInteger(market.baseDecimals) ||
    !Number.isInteger(market.quoteDecimals) ||
    market.baseDecimals < 0 ||
    market.baseDecimals > 36 ||
    market.quoteDecimals < 0 ||
    market.quoteDecimals > 36 ||
    !Array.isArray(market.verifiedPools) ||
    market.verifiedPools.length === 0
  ) {
    throw new Error("MARKET_NOT_AUTHORIZED");
  }

  return market;
}

export async function GET(request) {
  try {
    const decoded = await authenticate(request);
    const { accountRef } = await loadAuthorizedAccount(
  decoded.uid,
  false
);

    const snapshot = await accountRef
      .collection("spotOrders")
      .orderBy("createdAt", "desc")
      .limit(100)
      .get();

    return Response.json({
      success: true,
      accountType: "live",
      orders: snapshot.docs.map((document) => ({
        id: document.id,
        ...document.data(),
      })),
    });
  } catch (error) {
    if (error.message === "UNAUTHORIZED") {
      return jsonError("Connexion requise.", 401);
    }

    if (error.message === "LIVE_ACCOUNT_NOT_FOUND") {
      return jsonError("Compte LIVE introuvable.", 404);
    }

    if (error.message === "LIVE_TRADING_NOT_AUTHORIZED") {
      return jsonError("Le trading LIVE n'est pas autorisé.", 403);
    }

    console.error("Lecture des ordres Spot LIVE :", error);
    return jsonError("Impossible de charger les ordres LIVE.", 500);
  }
}

export async function POST(request) {
  try {
    const decoded = await authenticate(request);
    const body = await request.json();

    const orderId = String(body?.orderId || "");
    const marketId = String(body?.marketId || "");
    const side = body?.side;
    const quantityText = String(body?.quantity || "");
    const priceText = String(body?.limitPrice || "");

    if (!validId(orderId)) {
      return jsonError("Identifiant d'ordre invalide.", 400);
    }

    if (!validMarketId(marketId)) {
      return jsonError("Marché invalide.", 400);
    }

    if (!["buy", "sell"].includes(side)) {
      return jsonError("Sens de l'ordre invalide.", 400);
    }

    const { accountRef, account } =
      await loadAuthorizedAccount(decoded.uid);

    await verifyWallet(account);

    const market = await loadVerifiedMarket(marketId);

    if (
      !validDecimal(quantityText, market.baseDecimals) ||
      !validDecimal(priceText, market.quoteDecimals)
    ) {
      return jsonError(
        "Quantité ou prix avec une précision invalide.",
        400
      );
    }

    const quantityUnits = parseUnits(
      quantityText,
      market.baseDecimals
    );

    const priceUnits = parseUnits(
      priceText,
      market.quoteDecimals
    );

    if (quantityUnits <= 0n || priceUnits <= 0n) {
      return jsonError("Quantité et prix doivent être positifs.", 400);
    }

    // Valeur maximale de l'ordre en unités USDT.
    // Arrondi supérieur pour ne jamais sous-réserver.
    const scale = 10n ** BigInt(market.baseDecimals);
    const notionalUnits =
      (quantityUnits * priceUnits + scale - 1n) / scale;

    if (notionalUnits <= 0n) {
      return jsonError("Valeur de l'ordre invalide.", 400);
    }

    const feeUnits =
      (notionalUnits * FEE_BPS + 9999n) / 10000n;

    const reservedAsset =
      side === "buy" ? "USDT" : market.baseAsset;

    const reservedUnits =
      side === "buy"
        ? notionalUnits + feeUnits
        : quantityUnits;

    const reservationId = `limit_${orderId}`;
    const orderRef = accountRef
      .collection("spotOrders")
      .doc(orderId);
    const reservationRef = accountRef
      .collection("reservations")
      .doc(reservationId);

    const result = await adminDb.runTransaction(async (transaction) => {
      const [accountSnapshot, orderSnapshot, reservationSnapshot] =
        await Promise.all([
          transaction.get(accountRef),
          transaction.get(orderRef),
          transaction.get(reservationRef),
        ]);

      if (!accountSnapshot.exists) {
        throw new Error("LIVE_ACCOUNT_NOT_FOUND");
      }

      const currentAccount = accountSnapshot.data();

      if (
        currentAccount.accountType !== "live" ||
        currentAccount.ownerUid !== decoded.uid ||
        currentAccount.permissions?.trading !== true
      ) {
        throw new Error("LIVE_ACCOUNT_ACCESS_DENIED");
      }

            if (orderSnapshot.exists || reservationSnapshot.exists) {
        if (!orderSnapshot.exists || !reservationSnapshot.exists) {
          throw new Error("LIMIT_ORDER_RECORD_CONFLICT");
        }

        const existing = orderSnapshot.data();
        const existingReservation = reservationSnapshot.data();

        const sameRequest =
          existing.ownerUid === decoded.uid &&
          existing.accountType === "live" &&
          existing.marketId === marketId &&
          existing.side === side &&
          existing.quantityUnits === quantityUnits.toString() &&
          existing.limitPriceUnits === priceUnits.toString() &&
          existing.orderType === "limit" &&
          existing.reservationId === reservationId;

        const validReservation =
          existingReservation.ownerUid === decoded.uid &&
          existingReservation.accountType === "live" &&
          existingReservation.orderId === orderId &&
          existingReservation.reservationId === reservationId &&
          existingReservation.asset === reservedAsset &&
          existingReservation.amountUnits === reservedUnits.toString() &&
          existingReservation.kind === "persistent" &&
          existingReservation.status === "reserved";

        if (
          !sameRequest ||
          !validReservation ||
          existing.status !== "open"
        ) {
          throw new Error("LIMIT_ORDER_ID_CONFLICT");
        }

        return {
          existing: true,
          orderId,
          status: "open",
        };
            }

      const balance = readUnits(
        currentAccount,
        "balanceUnits",
        reservedAsset
      );

      const withdrawalReserved = readUnits(
        currentAccount,
        "withdrawalReservedUnits",
        reservedAsset
      );

      const spotReserved = readUnits(
        currentAccount,
        "spotReservedUnits",
        reservedAsset
      );

      const available =
        balance - withdrawalReserved - spotReserved;

      if (available < reservedUnits) {
        throw new Error("INSUFFICIENT_AVAILABLE_BALANCE");
      }

      transaction.create(reservationRef, {
        ownerUid: decoded.uid,
        accountType: "live",
        reservationId,
        asset: reservedAsset,
        amountUnits: reservedUnits.toString(),
        kind: "persistent",
        orderId,
        status: "reserved",
        metadata: {
          marketId,
          side,
          orderType: "limit",
        },
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      transaction.create(orderRef, {
        ownerUid: decoded.uid,
        accountType: "live",
        orderId,
        orderType: "limit",
        marketId,
        baseAsset: market.baseAsset,
        quoteAsset: "USDT",
        side,
        quantity: quantityText,
        quantityUnits: quantityUnits.toString(),
        limitPrice: priceText,
        limitPriceUnits: priceUnits.toString(),
        notionalUnits: notionalUnits.toString(),
        feeReserveUnits: feeUnits.toString(),
        reservedAsset,
        reservedUnits: reservedUnits.toString(),
        reservationId,
        chainId: 56,
        status: "open",
        executionEnabled: false,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      transaction.update(accountRef, {
        [`spotReservedUnits.${reservedAsset}`]:
          (spotReserved + reservedUnits).toString(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      return {
        existing: false,
        orderId,
        status: "open",
      };
    });

    return Response.json({
      success: true,
      accountType: "live",
      order: result,
      reserved: true,
      transactionsBroadcast: false,
    }, { status: result.existing ? 200 : 201 });
  } catch (error) {
    if (error.message === "UNAUTHORIZED") {
      return jsonError("Connexion requise.", 401);
    }

    if (error.message === "LIVE_ACCOUNT_NOT_FOUND") {
      return jsonError("Compte LIVE introuvable.", 404);
    }

    if (
      error.message === "LIVE_ACCOUNT_ACCESS_DENIED" ||
      error.message === "LIVE_TRADING_NOT_AUTHORIZED"
    ) {
      return jsonError("Accès au trading LIVE refusé.", 403);
    }

    if (error.message === "MARKET_NOT_FOUND") {
      return jsonError("Marché introuvable.", 404);
    }

    if (
      error.message === "MARKET_NOT_AUTHORIZED" ||
      error.message === "LIVE_WALLET_NOT_READY" ||
      error.message === "LIVE_WALLET_VERIFICATION_FAILED"
    ) {
      return jsonError("Marché ou portefeuille non autorisé.", 409);
    }

    if (error.message === "WALLET_VERIFICATION_UNAVAILABLE") {
      return jsonError("Vérification du portefeuille indisponible.", 503);
    }

    if (error.message === "INSUFFICIENT_AVAILABLE_BALANCE") {
      return jsonError("Solde LIVE disponible insuffisant.", 409);
    }

    if (
      error.message === "LIMIT_ORDER_ID_CONFLICT" ||
      error.message === "LIMIT_ORDER_RECORD_CONFLICT"
    ) {
      return jsonError("Conflit avec un ordre existant.", 409);
    }

    console.error("Création ordre limite Spot LIVE :", error);
    return jsonError("Impossible de créer cet ordre limite.", 500);
  }
}

export async function DELETE(request) {
  try {
    const decoded = await authenticate(request);
    const body = await request.json();
    const orderId = String(body?.orderId || "");

    if (!validId(orderId)) {
      return jsonError("Identifiant d'ordre invalide.", 400);
    }

    const { accountRef } = await loadAuthorizedAccount(
  decoded.uid,
  false
);

    const orderRef = accountRef
      .collection("spotOrders")
      .doc(orderId);

    const result = await adminDb.runTransaction(async (transaction) => {
      const orderSnapshot = await transaction.get(orderRef);

      if (!orderSnapshot.exists) {
        throw new Error("LIMIT_ORDER_NOT_FOUND");
      }

      const order = orderSnapshot.data();

      if (
        order.ownerUid !== decoded.uid ||
        order.accountType !== "live"
      ) {
        throw new Error("LIMIT_ORDER_OWNERSHIP_INVALID");
      }

      if (order.status === "cancelled") {
        return { existing: true, status: "cancelled" };
      }

      if (order.status !== "open") {
        throw new Error("LIMIT_ORDER_NOT_CANCELLABLE");
      }

      const reservationRef = accountRef
        .collection("reservations")
        .doc(order.reservationId);

      const accountSnapshot = await transaction.get(accountRef);
      const reservationSnapshot = await transaction.get(reservationRef);

      if (!accountSnapshot.exists || !reservationSnapshot.exists) {
        throw new Error("LIMIT_ORDER_RESERVATION_MISSING");
      }

      const account = accountSnapshot.data();
      const reservation = reservationSnapshot.data();

      if (
        account.accountType !== "live" ||
        reservation.ownerUid !== decoded.uid ||
        reservation.accountType !== "live" ||
        reservation.orderId !== orderId ||
        reservation.status !== "reserved"
      ) {
        throw new Error("LIMIT_ORDER_RESERVATION_INVALID");
      }

      const amount = BigInt(reservation.amountUnits);
      const currentReserved = readUnits(
        account,
        "spotReservedUnits",
        reservation.asset
      );

      if (currentReserved < amount) {
        throw new Error("RESERVATION_BALANCE_INCONSISTENT");
      }

      transaction.update(accountRef, {
        [`spotReservedUnits.${reservation.asset}`]:
          (currentReserved - amount).toString(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      transaction.update(reservationRef, {
        status: "released",
        releaseReason: "LIMIT_ORDER_CANCELLED",
        releasedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      transaction.update(orderRef, {
        status: "cancelled",
        cancelledAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      return { existing: false, status: "cancelled" };
    });

    return Response.json({
      success: true,
      accountType: "live",
      order: {
        orderId,
        status: result.status,
      },
      reservationReleased: true,
      transactionsBroadcast: false,
    });
  } catch (error) {
    if (error.message === "UNAUTHORIZED") {
      return jsonError("Connexion requise.", 401);
    }

    if (error.message === "LIMIT_ORDER_NOT_FOUND") {
      return jsonError("Ordre introuvable.", 404);
    }

    if (
      error.message === "LIMIT_ORDER_NOT_CANCELLABLE" ||
      error.message === "LIMIT_ORDER_RESERVATION_INVALID"
    ) {
      return jsonError("Cet ordre ne peut pas être annulé.", 409);
    }

    if (
      error.message === "LIMIT_ORDER_RESERVATION_MISSING" ||
      error.message === "RESERVATION_BALANCE_INCONSISTENT"
    ) {
      return jsonError("Réservation à réconcilier avant annulation.", 409);
    }

    console.error("Annulation ordre limite Spot LIVE :", error);
    return jsonError("Impossible d'annuler cet ordre.", 500);
  }
}
