
import { adminAuth, adminDb } from "@/lib/firebase-admin";
import { callSpotWalletQueue } from "@/lib/spot-worker";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

export async function GET(request) {
  try {
    const decoded = await authenticate(request);

    const accountRef = adminDb
      .collection("liveAccounts")
      .doc(decoded.uid);

    const accountSnapshot = await accountRef.get();

    if (!accountSnapshot.exists) {
      return jsonError("Compte LIVE introuvable.", 404);
    }

    const account = accountSnapshot.data();

    if (
      account.accountType !== "live" ||
      account.ownerUid !== decoded.uid
    ) {
      return jsonError("Correspondance du compte LIVE invalide.", 403);
    }

    const walletAddress = account.depositAddress;

    if (
      typeof walletAddress !== "string" ||
      !/^0x[a-fA-F0-9]{40}$/.test(walletAddress)
    ) {
      return jsonError(
        "Adresse du portefeuille LIVE non configurée.",
        409
      );
    }

    const queue = await callSpotWalletQueue({
      action: "inspect",
      walletAddress,
    });

    return Response.json({
      success: true,
      wallet: walletAddress,
      locked: queue.found === true,
      active: queue.active || null,
      readOnly: true,
      transactionsBroadcast: false,
    });
  } catch (error) {
    if (error.message === "UNAUTHORIZED") {
      return jsonError("Connexion requise.", 401);
    }

    console.error("Inspection file Spot LIVE :", error);

    return jsonError(
      "Impossible de vérifier la disponibilité du portefeuille LIVE.",
      503
    );
  }
}
