
import { adminAuth, adminDb } from "@/lib/firebase-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function jsonError(message, status = 400) {
  return Response.json(
    {
      success: false,
      message,
      verified: false,
      readOnly: true,
      transactionsBroadcast: false,
    },
    { status }
  );
}

export async function POST(request) {
  try {
    const authorization = request.headers.get("authorization");

    if (!authorization?.startsWith("Bearer ")) {
      return jsonError("Connexion requise.", 401);
    }

    const decoded = await adminAuth.verifyIdToken(
      authorization.slice(7)
    );

    // L'adresse et l'index viennent exclusivement de Firestore.
    const accountSnapshot = await adminDb
      .collection("liveAccounts")
      .doc(decoded.uid)
      .get();

    if (!accountSnapshot.exists) {
      return jsonError("Compte LIVE introuvable.", 404);
    }

    const account = accountSnapshot.data();

    if (
      account.accountType !== "live" ||
      account.ownerUid !== decoded.uid
    ) {
      return jsonError(
        "Correspondance du compte LIVE invalide.",
        403
      );
    }

    const addressIndex = account.depositAddressIndex;
    const expectedAddress = account.depositAddress;

    if (
      !Number.isSafeInteger(addressIndex) ||
      addressIndex < 0 ||
      addressIndex >= 0x80000000 ||
      typeof expectedAddress !== "string" ||
      !/^0x[a-fA-F0-9]{40}$/.test(expectedAddress)
    ) {
      return jsonError(
        "Informations du portefeuille LIVE invalides.",
        409
      );
    }

    const workerUrl = process.env.WITHDRAWAL_WORKER_URL;
    const workerSecret = process.env.WITHDRAWAL_WORKER_SECRET;

    if (!workerUrl || !workerSecret) {
      return jsonError(
        "Service de vérification indisponible.",
        503
      );
    }

    const endpoint =
      `${workerUrl.replace(/\/+$/, "")}/v1/spot/wallet/verify`;

    let workerResponse;

    try {
      workerResponse = await fetch(endpoint, {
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
      });
    } catch {
      return jsonError(
        "Le service de vérification n'a pas répondu.",
        503
      );
    }

    const result = await workerResponse.json().catch(() => null);

    if (
      !workerResponse.ok ||
      result?.ok !== true ||
      result?.verified !== true
    ) {
      return jsonError(
        result?.error === "WALLET_ADDRESS_MISMATCH"
          ? "L'adresse dérivée ne correspond pas au portefeuille LIVE."
          : "La vérification du portefeuille a échoué.",
        workerResponse.status >= 400 &&
        workerResponse.status < 500
          ? workerResponse.status
          : 502
      );
    }

    return Response.json({
      success: true,
      verified: true,
      accountType: "live",
      chainId: 56,
      walletAddress: result.walletAddress,
      readOnly: true,
      reserved: false,
      debited: false,
      transactionsBroadcast: false,
    });
  } catch (error) {
    if (
      error.code === "auth/id-token-expired" ||
      error.code === "auth/argument-error" ||
      error.code === "auth/invalid-id-token"
    ) {
      return jsonError("Session invalide. Reconnectez-vous.", 401);
    }

    console.error("LIVE Spot wallet verification:", error);

    return jsonError(
      "Impossible de vérifier le portefeuille LIVE.",
      500
    );
  }
}
