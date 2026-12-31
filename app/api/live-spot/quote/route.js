
import { adminAuth, adminDb } from "@/lib/firebase-admin";
import {
  Contract,
  JsonRpcProvider,
  formatUnits,
  parseUnits,
  ZeroAddress,
} from "ethers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RPC_URL =
  process.env.BNB_RPC_URL ||
  "https://bsc-dataseed.bnbchain.org";

const QUOTER_V2 =
  "0xB048Bbc1Ee6b733FFfCFb9e9CeF7375518e25997";

const V2_FEE_NUMERATOR = 9975n;
const V2_FEE_DENOMINATOR = 10000n;
const MAX_AMOUNT = "1000000000";

const V2_PAIR_ABI = [
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function getReserves() view returns (uint112,uint112,uint32)",
];

const V3_POOL_ABI = [
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)",
];

const QUOTER_ABI = [
  "function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96)) returns (uint256 amountOut,uint160 sqrtPriceX96After,uint32 initializedTicksCrossed,uint256 gasEstimate)",
];

function jsonError(message, status = 400) {
  return Response.json(
    {
      success: false,
      message,
      readOnly: true,
      transactionsBroadcast: false,
    },
    { status }
  );
}

async function authenticate(request) {
  const authorization =
    request.headers.get("authorization");

  if (!authorization?.startsWith("Bearer ")) {
    throw new Error("UNAUTHORIZED");
  }

  return adminAuth.verifyIdToken(
    authorization.slice(7)
  );
}

function validAddress(value) {
  return (
    typeof value === "string" &&
    /^0x[a-fA-F0-9]{40}$/.test(value)
  );
}

function sameAddress(a, b) {
  return (
    typeof a === "string" &&
    typeof b === "string" &&
    a.toLowerCase() === b.toLowerCase()
  );
}

function calculateV2Output(
  amountIn,
  reserveIn,
  reserveOut
) {
  if (
    amountIn <= 0n ||
    reserveIn <= 0n ||
    reserveOut <= 0n
  ) {
    throw new Error("LIQUIDITE_INSUFFISANTE");
  }

  const amountInWithFee =
    amountIn * V2_FEE_NUMERATOR;

  return (
    amountInWithFee * reserveOut
  ) / (
    reserveIn * V2_FEE_DENOMINATOR +
    amountInWithFee
  );
}

function calculateImpactBps(spotOutput, quotedOutput) {
  if (spotOutput <= 0n) {
    return null;
  }

  return Number(
    ((spotOutput - quotedOutput) * 10000n) /
      spotOutput
  );
}

async function quoteV2(
  provider,
  poolAddress,
  tokenIn,
  tokenOut,
  amountIn
) {
  if (!validAddress(poolAddress)) {
    throw new Error("ADRESSE_POOL_INVALIDE");
  }

  const code = await provider.getCode(poolAddress);

  if (!code || code === "0x") {
    throw new Error("POOL_V2_ABSENT");
  }

  const pool = new Contract(
    poolAddress,
    V2_PAIR_ABI,
    provider
  );

  const [token0, token1, reserves] =
    await Promise.all([
      pool.token0(),
      pool.token1(),
      pool.getReserves(),
    ]);

  const correctPair =
    (sameAddress(token0, tokenIn) &&
      sameAddress(token1, tokenOut)) ||
    (sameAddress(token1, tokenIn) &&
      sameAddress(token0, tokenOut));

  if (!correctPair) {
    throw new Error("PAIRE_V2_INCORRECTE");
  }

  const reserveIn = sameAddress(tokenIn, token0)
    ? reserves[0]
    : reserves[1];

  const reserveOut = sameAddress(tokenIn, token0)
    ? reserves[1]
    : reserves[0];

  const amountOut = calculateV2Output(
    amountIn,
    reserveIn,
    reserveOut
  );

  const spotOutput =
    (amountIn * reserveOut) / reserveIn;

  if (amountOut <= 0n) {
    throw new Error("COTATION_V2_NULLE");
  }

  return {
    protocol: "PancakeSwap V2",
    poolAddress,
    amountOut,
    spotOutput,
    priceImpactBps: calculateImpactBps(
      spotOutput,
      amountOut
    ),
    poolFeeBps: 25,
    gasEstimate: null,
  };
}

async function quoteV3(
  provider,
  quoter,
  poolAddress,
  fee,
  tokenIn,
  tokenOut,
  amountIn
) {
  if (
    !validAddress(poolAddress) ||
    !Number.isInteger(fee) ||
    ![100, 500, 2500, 10000].includes(fee)
  ) {
    throw new Error("CONFIGURATION_V3_INVALIDE");
  }

  const code = await provider.getCode(poolAddress);

  if (!code || code === "0x") {
    throw new Error("POOL_V3_ABSENT");
  }

  const pool = new Contract(
    poolAddress,
    V3_POOL_ABI,
    provider
  );

  const [token0, token1, slot0] =
    await Promise.all([
      pool.token0(),
      pool.token1(),
      pool.slot0(),
    ]);

  const correctPair =
    (sameAddress(token0, tokenIn) &&
      sameAddress(token1, tokenOut)) ||
    (sameAddress(token1, tokenIn) &&
      sameAddress(token0, tokenOut));

  if (!correctPair) {
    throw new Error("PAIRE_V3_INCORRECTE");
  }

  const sqrtPriceX96 = BigInt(slot0[0]);

  if (sqrtPriceX96 <= 0n) {
    throw new Error("PRIX_V3_INVALIDE");
  }

  const quoted = await quoter.quoteExactInputSingle({
    tokenIn,
    tokenOut,
    amountIn,
    fee,
    sqrtPriceLimitX96: 0,
  });

  const amountOut = BigInt(quoted[0]);
  const gasEstimate = BigInt(quoted[3]);

  if (amountOut <= 0n) {
    throw new Error("COTATION_V3_NULLE");
  }

  const square = sqrtPriceX96 * sqrtPriceX96;
  const q192 = 1n << 192n;

  const spotOutput = sameAddress(tokenIn, token0)
    ? (amountIn * square) / q192
    : (amountIn * q192) / square;

  return {
    protocol: "PancakeSwap V3",
    poolAddress,
    feeTier: fee,
    amountOut,
    spotOutput,
    priceImpactBps: calculateImpactBps(
      spotOutput,
      amountOut
    ),
    poolFeeBps: fee / 100,
    gasEstimate: gasEstimate.toString(),
  };
}

export async function POST(request) {
  try {
    await authenticate(request);

    const body = await request.json();

    const marketId = String(body?.marketId || "");
    const side = body?.side;
    const amountText = String(body?.amountIn || "");

    if (!/^[A-Z0-9]+_USDT$/.test(marketId)) {
      return jsonError("Marché invalide.", 400);
    }

    if (!["buy", "sell"].includes(side)) {
      return jsonError("Sens de cotation invalide.", 400);
    }

    if (
      amountText.length > 50 ||
      !/^\d+(\.\d+)?$/.test(amountText)
    ) {
      return jsonError("Montant invalide.", 400);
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
      market.chainId !== 56 ||
      market.contractVerified !== true ||
      market.liquidityVerified !== true ||
      !validAddress(market.baseTokenAddress) ||
      !validAddress(market.quoteTokenAddress) ||
      !Number.isInteger(market.baseDecimals) ||
      !Number.isInteger(market.quoteDecimals) ||
      !Array.isArray(market.verifiedPools)
    ) {
      return jsonError(
        "Le marché n'a pas encore passé les contrôles techniques.",
        409
      );
    }

    if (
      market.baseDecimals < 0 ||
      market.baseDecimals > 36 ||
      market.quoteDecimals < 0 ||
      market.quoteDecimals > 36
    ) {
      return jsonError(
        "Précision des tokens invalide.",
        409
      );
    }

    const decimalsIn =
      side === "buy"
        ? market.quoteDecimals
        : market.baseDecimals;

    const decimalsOut =
      side === "buy"
        ? market.baseDecimals
        : market.quoteDecimals;

    const tokenIn =
      side === "buy"
        ? market.quoteTokenAddress
        : market.baseTokenAddress;

    const tokenOut =
      side === "buy"
        ? market.baseTokenAddress
        : market.quoteTokenAddress;

    const amountIn = parseUnits(
      amountText,
      decimalsIn
    );

    const maximumAmount = parseUnits(
      MAX_AMOUNT,
      decimalsIn
    );

    if (
      amountIn <= 0n ||
      amountIn > maximumAmount
    ) {
      return jsonError(
        "Le montant dépasse la limite autorisée pour cette cotation.",
        400
      );
    }

    const provider = new JsonRpcProvider(
      RPC_URL,
      56,
      { staticNetwork: true }
    );

    const network = await provider.getNetwork();

    if (network.chainId !== 56n) {
      throw new Error("MAUVAIS_RESEAU_RPC");
    }

    const quoter = new Contract(
      QUOTER_V2,
      QUOTER_ABI,
      provider
    );

    const candidates = [];
    const poolErrors = [];

    for (const pool of market.verifiedPools) {
      try {
        let result = null;

        if (
          pool.protocol === "PancakeSwap V2"
        ) {
          result = await quoteV2(
            provider,
            pool.poolAddress,
            tokenIn,
            tokenOut,
            amountIn
          );
        }

        if (
          pool.protocol === "PancakeSwap V3"
        ) {
          result = await quoteV3(
            provider,
            quoter,
            pool.poolAddress,
            pool.fee,
            tokenIn,
            tokenOut,
            amountIn
          );
        }

        if (result) {
          candidates.push(result);
        }
      } catch (error) {
        poolErrors.push({
          protocol: pool.protocol,
          message: error.message,
        });
      }
    }

    if (candidates.length === 0) {
      return jsonError(
        "Aucune cotation exploitable n'a été obtenue sur les pools vérifiés.",
        503
      );
    }

    candidates.sort((a, b) => {
      if (a.amountOut > b.amountOut) return -1;
      if (a.amountOut < b.amountOut) return 1;
      return 0;
    });

    const best = candidates[0];
    const now = Date.now();

    return Response.json({
      success: true,
      readOnly: true,
      transactionsBroadcast: false,
      network: "BNB Smart Chain",
      chainId: 56,
      market: `${market.baseAsset}/USDT`,
      marketId,
      side,
      tokenIn,
      tokenOut,
      assetIn:
        side === "buy" ? "USDT" : market.baseAsset,
      assetOut:
        side === "buy" ? market.baseAsset : "USDT",
      amountIn: formatUnits(
        amountIn,
        decimalsIn
      ),
      amountOut: formatUnits(
        best.amountOut,
        decimalsOut
      ),
      spotAmountOut: formatUnits(
        best.spotOutput,
        decimalsOut
      ),
      priceImpactBps: best.priceImpactBps,
      priceImpactPercent:
        best.priceImpactBps === null
          ? null
          : best.priceImpactBps / 100,
      priceImpactIncludesPoolFee: true,
      bestPool: {
        protocol: best.protocol,
        address: best.poolAddress,
        feeTier: best.feeTier ?? null,
        poolFeeBps: best.poolFeeBps,
      },
      gasEstimateUnits: best.gasEstimate,
      poolsQuoted: candidates.length,
      poolErrors,
      quotedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + 15000).toISOString(),
    });
  } catch (error) {
    if (error.message === "UNAUTHORIZED") {
      return jsonError("Connexion requise.", 401);
    }

    console.error(
      "Erreur cotation Spot LIVE :",
      error
    );

    return jsonError(
      error.message === "MAUVAIS_RESEAU_RPC"
        ? "Le RPC connecté ne correspond pas à BNB Smart Chain."
        : "Impossible d'obtenir une cotation LIVE.",
      502
    );
  }
}
