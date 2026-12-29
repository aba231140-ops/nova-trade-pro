
import { adminAuth, adminDb } from "@/lib/firebase-admin";
import { FieldValue } from "firebase-admin/firestore";
import { formatUnits, parseUnits } from "ethers";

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
  let withdrawalRef = null;
  let requestId = "";
  let executionClaimed = false;

  try {
    const admin = await authenticateAdmin(request);
    const params = await context.params;

    const ownerUid = String(params?.uid || "");
    requestId = String(params?.requestId || "");

    if (
      !ownerUid ||
      !/^[a-zA-Z0-9_-]{16,80}$/.test(requestId)
    ) {
      return jsonError("Demande de retrait invalide.", 400);
    }
        const workerUrl = process.env.WITHDRAWAL_WORKER_URL;
    const workerSecret = process.env.WITHDRAWAL_WORKER_SECRET;

    if (!workerUrl || !workerSecret) {
      throw new Error("WORKER_CONFIGURATION_MISSING");
    }

    const accountRef = adminDb
      .collection("liveAccounts")
      .doc(ownerUid);

    withdrawalRef = accountRef
      .collection("withdrawals")
      .doc(requestId);

    const withdrawal = await adminDb.runTransaction(
      async (transaction) => {
        const [accountSnapshot, withdrawalSnapshot] =
          await Promise.all([
            transaction.get(accountRef),
            transaction.get(withdrawalRef),
          ]);

        if (
          !accountSnapshot.exists ||
          !withdrawalSnapshot.exists
        ) {
          throw new Error("WITHDRAWAL_NOT_FOUND");
        }

        const account = accountSnapshot.data();
        const data = withdrawalSnapshot.data();

        if (
          account.accountType !== "live" ||
          data.ownerUid !== ownerUid ||
          data.accountType !== "live"
        ) {
          throw new Error("WITHDRAWAL_OWNERSHIP_INVALID");
        }

        if (
          data.status !== "approved" ||
          data.execution !== "awaiting_engine"
        ) {
          throw new Error("WITHDRAWAL_NOT_READY");
        }

        if (
          data.chainId !== 56 ||
          !["USDT", "USDC"].includes(data.asset) ||
          !Number.isSafeInteger(data.sourceAddressIndex) ||
          data.sourceAddressIndex < 0 ||
          !/^[1-9]\d*$/.test(String(data.amountUnits || "")) ||
          !/^[1-9]\d*$/.test(String(data.feeUnits || "")) ||
          !data.sourceAddress ||
          !data.destinationAddress
        ) {
          throw new Error("WITHDRAWAL_DATA_INVALID");
        }

        transaction.update(withdrawalRef, {
          execution: "submitting",
          executionStartedAt: FieldValue.serverTimestamp(),
          executionBy: admin.uid,
          updatedAt: FieldValue.serverTimestamp(),
        });

        return data;
      }
    );

    executionClaimed = true;


    const endpoint =
      `${workerUrl.replace(/\/+$/, "")}/v1/withdrawals/execute`;

    let workerResponse;
    let workerResult = null;

    try {
      workerResponse = await fetch(endpoint, {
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
        signal: AbortSignal.timeout(120000),
      });

      workerResult = await workerResponse.json().catch(() => null);
    } catch (error) {
      await withdrawalRef.update({
        execution: "reconciliation_required",
        executionError: "WORKER_RESPONSE_UNCONFIRMED",
        updatedAt: FieldValue.serverTimestamp(),
      });

      return jsonError(
        "Le résultat du moteur n'a pas pu être confirmé. Une vérification est nécessaire avant toute nouvelle action.",
        502
      );
    }

    const transactionHashes = {
      fundingTxHash: workerResult?.fundingTxHash || null,
      netTransferTxHash: workerResult?.netTransferTxHash || null,
      commissionTxHash: workerResult?.commissionTxHash || null,
    };

        if (
      workerResponse.ok &&
      workerResult?.ok === true &&
      workerResult?.status === "completed"
    ) {
      await adminDb.runTransaction(async (transaction) => {
        const [accountSnapshot, withdrawalSnapshot] =
          await Promise.all([
            transaction.get(accountRef),
            transaction.get(withdrawalRef),
          ]);

        if (!accountSnapshot.exists || !withdrawalSnapshot.exists) {
          throw new Error("WITHDRAWAL_ACCOUNT_NOT_FOUND");
        }

        const account = accountSnapshot.data();
        const currentWithdrawal = withdrawalSnapshot.data();

        if (
          account.accountType !== "live" ||
          currentWithdrawal.execution !== "submitting" ||
          currentWithdrawal.status !== "approved"
        ) {
          throw new Error("WITHDRAWAL_STATE_CHANGED");
        }

        const asset = withdrawal.asset;

        const balanceUnits =
          account.balanceUnits?.[asset] !== undefined
            ? BigInt(account.balanceUnits[asset])
            : parseUnits(
                String(account.balances?.[asset] || 0),
                18
              );

        const reservedUnits = BigInt(
          account.withdrawalReservedUnits?.[asset] || "0"
        );

        const amountUnits = BigInt(withdrawal.amountUnits);

        if (
          balanceUnits < amountUnits ||
          reservedUnits < amountUnits
        ) {
          throw new Error("WITHDRAWAL_BALANCE_INCONSISTENT");
        }

        const nextBalanceUnits = balanceUnits - amountUnits;
        const nextReservedUnits = reservedUnits - amountUnits;

        transaction.update(accountRef, {
          [`balanceUnits.${asset}`]: nextBalanceUnits.toString(),
          [`balances.${asset}`]: Number(
            formatUnits(nextBalanceUnits, 18)
          ),
          [`withdrawalReservedUnits.${asset}`]:
            nextReservedUnits.toString(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        transaction.update(withdrawalRef, {
          status: "completed",
          execution: "completed",
          ...transactionHashes,
          executionCompletedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      });

      return Response.json({
        success: true,
        requestId,
        status: "completed",
      });
        }

    await withdrawalRef.update({
      status: "reconciliation_required",
      execution: "reconciliation_required",
      ...transactionHashes,
      executionStage: workerResult?.stage || null,
      executionError: String(
        workerResult?.error || "WORKER_EXECUTION_UNCONFIRMED"
      ).slice(0, 180),
      updatedAt: FieldValue.serverTimestamp(),
    });

    return jsonError(
      "Le retrait nécessite une vérification administrative avant toute autre action.",
      502
    );
  } catch (error) {
    if (executionClaimed && withdrawalRef) {
      try {
        await withdrawalRef.update({
          status: "reconciliation_required",
          execution: "reconciliation_required",
          executionError: "EXECUTION_RESULT_UNCONFIRMED",
          updatedAt: FieldValue.serverTimestamp(),
        });
      } catch (updateError) {
        console.error(
          "Impossible d'enregistrer le statut de vérification :",
          updateError
        );
      }
    }

    if (error.message === "UNAUTHORIZED") {
      return jsonError("Connexion requise.", 401);
    }

    if (error.message === "ADMIN_REQUIRED") {
      return jsonError("Accès administrateur requis.", 403);
    }

    if (error.message === "WITHDRAWAL_NOT_FOUND") {
      return jsonError("Demande de retrait introuvable.", 404);
    }

    if (error.message === "WITHDRAWAL_OWNERSHIP_INVALID") {
      return jsonError("La demande ne correspond pas au compte Live.", 409);
    }

    if (error.message === "WITHDRAWAL_NOT_READY") {
      return jsonError(
        "Cette demande n'est pas approuvée ou a déjà été prise en charge.",
        409
      );
    }

    if (error.message === "WITHDRAWAL_DATA_INVALID") {
      return jsonError(
        "Les données du retrait sont incomplètes ou invalides.",
        409
      );
    }

    if (error.message === "WORKER_CONFIGURATION_MISSING") {
      return jsonError(
        "Configuration du moteur de retrait indisponible.",
        503
      );
    }

    console.error("Erreur exécution retrait :", error);

    return jsonError(
      "Impossible de traiter la demande de retrait.",
      500
    );
  }
}
