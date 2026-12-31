import { adminAuth, adminDb } from "@/lib/firebase-admin";
import { FieldValue } from "firebase-admin/firestore";
import { getAddress, isAddress, parseUnits, formatUnits } from "ethers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ASSETS = ["USDT", "USDC"];
const CHAIN_ID = 56;
const DECIMALS = 18;
const COMMISSION_BPS = 100n;
const MIN_COMMISSION_UNITS = parseUnits("0.5", DECIMALS);
const COMMISSION_TREASURY_ADDRESS = getAddress(
  "0x0980B4d5b7C5a964645fd95644195566e18696bF"
);

async function authenticate(request) {
  const authorization = request.headers.get("authorization");

  if (!authorization?.startsWith("Bearer ")) {
    throw new Error("UNAUTHORIZED");
  }

  return adminAuth.verifyIdToken(authorization.slice(7));
}

function jsonError(message, status = 400) {
  return Response.json({ success: false, message }, { status });
}

function serializeRequest(doc) {
  const data = doc.data();

  return {
    id: doc.id,
    asset: data.asset,
    amount: data.amount,
    feeAmount: data.feeAmount,
    netAmount: data.netAmount,
        commissionAddress: data.commissionAddress,
    commissionStatus: data.commissionStatus,
    sourceAddress: data.sourceAddress ?? null,
    sourceAddressIndex: data.sourceAddressIndex ?? null,
    destinationAddress: data.destinationAddress,
    network: data.network,
    chainId: data.chainId,
        status: data.status,
    execution: data.execution,
    fundingTxHash: data.fundingTxHash ?? null,
    netTransferTxHash: data.netTransferTxHash ?? null,
    commissionTxHash: data.commissionTxHash ?? null,
    executionCompletedAt:
      data.executionCompletedAt?.toDate?.()?.toISOString() ?? null,
    createdAt: data.createdAt?.toDate?.()?.toISOString() ?? null,
  };
}

export async function GET(request) {
  try {
    const decoded = await authenticate(request);

    const snapshot = await adminDb
      .collection("liveAccounts")
      .doc(decoded.uid)
      .collection("withdrawals")
      .orderBy("createdAt", "desc")
      .limit(50)
      .get();

    return Response.json({
      success: true,
      withdrawals: snapshot.docs.map(serializeRequest),
    });
  } catch (error) {
    if (error.message === "UNAUTHORIZED") {
      return jsonError("Connexion requise.", 401);
    }

    console.error("Erreur historique retraits :", error);
    return jsonError("Impossible de charger les demandes de retrait.", 500);
  }
}

export async function POST(request) {
  try {
    const decoded = await authenticate(request);
    const body = await request.json();

    const asset = String(body.asset || "").toUpperCase();
    const amountText = String(body.amount || "").trim();
    const destination = String(body.destinationAddress || "").trim();
    const requestId = String(body.requestId || "").trim();

    if (!ASSETS.includes(asset)) {
      return jsonError("Actif non accepté. Choisissez USDT ou USDC.");
    }

    if (!/^(?:0|[1-9]\d*)(?:\.\d{1,18})?$/.test(amountText)) {
      return jsonError("Montant invalide.");
    }

    if (!isAddress(destination)) {
      return jsonError("Adresse BNB Chain invalide.");
    }

    if (!/^[a-zA-Z0-9_-]{16,80}$/.test(requestId)) {
      return jsonError("Identifiant de demande invalide.");
    }

    const amountUnits = parseUnits(amountText, DECIMALS);

    if (amountUnits <= 0n) {
      return jsonError("Le montant doit être supérieur à zéro.");
    }

    const proportionalFeeUnits =
      (amountUnits * COMMISSION_BPS) / 10000n;

    const feeUnits =
      proportionalFeeUnits > MIN_COMMISSION_UNITS
        ? proportionalFeeUnits
        : MIN_COMMISSION_UNITS;

    const netAmountUnits = amountUnits - feeUnits;

    if (netAmountUnits <= 0n) {
      return jsonError(
        "Le montant doit être supérieur à la commission minimale de 0,50."
      );
    }

    const amount = formatUnits(amountUnits, DECIMALS);
    const feeAmount = formatUnits(feeUnits, DECIMALS);
    const netAmount = formatUnits(netAmountUnits, DECIMALS);
    const normalizedDestination = getAddress(destination);

    const accountRef = adminDb.collection("liveAccounts").doc(decoded.uid);
    const withdrawalRef = accountRef.collection("withdrawals").doc(requestId);

    const result = await adminDb.runTransaction(async (transaction) => {
      const [accountSnapshot, existingRequest] = await Promise.all([
        transaction.get(accountRef),
        transaction.get(withdrawalRef),
      ]);

      if (existingRequest.exists) {
        return {
          existing: true,
          withdrawal: serializeRequest(existingRequest),
        };
      }

      if (!accountSnapshot.exists) {
        throw new Error("LIVE_ACCOUNT_NOT_FOUND");
      }

      const account = accountSnapshot.data();

            if (account.accountType !== "live") {
        throw new Error("INVALID_ACCOUNT_TYPE");
      }

      if (
        typeof account.depositAddress !== "string" ||
        !isAddress(account.depositAddress) ||
        !Number.isSafeInteger(account.depositAddressIndex) ||
        account.depositAddressIndex < 0 ||
        account.depositAddressIndex >= 0x80000000
      ) {
        throw new Error("DEPOSIT_SOURCE_NOT_CONFIGURED");
      }

      const sourceAddress = getAddress(account.depositAddress);
      const sourceAddressIndex = account.depositAddressIndex;

      if (sourceAddress === normalizedDestination) {
        throw new Error("DESTINATION_EQUALS_SOURCE");
      }

      const balanceUnits = account.balanceUnits?.[asset] !== undefined
  ? BigInt(account.balanceUnits[asset])
  : parseUnits(String(account.balances?.[asset] || 0), DECIMALS);

const reservedUnits = BigInt(
  account.withdrawalReservedUnits?.[asset] || "0"
);

const spotReservedUnits = BigInt(
  account.spotReservedUnits?.[asset] || "0"
);

const availableUnits =
  balanceUnits - reservedUnits - spotReservedUnits;

if (availableUnits < 0n) {
  throw new Error("LIVE_BALANCE_INCONSISTENT");
}

if (amountUnits > availableUnits) {
  throw new Error("INSUFFICIENT_AVAILABLE_BALANCE");
}

      const nextReserved = reservedUnits + amountUnits;

      const withdrawal = {
        ownerUid: decoded.uid,
        accountType: "live",
        asset,
        amount,
        amountUnits: amountUnits.toString(),
        feeAmount,
        feeUnits: feeUnits.toString(),
        netAmount,
        netAmountUnits: netAmountUnits.toString(),
        commissionRateBps: Number(COMMISSION_BPS),
                commissionAddress: COMMISSION_TREASURY_ADDRESS,
        commissionStatus: "pending_transfer",
        sourceAddress,
        sourceAddressIndex,
        sourceDerivationPath: `m/44'/60'/0'/0/${sourceAddressIndex}`,
        destinationAddress: normalizedDestination,
        network: "BNB Smart Chain",
        chainId: CHAIN_ID,
        standard: "BEP-20",
        status: "pending_review",
        execution: "not_submitted",
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      };

      transaction.create(withdrawalRef, withdrawal);

      transaction.update(accountRef, {
        [`withdrawalReservedUnits.${asset}`]: nextReserved.toString(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      return {
        existing: false,
        withdrawal: {
          id: requestId,
          ...withdrawal,
          createdAt: null,
        },
      };
    });

    return Response.json({
      success: true,
      existing: result.existing,
      withdrawal: result.withdrawal,
    });
  } catch (error) {
    if (error.message === "UNAUTHORIZED") {
      return jsonError("Connexion requise.", 401);
    }

    if (error.message === "LIVE_ACCOUNT_NOT_FOUND") {
      return jsonError("Compte Live introuvable.", 404);
    }

        if (error.message === "INVALID_ACCOUNT_TYPE") {
      return jsonError("Type de compte invalide.", 400);
    }
    if (error.message === "LIVE_BALANCE_INCONSISTENT") {
  return jsonError(
    "Opération temporairement bloquée : vérification du solde nécessaire.",
    409
  );
    }

    if (error.message === "DEPOSIT_SOURCE_NOT_CONFIGURED") {
      return jsonError("Adresse source du compte Live non configurée.", 409);
    }

    if (error.message === "DESTINATION_EQUALS_SOURCE") {
      return jsonError("L'adresse de destination doit être différente de l'adresse source.", 400);
    }

    if (error.message === "INSUFFICIENT_AVAILABLE_BALANCE") {
      return jsonError("Solde disponible insuffisant.", 400);
    }

    console.error("Erreur création retrait :", error);
    return jsonError("Impossible d'enregistrer la demande de retrait.", 500);
  }
}

