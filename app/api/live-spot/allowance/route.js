
import { adminAuth, adminDb } from "@/lib/firebase-admin";
import { parseUnits } from "ethers";
import { callSpotAllowanceInspection } from "@/lib/spot-worker";
import { POST as createQuote } from "../quote/route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROUTER_ADDRESS =
  "0x10ED43C718714eb63d5aA57B78B54704E256024E";

function jsonError(message, status = 400) {
  return Response.json(
    {
      success: false,
      message,
      readOnly: true,
      approvalCreated: false,
      transactionsBroadcast: false,
    },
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

function validMarketId(value) {
  return (
    typeof value === "string" &&
    /^[A-Z0-9]+_USDT$/.test(value)
  );
}

function sameAddress(a, b) {
  return (
    typeof a === "string" &&
    typeof b === "string" &&
    a.toLowerCase() === b.toLowerCase()
  );
}

export async function POST(request) {
  try {
    const decoded = await authenticate(request);
    const body = await request.json();

    const marketId = String(body?.marketId || "");
    const side = body?.side;
    const amountText = String(body?.amountIn || "");

    if (!validMarketId(marketId)) {
      return jsonError("Marché invalide.", 400);
    }

    if (!["buy", "sell"].includes(side)) {
      return jsonError("Sens de l'ordre invalide.", 400);
    }

    if (
      amountText.length > 50 ||
      !/^\d+(\.\d+)?$/.test(amountText)
    ) {
      return jsonError("Montant invalide.", 400);
    }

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
      return jsonError(
        "Accès au compte LIVE refusé.",
        403
      );
    }

    if (account.permissions?.trading !== true) {
      return jsonError(
        "Le trading LIVE n'est pas autorisé sur ce compte.",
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
        "Portefeuille LIVE non vérifiable.",
        409
      );
    }

    const marketRef = adminDb
      .collection("liveSpotMarkets")
      .doc(marketId);

    const marketSnapshot = await marketRef.get();

    if (!marketSnapshot.exists) {
      return jsonError("Marché introuvable.", 404);
    }

    const market = marketSnapshot.data();

    if (
      market.enabled !== true ||
      market.chainId !== 56 ||
      market.contractVerified !== true ||
      market.liquidityVerified !== true ||
      market.executionReady !== true ||
      market.verifiedExecutionRouter?.verified !== true ||
      market.verifiedExecutionRouter?.chainId !== 56 ||
      market.verifiedExecutionRouter?.protocol !== "PancakeSwap V2" ||
      !sameAddress(
        market.verifiedExecutionRouter?.routerAddress,
        ROUTER_ADDRESS
      ) ||
      !Number.isInteger(market.baseDecimals) ||
      !Number.isInteger(market.quoteDecimals) ||
      !Array.isArray(market.verifiedPools)
    ) {
      return jsonError(
        "Marché non autorisé pour le contrôle Spot LIVE.",
        409
      );
    }

    const decimalsIn =
      side === "buy"
        ? market.quoteDecimals
        : market.baseDecimals;

    const inputTokenAddress =
      side === "buy"
        ? market.quoteTokenAddress
        : market.baseTokenAddress;

    if (
      !Number.isInteger(decimalsIn) ||
      decimalsIn < 0 ||
      decimalsIn > 36 ||
      typeof inputTokenAddress !== "string" ||
      !/^0x[a-fA-F0-9]{40}$/.test(inputTokenAddress)
    ) {
      return jsonError(
        "Configuration du token invalide.",
        409
      );
    }

    if (
      side === "buy" &&
      !sameAddress(
        inputTokenAddress,
        "0x55d398326f99059fF775485246999027B3197955"
      )
    ) {
      return jsonError(
        "Le token de paiement USDT n'est pas vérifié.",
        409
      );
    }

    const fraction = amountText.split(".")[1] || "";

    if (fraction.length > decimalsIn) {
      return jsonError(
        "Le montant comporte trop de décimales.",
        400
      );
    }

    const amountUnits = parseUnits(
      amountText,
      decimalsIn
    );

    if (amountUnits <= 0n) {
      return jsonError("Montant invalide.", 400);
    }

    const authorization = request.headers.get("authorization");

    const quoteRequest = new Request(
      "http://localhost/api/live-spot/quote",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization,
        },
        body: JSON.stringify({
          marketId,
          side,
          amountIn: amountText,
        }),
      }
    );

    const quoteResponse = await createQuote(quoteRequest);
    const quote = await quoteResponse.json();

    if (!quoteResponse.ok || quote.success !== true) {
      return jsonError(
        quote.message || "Cotation indisponible.",
        quoteResponse.status || 503
      );
    }

    if (
      !quote.expiresAt ||
      Date.parse(quote.expiresAt) <= Date.now()
    ) {
      return jsonError(
        "La cotation a expiré.",
        409
      );
    }

    const bestPool = quote.bestPool;

    const verifiedV2Pool = market.verifiedPools.some(
      (pool) =>
        pool.protocol === "PancakeSwap V2" &&
        sameAddress(pool.poolAddress, bestPool?.address)
    );

    if (
      bestPool?.protocol !== "PancakeSwap V2" ||
      !verifiedV2Pool
    ) {
      return jsonError(
        "La meilleure cotation ne correspond pas à un pool V2 vérifié. Aucune autorisation ne sera contrôlée pour cette exécution.",
        409
      );
    }

    const inspection = await callSpotAllowanceInspection({
      addressIndex,
      expectedAddress,
      tokenAddress: inputTokenAddress,
      amountUnits: amountUnits.toString(),
    });

    
if (
  inspection.chainId !== 56 ||
  inspection.readOnly !== true ||
  inspection.transactionsBroadcast !== false ||
  !sameAddress(
    inspection.walletAddress,
    expectedAddress
  ) ||
  !sameAddress(
    inspection.routerAddress,
    ROUTER_ADDRESS
  ) ||
  !sameAddress(
    inspection.tokenAddress,
    inputTokenAddress
  ) ||
  inspection.requiredUnits !== amountUnits.toString() ||
  typeof inspection.tokenBalanceUnits !== "string" ||
  !/^\d+$/.test(inspection.tokenBalanceUnits) ||
  typeof inspection.allowanceUnits !== "string" ||
  !/^\d+$/.test(inspection.allowanceUnits) ||
  typeof inspection.nativeBalanceWei !== "string" ||
  !/^\d+$/.test(inspection.nativeBalanceWei) ||
  typeof inspection.sufficientBalance !== "boolean" ||
  typeof inspection.sufficientAllowance !== "boolean" ||
  typeof inspection.approvalRequired !== "boolean" ||
  inspection.sufficientBalance !==
    (BigInt(inspection.tokenBalanceUnits) >= amountUnits) ||
  inspection.sufficientAllowance !==
    (BigInt(inspection.allowanceUnits) >= amountUnits) ||
  inspection.approvalRequired !==
    (BigInt(inspection.allowanceUnits) < amountUnits)
) {
  return jsonError(
    "Les données de solde ou d'autorisation retournées par le Worker sont incohérentes.",
    409
  );
}


    return Response.json({
      success: true,
      status: "allowance_inspected_read_only",
      accountType: "live",
      network: "BNB Smart Chain",
      chainId: 56,
      marketId,
      side,
      walletAddress: inspection.walletAddress,
      tokenAddress: inspection.tokenAddress,
      routerAddress: inspection.routerAddress,
      tokenBalanceUnits: inspection.tokenBalanceUnits,
      allowanceUnits: inspection.allowanceUnits,
      requiredUnits: inspection.requiredUnits,
      sufficientBalance: inspection.sufficientBalance,
      sufficientAllowance: inspection.sufficientAllowance,
      approvalRequired: inspection.approvalRequired,
      nativeBalanceWei: inspection.nativeBalanceWei,
      nativeBalance: inspection.nativeBalance,
      quote: {
        protocol: bestPool.protocol,
        poolAddress: bestPool.address,
        expiresAt: quote.expiresAt,
      },
      readOnly: true,
      approvalCreated: false,
      transactionsBroadcast: false,
    });
  } catch (error) {
    if (error.message === "UNAUTHORIZED") {
      return jsonError("Connexion requise.", 401);
    }

    console.error(
      "Inspection allowance Spot LIVE :",
      error
    );

    return jsonError(
      "Impossible de vérifier les autorisations du portefeuille LIVE.",
      500
    );
  }
}
