
import { adminAuth, adminDb } from "@/lib/firebase-admin";
import { getAddress } from "ethers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function jsonError(message, status = 400) {
  return Response.json(
    { success: false, message },
    { status }
  );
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

export async function POST(request) {
  try {
    await authenticateAdmin(request);

    const body = await request.json().catch(() => null);

    if (!body || typeof body !== "object") {
      return jsonError("Requête invalide.", 400);
    }

    let walletAddress;

    try {
      walletAddress = getAddress(
        String(body.walletAddress || "").trim()
      );
    } catch {
      return jsonError("Adresse du portefeuille invalide.", 400);
    }

    const accountsSnapshot = await adminDb
      .collection("liveAccounts")
      .where("depositAddress", "==", walletAddress)
      .limit(2)
      .get();

    if (accountsSnapshot.empty) {
      return jsonError("Compte Live introuvable.", 404);
    }

    if (accountsSnapshot.size !== 1) {
      return jsonError(
        "Plusieurs comptes correspondent à cette adresse.",
        409
      );
    }

    const accountDoc = accountsSnapshot.docs[0];
    const account = accountDoc.data();

    if (
      account.accountType !== "live" ||
      account.ownerUid !== accountDoc.id
    ) {
      return jsonError(
        "Correspondance du compte Live invalide.",
        409
      );
    }

    const workerUrl = process.env.WITHDRAWAL_WORKER_URL;
    const workerSecret = process.env.WITHDRAWAL_WORKER_SECRET;

    if (!workerUrl || !workerSecret) {
      return jsonError(
        "Configuration du moteur indisponible.",
        503
      );
    }

    const endpoint =
      `${workerUrl.replace(/\/+$/, "")}/v1/admin/wallet-queue/inspect`;

    const workerResponse = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${workerSecret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ walletAddress }),
      cache: "no-store",
      signal: AbortSignal.timeout(30000),
    });

    const result = await workerResponse.json().catch(() => null);

    if (!workerResponse.ok || result?.ok !== true) {
      return jsonError(
        "Impossible de consulter l'état du portefeuille.",
        workerResponse.status || 502
      );
    }

    return Response.json({
      success: true,
      walletAddress,
      locked: result.locked === true,
      queue: result.queue || null,
      execution: result.execution || null,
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

    console.error("Erreur inspection portefeuille LIVE :", error);

    return jsonError(
      "Impossible d'inspecter le portefeuille LIVE.",
      500
    );
  }
}
