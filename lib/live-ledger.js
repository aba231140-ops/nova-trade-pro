
import { adminDb } from "@/lib/firebase-admin";
import { FieldValue } from "firebase-admin/firestore";

function validateIdentity(uid, reservationId, asset) {
  if (
    typeof uid !== "string" ||
    !uid.trim() ||
    uid.includes("/")
  ) {
    throw new Error("INVALID_LIVE_ACCOUNT");
  }

  if (
    typeof reservationId !== "string" ||
    !/^[a-zA-Z0-9_-]{16,120}$/.test(reservationId)
  ) {
    throw new Error("INVALID_RESERVATION_ID");
  }

  if (
    typeof asset !== "string" ||
    !/^[A-Z0-9]{2,20}$/.test(asset)
  ) {
    throw new Error("INVALID_ASSET");
  }
}

function parseUnits(value, allowZero = true) {
  if (
    typeof value !== "string" ||
    !/^(0|[1-9]\d*)$/.test(value)
  ) {
    throw new Error("INVALID_AMOUNT_UNITS");
  }

  const units = BigInt(value);

  if (allowZero ? units < 0n : units <= 0n) {
    throw new Error("INVALID_AMOUNT_UNITS");
  }

  return units;
}

function readAccountUnits(account, field, asset) {
  const value = account[field]?.[asset];

  if (value === undefined) {
    if (field === "balanceUnits") {
      const legacyValue = account.balances?.[asset];

      if (legacyValue !== undefined && legacyValue !== null) {
        const legacyText = String(legacyValue).trim();

        const isZero = /^(?:0+(?:\.0*)?|0*\.0+)$/.test(
          legacyText
        );

        if (!isZero) {
          throw new Error("LIVE_BALANCE_MIGRATION_REQUIRED");
        }
      }
    }

    return 0n;
  }

  return parseUnits(String(value));
}

function getAccountRefs(uid, reservationId) {
  const accountRef = adminDb
    .collection("liveAccounts")
    .doc(uid);

  return {
    accountRef,
    reservationRef: accountRef
      .collection("reservations")
      .doc(reservationId),
  };
}

/**
 * Lit les soldes comptables d'un actif LIVE.
 */
export async function getLiveAssetBalance(uid, asset) {
  if (
    typeof uid !== "string" ||
    !uid.trim() ||
    uid.includes("/") ||
    typeof asset !== "string" ||
    !/^[A-Z0-9]{2,20}$/.test(asset)
  ) {
    throw new Error("INVALID_LIVE_ACCOUNT");
  }

  const accountRef = adminDb
    .collection("liveAccounts")
    .doc(uid);

  const snapshot = await accountRef.get();

  if (!snapshot.exists) {
    throw new Error("LIVE_ACCOUNT_NOT_FOUND");
  }

  const account = snapshot.data();

  if (account.accountType !== "live") {
    throw new Error("INVALID_ACCOUNT_TYPE");
  }

  const balance = readAccountUnits(
    account,
    "balanceUnits",
    asset
  );

  const withdrawalReserved = readAccountUnits(
    account,
    "withdrawalReservedUnits",
    asset
  );

  const spotReserved = readAccountUnits(
    account,
    "spotReservedUnits",
    asset
  );

  if (
    withdrawalReserved + spotReserved > balance
  ) {
    throw new Error("LIVE_BALANCE_INCONSISTENT");
  }

  return {
    asset,
    balanceUnits: balance.toString(),
    withdrawalReservedUnits: withdrawalReserved.toString(),
    spotReservedUnits: spotReserved.toString(),
    availableUnits: (
      balance - withdrawalReserved - spotReserved
    ).toString(),
  };
}

/**
 * Retourne uniquement le montant disponible.
 */
export async function getLiveAvailableBalance(uid, asset) {
  const result = await getLiveAssetBalance(uid, asset);

  return result.availableUnits;
}

/**
 * Réserve des fonds pour un ordre temporaire ou persistant.
 *
 * kind:
 * - temporary
 * - persistent
 */
export async function reserveLiveFunds({
  uid,
  reservationId,
  asset,
  amountUnits,
  kind,
  orderId = null,
  metadata = {},
}) {
  validateIdentity(uid, reservationId, asset);

  const amount = parseUnits(amountUnits, false);

  if (!["temporary", "persistent"].includes(kind)) {
    throw new Error("INVALID_RESERVATION_KIND");
  }

  if (
    orderId !== null &&
    (
      typeof orderId !== "string" ||
      !/^[a-zA-Z0-9_-]{1,120}$/.test(orderId)
    )
  ) {
    throw new Error("INVALID_ORDER_ID");
  }

  if (
    !metadata ||
    typeof metadata !== "object" ||
    Array.isArray(metadata)
  ) {
    throw new Error("INVALID_RESERVATION_METADATA");
  }

  const { accountRef, reservationRef } =
    getAccountRefs(uid, reservationId);

  return adminDb.runTransaction(async (transaction) => {
    const [accountSnapshot, reservationSnapshot] =
      await Promise.all([
        transaction.get(accountRef),
        transaction.get(reservationRef),
      ]);

    if (!accountSnapshot.exists) {
      throw new Error("LIVE_ACCOUNT_NOT_FOUND");
    }

    const account = accountSnapshot.data();

    if (account.accountType !== "live") {
      throw new Error("INVALID_ACCOUNT_TYPE");
    }

    if (reservationSnapshot.exists) {
      const existing = reservationSnapshot.data();

      const sameRequest =
        existing.ownerUid === uid &&
        existing.asset === asset &&
        existing.amountUnits === amount.toString() &&
        existing.kind === kind &&
        existing.orderId === orderId;

      if (!sameRequest) {
        throw new Error("RESERVATION_ID_CONFLICT");
      }

      return {
        existing: true,
        reservationId,
        status: existing.status,
        amountUnits: existing.amountUnits,
      };
    }

    const balance = readAccountUnits(
      account,
      "balanceUnits",
      asset
    );

    const withdrawalReserved = readAccountUnits(
      account,
      "withdrawalReservedUnits",
      asset
    );

    const spotReserved = readAccountUnits(
      account,
      "spotReservedUnits",
      asset
    );

    const available =
      balance - withdrawalReserved - spotReserved;

    if (available < 0n) {
      throw new Error("LIVE_BALANCE_INCONSISTENT");
    }

    if (amount > available) {
      throw new Error("INSUFFICIENT_AVAILABLE_BALANCE");
    }

    const nextReserved = spotReserved + amount;

    const reservation = {
      ownerUid: uid,
      accountType: "live",
      reservationId,
      asset,
      amountUnits: amount.toString(),
      kind,
      orderId,
      status: "reserved",
      metadata,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };

    transaction.create(reservationRef, reservation);

    transaction.update(accountRef, {
      [`spotReservedUnits.${asset}`]: nextReserved.toString(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    return {
      existing: false,
      reservationId,
      status: "reserved",
      amountUnits: amount.toString(),
      availableAfterUnits: (
        available - amount
      ).toString(),
    };
  });
}

/**
 * Marque une réservation comme étant en cours d'exécution.
 */
export async function markLiveReservationExecuting({
  uid,
  reservationId,
}) {
  if (
    typeof uid !== "string" ||
    !uid.trim() ||
    uid.includes("/") ||
    typeof reservationId !== "string" ||
    !/^[a-zA-Z0-9_-]{16,120}$/.test(reservationId)
  ) {
    throw new Error("INVALID_RESERVATION_ID");
  }

  const { reservationRef } = getAccountRefs(
    uid,
    reservationId
  );

  return adminDb.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reservationRef);

    if (!snapshot.exists) {
      throw new Error("RESERVATION_NOT_FOUND");
    }

    const reservation = snapshot.data();

    if (reservation.ownerUid !== uid) {
      throw new Error("RESERVATION_OWNERSHIP_INVALID");
    }

    if (reservation.status === "executing") {
      return {
        existing: true,
        status: "executing",
      };
    }

    if (reservation.status !== "reserved") {
      throw new Error("INVALID_RESERVATION_STATE");
    }

    transaction.update(reservationRef, {
      status: "executing",
      executionStartedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    return {
      existing: false,
      status: "executing",
    };
  });
}

/**
 * Bloque une réservation lorsque le résultat d'une opération
 * ne peut pas être confirmé.
 *
 * Aucune libération automatique n'est autorisée.
 */
export async function markLiveReservationUncertain({
  uid,
  reservationId,
  reason = "EXECUTION_RESULT_UNCONFIRMED",
}) {
  if (
    typeof uid !== "string" ||
    !uid.trim() ||
    uid.includes("/") ||
    typeof reservationId !== "string" ||
    !/^[a-zA-Z0-9_-]{16,120}$/.test(reservationId)
  ) {
    throw new Error("INVALID_RESERVATION_ID");
  }

  const { reservationRef } = getAccountRefs(
    uid,
    reservationId
  );

  return adminDb.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reservationRef);

    if (!snapshot.exists) {
      throw new Error("RESERVATION_NOT_FOUND");
    }

    const reservation = snapshot.data();

    if (reservation.ownerUid !== uid) {
      throw new Error("RESERVATION_OWNERSHIP_INVALID");
    }

    if (reservation.status === "pending_reconciliation") {
      return {
        existing: true,
        status: reservation.status,
      };
    }

    if (reservation.status !== "executing") {
      throw new Error("INVALID_RESERVATION_STATE");
    }

    transaction.update(reservationRef, {
      status: "pending_reconciliation",
      reconciliationReason: String(reason).slice(0, 180),
      reconciliationRequiredAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    return {
      existing: false,
      status: "pending_reconciliation",
    };
  });
}

/**
 * Libère une réservation uniquement si elle n'a pas commencé
 * son exécution.
 */
export async function releaseLiveFunds({
  uid,
  reservationId,
  reason = "CANCELLED",
}) {
  if (
    typeof uid !== "string" ||
    !uid.trim() ||
    uid.includes("/") ||
    typeof reservationId !== "string" ||
    !/^[a-zA-Z0-9_-]{16,120}$/.test(reservationId)
  ) {
    throw new Error("INVALID_RESERVATION_ID");
  }

  const { accountRef, reservationRef } =
    getAccountRefs(uid, reservationId);

  return adminDb.runTransaction(async (transaction) => {
    const [accountSnapshot, reservationSnapshot] =
      await Promise.all([
        transaction.get(accountRef),
        transaction.get(reservationRef),
      ]);

    if (!accountSnapshot.exists || !reservationSnapshot.exists) {
      throw new Error("RESERVATION_NOT_FOUND");
    }

    const account = accountSnapshot.data();
    const reservation = reservationSnapshot.data();

    if (
      account.accountType !== "live" ||
      reservation.ownerUid !== uid ||
      reservation.accountType !== "live"
    ) {
      throw new Error("RESERVATION_OWNERSHIP_INVALID");
    }

    if (reservation.status === "released") {
      return {
        existing: true,
        status: "released",
      };
    }

    if (reservation.status !== "reserved") {
      throw new Error("RESERVATION_CANNOT_BE_RELEASED");
    }

    const asset = reservation.asset;
    const amount = parseUnits(
      reservation.amountUnits,
      false
    );

    const currentReserved = readAccountUnits(
      account,
      "spotReservedUnits",
      asset
    );

    if (currentReserved < amount) {
      throw new Error("RESERVATION_BALANCE_INCONSISTENT");
    }

    const nextReserved = currentReserved - amount;

    transaction.update(accountRef, {
      [`spotReservedUnits.${asset}`]: nextReserved.toString(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    transaction.update(reservationRef, {
      status: "released",
      releaseReason: String(reason).slice(0, 180),
      releasedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    return {
      existing: false,
      status: "released",
      releasedUnits: amount.toString(),
    };
  });
}
