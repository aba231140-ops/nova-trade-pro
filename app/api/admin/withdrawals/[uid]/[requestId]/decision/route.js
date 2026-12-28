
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

  const decoded = await adminAuth.verifyIdToken(authorization.slice(7));

  if (decoded.admin !== true) {
    throw new Error("ADMIN_REQUIRED");
  }

  return decoded;
}

export async function POST(request, context) {
  try {
    const admin = await authenticateAdmin(request);
    const params = await context.params;
    const ownerUid = String(params?.uid || "");
    const requestId = String(params?.requestId || "");

    if (!ownerUid || !/^[a-zA-Z0-9_-]{16,80}$/.test(requestId)) {
      return jsonError("Demande de retrait invalide.", 400);
    }

    const body = await request.json().catch(() => null);
    const decision = String(body?.decision || "").toLowerCase();

    if (!["approve", "reject"].includes(decision)) {
      return jsonError("Décision invalide.", 400);
    }

    const accountRef = adminDb.collection("liveAccounts").doc(ownerUid);
    const withdrawalRef = accountRef.collection("withdrawals").doc(requestId);

    const result = await adminDb.runTransaction(async (transaction) => {
      const [accountSnapshot, withdrawalSnapshot] = await Promise.all([
        transaction.get(accountRef),
        transaction.get(withdrawalRef),
      ]);

      if (!accountSnapshot.exists || !withdrawalSnapshot.exists) {
        throw new Error("WITHDRAWAL_NOT_FOUND");
      }

      const account = accountSnapshot.data();
      const withdrawal = withdrawalSnapshot.data();

      if (
        withdrawal.ownerUid !== ownerUid ||
        withdrawal.accountType !== "live"
      ) {
        throw new Error("WITHDRAWAL_OWNERSHIP_INVALID");
      }
            if (decision === "approve") {
        const preflightAt =
          withdrawal.preflightValidatedAt?.toMillis?.() ?? 0;

        const preflightIsFresh =
          preflightAt > 0 &&
          Date.now() - preflightAt <= 5 * 60 * 1000;

        const preflightMatches =
          withdrawal.preflightStatus === "validated" &&
          withdrawal.preflightAsset === withdrawal.asset &&
          withdrawal.preflightAmountUnits === withdrawal.amountUnits &&
          withdrawal.preflightFeeUnits === withdrawal.feeUnits &&
          withdrawal.preflightSourceAddress === withdrawal.sourceAddress &&
          withdrawal.preflightDestinationAddress === withdrawal.destinationAddress &&
          withdrawal.preflightSourceAddressIndex === withdrawal.sourceAddressIndex;

        if (!preflightIsFresh || !preflightMatches) {
          throw new Error("WITHDRAWAL_PREFLIGHT_REQUIRED");
        }
            }

      if (withdrawal.status !== "pending_review") {
        if (
          (decision === "approve" && withdrawal.status === "approved") ||
          (decision === "reject" && withdrawal.status === "rejected")
        ) {
          return { existing: true, status: withdrawal.status };
        }

        throw new Error("WITHDRAWAL_ALREADY_DECIDED");
      }

      const now = FieldValue.serverTimestamp();

      if (decision === "approve") {
        transaction.update(withdrawalRef, {
          status: "approved",
          execution: "awaiting_engine",
          approvedBy: admin.uid,
          approvedAt: now,
          updatedAt: now,
        });

        return { existing: false, status: "approved" };
      }

      const asset = withdrawal.asset;
      const reserved = BigInt(
        account.withdrawalReservedUnits?.[asset] || "0"
      );
      const amount = BigInt(withdrawal.amountUnits || "0");

      if (
        !["USDT", "USDC"].includes(asset) ||
        amount <= 0n ||
        reserved < amount
      ) {
        throw new Error("WITHDRAWAL_RESERVATION_INCONSISTENT");
      }

      transaction.update(accountRef, {
        [`withdrawalReservedUnits.${asset}`]: (
          reserved - amount
        ).toString(),
        updatedAt: now,
      });

      transaction.update(withdrawalRef, {
        status: "rejected",
        execution: "not_submitted",
        rejectedBy: admin.uid,
        rejectedAt: now,
        updatedAt: now,
      });

      return { existing: false, status: "rejected" };
    });

    return Response.json({
      success: true,
      existing: result.existing,
      requestId,
      status: result.status,
    });
  } catch (error) {
    if (error.message === "UNAUTHORIZED") {
      return jsonError("Connexion requise.", 401);
    }

    if (error.message === "ADMIN_REQUIRED") {
      return jsonError("Accès administrateur requis.", 403);
    }

    if (error.message === "WITHDRAWAL_NOT_FOUND") {
      return jsonError("Demande de retrait introuvable.", 404);
    }

    if (error.message === "WITHDRAWAL_ALREADY_DECIDED") {
      return jsonError("Cette demande a déjà fait l'objet d'une décision.", 409);
    }
        if (error.message === "WITHDRAWAL_PREFLIGHT_REQUIRED") {
      return jsonError(
        "Veuillez préparer à nouveau ce retrait avant de l'approuver.",
        409
      );
        }

    if (error.message === "WITHDRAWAL_OWNERSHIP_INVALID") {
      return jsonError("La demande ne correspond pas au compte indiqué.", 409);
    }

    if (error.message === "WITHDRAWAL_RESERVATION_INCONSISTENT") {
      return jsonError("La réservation du solde est incohérente.", 409);
    }

    console.error("Erreur décision retrait :", error);
    return jsonError("Impossible d'enregistrer la décision.", 500);
  }
}
