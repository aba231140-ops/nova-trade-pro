
import { adminAuth, adminDb } from "@/lib/firebase-admin";
import { FieldValue } from "firebase-admin/firestore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DEFAULT_MARKETS = [
  { id: "BTCB_USDT", baseAsset: "BTCB", quoteAsset: "USDT", displayName: "Bitcoin BEP-20" },
  { id: "ETH_USDT", baseAsset: "ETH", quoteAsset: "USDT", displayName: "Ethereum BEP-20" },
  { id: "BNB_USDT", baseAsset: "BNB", quoteAsset: "USDT", displayName: "BNB" },
  { id: "LINK_USDT", baseAsset: "LINK", quoteAsset: "USDT", displayName: "Chainlink BEP-20" },
  { id: "CAKE_USDT", baseAsset: "CAKE", quoteAsset: "USDT", displayName: "PancakeSwap" },
  { id: "USDC_USDT", baseAsset: "USDC", quoteAsset: "USDT", displayName: "USD Coin" },
];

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

async function ensureDefaultMarkets() {
  const collection = adminDb.collection("liveSpotMarkets");

  await adminDb.runTransaction(async (transaction) => {
    const references = DEFAULT_MARKETS.map((market) =>
      collection.doc(market.id)
    );

    const snapshots = await Promise.all(
      references.map((reference) => transaction.get(reference))
    );

    snapshots.forEach((snapshot, index) => {
      if (snapshot.exists) return;

      const market = DEFAULT_MARKETS[index];

      transaction.create(references[index], {
        ...market,
        chainId: 56,
        network: "BNB Smart Chain",
        quoteDecimals: 18,
        baseTokenAddress: null,
        quoteTokenAddress: null,
        baseDecimals: null,
        contractVerified: false,
        liquidityVerified: false,
        enabled: false,
        status: "pending_verification",
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
    });
  });
}

export async function GET(request) {
  try {
    await authenticateAdmin(request);
    await ensureDefaultMarkets();

    const snapshot = await adminDb
      .collection("liveSpotMarkets")
      .orderBy("baseAsset", "asc")
      .get();

    const markets = snapshot.docs.map((document) => {
      const data = document.data();

      return {
        id: document.id,
        ...data,
        createdAt: data.createdAt?.toDate?.()?.toISOString() ?? null,
        updatedAt: data.updatedAt?.toDate?.()?.toISOString() ?? null,
      };
    });

    return Response.json({
      success: true,
      chainId: 56,
      network: "BNB Smart Chain",
      markets,
      count: markets.length,
    });
  } catch (error) {
    if (error.message === "UNAUTHORIZED") {
      return jsonError("Connexion requise.", 401);
    }

    if (error.message === "ADMIN_REQUIRED") {
      return jsonError("Accès administrateur requis.", 403);
    }

    console.error("Erreur chargement marchés Spot LIVE :", error);
    return jsonError("Impossible de charger les marchés Spot LIVE.", 500);
  }
}

export async function PATCH(request) {
  try {
    await authenticateAdmin(request);

    const body = await request.json();
    const marketId = String(body?.marketId || "");
    const enabled = body?.enabled;

    if (
      !/^[A-Z0-9]+_USDT$/.test(marketId) ||
      typeof enabled !== "boolean"
    ) {
      return jsonError("Modification du marché invalide.", 400);
    }

    await ensureDefaultMarkets();

    const marketRef = adminDb
      .collection("liveSpotMarkets")
      .doc(marketId);

    const result = await adminDb.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(marketRef);

      if (!snapshot.exists) {
        throw new Error("MARKET_NOT_FOUND");
      }

      const market = snapshot.data();

      if (enabled) {
        const validAddress = (value) =>
          typeof value === "string" &&
          /^0x[a-fA-F0-9]{40}$/.test(value);

        if (
          market.chainId !== 56 ||
          market.contractVerified !== true ||
          market.liquidityVerified !== true ||
          !validAddress(market.baseTokenAddress) ||
          !validAddress(market.quoteTokenAddress) ||
          !Number.isInteger(market.baseDecimals) ||
          market.baseDecimals < 0 ||
          market.baseDecimals > 36
        ) {
          throw new Error("MARKET_NOT_VERIFIED");
        }
      }

      transaction.update(marketRef, {
        enabled,
        status: enabled ? "active" : "disabled",
        updatedAt: FieldValue.serverTimestamp(),
      });

      return {
        id: marketId,
        enabled,
        status: enabled ? "active" : "disabled",
      };
    });

    return Response.json({
      success: true,
      market: result,
    });
  } catch (error) {
    if (error.message === "UNAUTHORIZED") {
      return jsonError("Connexion requise.", 401);
    }

    if (error.message === "ADMIN_REQUIRED") {
      return jsonError("Accès administrateur requis.", 403);
    }

    if (error.message === "MARKET_NOT_FOUND") {
      return jsonError("Marché introuvable.", 404);
    }

    if (error.message === "MARKET_NOT_VERIFIED") {
      return jsonError(
        "Activation refusée : le contrat BEP-20 et la liquidité doivent être vérifiés avant l'ouverture du marché.",
        409
      );
    }

    console.error("Erreur modification marché Spot LIVE :", error);
    return jsonError("Impossible de modifier ce marché.", 500);
  }
}
