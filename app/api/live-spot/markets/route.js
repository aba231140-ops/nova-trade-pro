
import { adminAuth, adminDb } from "@/lib/firebase-admin";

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
    await authenticate(request);

    const snapshot = await adminDb
      .collection("liveSpotMarkets")
      .get();

    const markets = snapshot.docs
      .map((document) => {
        const data = document.data();

        const validAddress = (value) =>
          typeof value === "string" &&
          /^0x[a-fA-F0-9]{40}$/.test(value);

        const availableForTrading =
          data.enabled === true &&
          data.chainId === 56 &&
          data.contractVerified === true &&
          data.liquidityVerified === true &&
          validAddress(data.baseTokenAddress) &&
          validAddress(data.quoteTokenAddress) &&
          Number.isInteger(data.baseDecimals) &&
          data.baseDecimals >= 0 &&
          data.baseDecimals <= 36;

        return {
          id: document.id,
          baseAsset: data.baseAsset ?? "",
          quoteAsset: data.quoteAsset ?? "USDT",
          displayName: data.displayName ?? document.id,
          network: data.network ?? "BNB Smart Chain",
          chainId: data.chainId ?? 56,
          enabled: data.enabled === true,
          status: data.status ?? "pending_verification",
          contractVerified: data.contractVerified === true,
          liquidityVerified: data.liquidityVerified === true,
          baseDecimals: Number.isInteger(data.baseDecimals)
            ? data.baseDecimals
            : null,
          quoteDecimals: Number.isInteger(data.quoteDecimals)
            ? data.quoteDecimals
            : null,
          availableForTrading,
        };
      })
      .sort((a, b) => a.baseAsset.localeCompare(b.baseAsset));

    return Response.json({
      success: true,
      network: "BNB Smart Chain",
      chainId: 56,
      markets,
      count: markets.length,
    });
  } catch (error) {
    if (error.message === "UNAUTHORIZED") {
      return jsonError("Connexion requise.", 401);
    }

    console.error("Erreur chargement marchés LIVE :", error);

    return jsonError(
      "Impossible de charger les marchés LIVE.",
      500
    );
  }
}
