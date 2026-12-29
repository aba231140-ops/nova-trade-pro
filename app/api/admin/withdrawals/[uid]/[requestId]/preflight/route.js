
import { adminAuth, adminDb } from "@/lib/firebase-admin";
import { FieldValue } from "firebase-admin/firestore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function jsonError(message, status = 400) {
  return Response.json({ success: false, message }, { status });
}

async function authenticateAdmin(request) {
  const authorization = request.headers.get("authorization");

  if (!authorization?.startsWith("Bearer ")) {
    throw new Error("UNAUTHORIZED");
  }

  const decoded = await adminAuth.verifyIdToken(
    authorization.slice(7)
  );

  if (decoded.admin !== true) {
    throw new Error("ADMIN_REQUIRED");
  }

  return decoded;
}

export async function POST(request, context) {
  try {
    await authenticateAdmin(request);

    const params = await context.params;
    const ownerUid = String(params?.uid || "");
    const requestId = String(params?.requestId || "");

    if (
      !ownerUid ||
      !/^[a-zA-Z0-9_-]{16,80}$/.test(requestId)
    ) {
      return jsonError("Demande de retrait invalide.", 400);
    }

    const accountRef = adminDb
      .collection("liveAccounts")
      .doc(ownerUid);

    const withdrawalRef = accountRef
      .collection("withdrawals")
      .doc(requestId);

    const [accountSnapshot, withdrawalSnapshot] =
      await Promise.all([
        accountRef.get(),
        withdrawalRef.get(),
      ]);

    if (!accountSnapshot.exists || !withdrawalSnapshot.exists) {
      return jsonError("Demande de retrait introuvable.", 404);
    }

    const account = accountSnapshot.data();
    const withdrawal = withdrawalSnapshot.data();

    if (
      withdrawal.ownerUid !== ownerUid ||
      withdrawal.accountType !== "live" ||
      account.accountType !== "live"
    ) {
      return jsonError("Correspondance du compte invalide.", 409);
    }

    if (withdrawal.status !== "pending_review") {
      return jsonError(
        "Cette demande ne peut pas être préparée dans son état actuel.",
        409
      );
    }

    if (
      withdrawal.chainId !== 56 ||
      !["USDT", "USDC"].includes(withdrawal.asset) ||
      !Number.isSafeInteger(withdrawal.sourceAddressIndex) ||
      typeof withdrawal.amountUnits !== "string" ||
      typeof withdrawal.feeUnits !== "string" ||
      !withdrawal.sourceAddress ||
      !withdrawal.destinationAddress
    ) {
      return jsonError("Données de retrait incomplètes ou invalides.", 409);
    }

    const workerUrl = process.env.WITHDRAWAL_WORKER_URL;
    const workerSecret = process.env.WITHDRAWAL_WORKER_SECRET;

    if (!workerUrl || !workerSecret) {
      return jsonError(
        "Configuration du moteur de retrait indisponible.",
        503
      );
    }

    const endpoint =
      `${workerUrl.replace(/\/+$/, "")}/v1/withdrawals/preflight`;

    const workerResponse = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${workerSecret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        requestId,
        asset: withdrawal.asset,
        index: withdrawal.sourceAddressIndex,
        amountUnits: withdrawal.amountUnits,
        feeUnits: withdrawal.feeUnits,
        sourceAddress: withdrawal.sourceAddress,
        destinationAddress: withdrawal.destinationAddress,
      }),
      cache: "no-store",
    });

    const result = await workerResponse.json().catch(() => null);

    if (!workerResponse.ok || !result?.ok) {
      return Response.json(
        {
          success: false,
          message: "La préparation du retrait n'a pas été validée.",
          preflight: result,
        },
        { status: workerResponse.status || 502 }
      );
    }
    
    const expectedNetAmount = (
      BigInt(withdrawal.amountUnits) -
      BigInt(withdrawal.feeUnits)
    ).toString();

    const preflightIsValid =
      result.requestId === requestId &&
      result.chainId === 56 &&
      result.status === "preparation_validated" &&
      result.asset === withdrawal.asset &&
      result.sourceAddress?.toLowerCase() ===
        withdrawal.sourceAddress.toLowerCase() &&
      result.destinationAddress?.toLowerCase() ===
        withdrawal.destinationAddress.toLowerCase() &&
      result.amountUnits === withdrawal.amountUnits &&
      result.netAmountUnits === expectedNetAmount &&
      result.commissionUnits === withdrawal.feeUnits &&
      typeof result.tokenBalanceUnits === "string" &&
      result.readOnly === true &&
      result.transactionsBroadcast === false &&
      typeof result.estimatedGas?.netTransfer === "string" &&
      typeof result.estimatedGas?.commissionTransfer === "string" &&
      typeof result.estimatedGas?.gasPriceWei === "string" &&
      typeof result.estimatedGas?.treasuryFundingBNB === "string" &&
      typeof result.estimatedGas?.treasuryRequiredBNB === "string" &&
      typeof result.estimatedGas?.treasuryAvailableBNB === "string";

    if (!preflightIsValid) {
      return jsonError(
        "Les données du contrôle préalable sont incomplètes ou incohérentes.",
        502
      );
    }

        await withdrawalRef.update({
      preflightStatus: "validated",
      preflightValidatedAt: FieldValue.serverTimestamp(),
      preflightAsset: withdrawal.asset,
      preflightAmountUnits: withdrawal.amountUnits,
      preflightFeeUnits: withdrawal.feeUnits,
      preflightSourceAddress: withdrawal.sourceAddress,
      preflightDestinationAddress: withdrawal.destinationAddress,
      preflightSourceAddressIndex: withdrawal.sourceAddressIndex,
      updatedAt: FieldValue.serverTimestamp(),
    });

    return Response.json({
      success: true,
      preflight: result,
      readOnly: true,
      transactionsBroadcast: false,
    });
  } catch (error) {
    if (error.message === "UNAUTHORIZED") {
      return jsonError("Connexion requise.", 401);
    }

    if (error.message === "ADMIN_REQUIRED") {
      return jsonError("Accès administrateur requis.", 403);
    }

    console.error("Erreur préparation retrait :", error);

    return jsonError(
      "Impossible de préparer le retrait.",
      500
    );
  }
}
