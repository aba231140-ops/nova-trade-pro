
import { adminAuth, adminDb } from "@/lib/firebase-admin";
import { FieldValue } from "firebase-admin/firestore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const USDT_ADDRESS =
  "0x55d398326f99059fF775485246999027B3197955";

const DEFAULT_MARKETS = [
  {
    id: "BTCB_USDT",
    baseAsset: "BTCB",
    quoteAsset: "USDT",
    displayName: "Bitcoin BEP-20",
    baseTokenAddress:
      "0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c",
  },
  {
    id: "ETH_USDT",
    baseAsset: "ETH",
    quoteAsset: "USDT",
    displayName: "Ethereum BEP-20",
    baseTokenAddress:
      "0x2170Ed0880ac9A755fd29B2688956BD959F933F8",
  },
  {
    id: "BNB_USDT",
    baseAsset: "BNB",
    quoteAsset: "USDT",
    displayName: "BNB",
    baseTokenAddress:
      "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c",
  },
  {
    id: "LINK_USDT",
    baseAsset: "LINK",
    quoteAsset: "USDT",
    displayName: "Chainlink BEP-20",
    baseTokenAddress:
      "0xF8A0BF9cF54Bb92F17374d9e9A321E6a111a51bD",
  },
  {
    id: "CAKE_USDT",
    baseAsset: "CAKE",
    quoteAsset: "USDT",
    displayName: "PancakeSwap",
    baseTokenAddress:
      "0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82",
  },
  {
    id: "USDC_USDT",
    baseAsset: "USDC",
    quoteAsset: "USDT",
    displayName: "USD Coin",
    baseTokenAddress:
      "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d",
  },
];

function jsonError(message, status = 400) {
  return Response.json({ success: false, message }, { status });
}

function validAddress(value) {
  return (
    typeof value === "string" &&
    /^0x[a-fA-F0-9]{40}$/.test(value)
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
      const market = DEFAULT_MARKETS[index];
      const reference = references[index];

      if (!snapshot.exists) {
        transaction.create(reference, {
          ...market,
          chainId: 56,
          network: "BNB Smart Chain",
          quoteTokenAddress: USDT_ADDRESS,
          baseDecimals: 18,
          quoteDecimals: 18,
          contractVerified: false,
          liquidityVerified: false,
          enabled: false,
          status: "pending_verification",
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        return;
      }

      const current = snapshot.data();
      const updates = {};

      if (!current.baseTokenAddress && validAddress(market.baseTokenAddress)) {
        updates.baseTokenAddress = market.baseTokenAddress;
      }

      if (!current.quoteTokenAddress) {
        updates.quoteTokenAddress = USDT_ADDRESS;
      }

      if (!Number.isInteger(current.baseDecimals)) {
        updates.baseDecimals = 18;
      }

      if (!Number.isInteger(current.quoteDecimals)) {
        updates.quoteDecimals = 18;
      }

      if (current.chainId !== 56) {
        updates.chainId = 56;
      }

      if (current.network !== "BNB Smart Chain") {
        updates.network = "BNB Smart Chain";
      }

      // Ces adresses sont préconfigurées, pas encore vérifiées
      // sur la blockchain. Ne jamais activer automatiquement.
      if (Object.keys(updates).length > 0) {
        updates.updatedAt = FieldValue.serverTimestamp();
        transaction.update(reference, updates);
      }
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
        createdAt:
          data.createdAt?.toDate?.()?.toISOString() ?? null,
        updatedAt:
          data.updatedAt?.toDate?.()?.toISOString() ?? null,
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

    return jsonError(
      "Impossible de charger les marchés Spot LIVE.",
      500
    );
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

    return jsonError(
      "Impossible de modifier ce marché.",
      500
    );
  }
}
