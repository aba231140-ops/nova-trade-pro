
import { adminAuth, adminDb } from "@/lib/firebase-admin";
import { getLiveAssetBalance } from "@/lib/live-ledger";
import { parseUnits, formatUnits } from "ethers";
import { POST as createQuote } from "../quote/route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FEE_BPS = 50n;

function jsonError(message, status = 400) {
  return Response.json(
    {
      success: false,
      message,
      readOnly: true,
      reserved: false,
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

function validAmountPrecision(value, decimals) {
  if (
    typeof value !== "string" ||
    !Number.isInteger(decimals) ||
    decimals < 0 ||
    decimals > 36
  ) {
    return false;
  }

  const fraction = value.split(".")[1] || "";

  return fraction.length <= decimals;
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

    
    // Vérification obligatoire du portefeuille LIVE dérivé.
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
        "Le portefeuille LIVE n'est pas encore vérifiable.",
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

    let walletResponse;

    try {
      walletResponse = await fetch(
        `${workerUrl.replace(/\/+$/, "")}/v1/spot/wallet/verify`,
        {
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
        }
      );
    } catch {
      return jsonError(
        "Vérification du portefeuille momentanément indisponible.",
        503
      );
    }

    const walletResult = await walletResponse.json().catch(() => null);

    if (
      !walletResponse.ok ||
      walletResult?.ok !== true ||
      walletResult?.verified !== true
    ) {
      return jsonError(
        "Le portefeuille LIVE n'a pas passé la vérification de sécurité.",
        409
      );
    }


    if (account.permissions?.trading !== true) {
      return jsonError(
        "Le trading LIVE n'est pas encore autorisé sur ce compte.",
        403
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
      market.verifiedExecutionRouter?.routerAddress?.toLowerCase() !==
        "0x10ed43c718714eb63d5aa57b78b54704e256024e" ||
      !Number.isInteger(market.baseDecimals) ||
      !Number.isInteger(market.quoteDecimals) ||
      market.baseDecimals < 0 ||
      market.baseDecimals > 36 ||
      market.quoteDecimals < 0 ||
      market.quoteDecimals > 36 ||
      typeof market.baseAsset !== "string" ||
      !/^[A-Z0-9]{2,20}$/.test(market.baseAsset) ||
      marketId !== `${market.baseAsset}_USDT` ||
      !Array.isArray(market.verifiedPools) ||
      market.verifiedPools.length === 0
    ) {
      return jsonError(
        "Ce marché n'est pas autorisé pour le trading LIVE.",
        409
      );
    }

    const decimalsIn =
      side === "buy"
        ? market.quoteDecimals
        : market.baseDecimals;

    const inputAsset =
      side === "buy"
        ? "USDT"
        : market.baseAsset;

    if (!validAmountPrecision(amountText, decimalsIn)) {
      return jsonError(
        "Le montant comporte trop de décimales pour cet actif.",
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
        quote.message || "La cotation n'est pas disponible.",
        quoteResponse.status || 503
      );
    }

    if (
      !quote.expiresAt ||
      Date.parse(quote.expiresAt) <= Date.now()
    ) {
      return jsonError(
        "La cotation a expiré. Demandez une nouvelle cotation.",
        409
      );
    }

    const outputUnits = parseUnits(
      String(quote.amountOut),
      side === "buy"
        ? market.baseDecimals
        : market.quoteDecimals
    );

    const feeNotional =
      side === "buy" ? amountUnits : outputUnits;

    const feeUnits =
      (feeNotional * FEE_BPS + 5000n) / 10000n;

    const requiredUnits =
      side === "buy"
        ? amountUnits + feeUnits
        : amountUnits;

    const balance = await getLiveAssetBalance(
      decoded.uid,
      inputAsset
    );

    const availableUnits = BigInt(balance.availableUnits);

    if (availableUnits < requiredUnits) {
      return jsonError(
        `Solde disponible insuffisant en ${inputAsset}.`,
        409
      );
    }

    return Response.json({
      success: true,
      status: "prepared_read_only",
      accountType: "live",
      network: "BNB Smart Chain",
      chainId: 56,
      marketId,
      side,
      inputAsset,
      amountIn: quote.amountIn,
      amountOut: quote.amountOut,
      fee: {
        asset: "USDT",
        totalUnits: feeUnits.toString(),
        total: formatUnits(
          feeUnits,
          market.quoteDecimals
        ),
        totalBps: 50,
        gasContributionBps: 20,
        commercialCommissionBps: 30,
      },
      balance: {
        asset: inputAsset,
        availableUnits: balance.availableUnits,
        requiredUnits: requiredUnits.toString(),
      },
      quote: {
        bestPool: quote.bestPool,
        priceImpactPercent: quote.priceImpactPercent,
        quotedAt: quote.quotedAt,
        expiresAt: quote.expiresAt,
      },
      readOnly: true,
      reserved: false,
      debited: false,
      transactionsBroadcast: false,
    });
  } catch (error) {
    if (error.message === "UNAUTHORIZED") {
      return jsonError("Connexion requise.", 401);
    }

    console.error("Préparation Spot LIVE :", error);

    return jsonError(
      "Impossible de préparer cet ordre LIVE.",
      500
    );
  }
}
