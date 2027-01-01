
import { adminAuth, adminDb } from "@/lib/firebase-admin";
import { FieldValue } from "firebase-admin/firestore";
import {
  Contract,
  JsonRpcProvider,
  ZeroAddress,
} from "ethers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RPC_URL =
  process.env.BNB_RPC_URL ||
  "https://bsc-dataseed.bnbchain.org";

const V2_FACTORY =
  "0xcA143Ce32Fe78f1f7019d7d551a6402fC5350c73";

const V3_FACTORY =
  "0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865";
const V2_ROUTER =
  "0x10ED43C718714eb63d5aA57B78B54704E256024E";

const USDT_ADDRESS =
  "0x55d398326f99059fF775485246999027B3197955";

const FEE_TIERS = [100, 500, 2500, 10000];

const ERC20_ABI = [
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
];

const V2_FACTORY_ABI = [
  "function getPair(address,address) view returns (address)",
];
const V2_ROUTER_ABI = [
  "function factory() view returns (address)",
  "function WETH() view returns (address)",
];

const V2_PAIR_ABI = [
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function getReserves() view returns (uint112,uint112,uint32)",
];

const V3_FACTORY_ABI = [
  "function getPool(address,address,uint24) view returns (address)",
];

const V3_POOL_ABI = [
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function liquidity() view returns (uint128)",
];

const EXPECTED_SYMBOLS = {
  BTCB: "BTCB",
  ETH: "ETH",
  BNB: "WBNB",
  LINK: "LINK",
  CAKE: "CAKE",
  USDC: "USDC",
};

function jsonError(message, status = 400) {
  return Response.json(
    { success: false, message },
    { status }
  );
}

async function authenticateAdmin(request) {
  const authorization =
    request.headers.get("authorization");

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

function sameAddress(a, b) {
  return (
    typeof a === "string" &&
    typeof b === "string" &&
    a.toLowerCase() === b.toLowerCase()
  );
}

async function readToken(provider, address) {
  const code = await provider.getCode(address);

  if (!code || code === "0x") {
    throw new Error("CONTRAT_ABSENT");
  }

  const token = new Contract(
    address,
    ERC20_ABI,
    provider
  );

  const [symbol, decimals] = await Promise.all([
    token.symbol(),
    token.decimals(),
  ]);

  return {
    symbol: String(symbol),
    decimals: Number(decimals),
  };
}
async function verifyV2ExecutionRouter(provider) {
  const code = await provider.getCode(V2_ROUTER);

  if (!code || code === "0x") {
    return {
      verified: false,
      reason: "ROUTER_CONTRACT_NOT_DEPLOYED",
    };
  }

  const router = new Contract(
    V2_ROUTER,
    V2_ROUTER_ABI,
    provider
  );

  const [factoryAddress, wrappedNativeAddress] =
    await Promise.all([
      router.factory(),
      router.WETH(),
    ]);

  if (!sameAddress(factoryAddress, V2_FACTORY)) {
    return {
      verified: false,
      reason: "ROUTER_FACTORY_MISMATCH",
    };
  }

  const wrappedCode = await provider.getCode(
    wrappedNativeAddress
  );

  if (!wrappedCode || wrappedCode === "0x") {
    return {
      verified: false,
      reason: "WRAPPED_NATIVE_CONTRACT_NOT_DEPLOYED",
    };
  }

  return {
    verified: true,
    protocol: "PancakeSwap V2",
    routerAddress: V2_ROUTER,
    factoryAddress,
    wrappedNativeAddress,
    chainId: 56,
    verificationMethod: "router_factory_and_wrapped_native_code",
  };
}

async function checkV2(provider, tokenAddress) {
  const factory = new Contract(
    V2_FACTORY,
    V2_FACTORY_ABI,
    provider
  );

  const pairAddress = await factory.getPair(
    tokenAddress,
    USDT_ADDRESS
  );

  if (
    !pairAddress ||
    sameAddress(pairAddress, ZeroAddress)
  ) {
    return null;
  }

  const pairCode = await provider.getCode(pairAddress);

  if (!pairCode || pairCode === "0x") {
    return null;
  }

  const pair = new Contract(
    pairAddress,
    V2_PAIR_ABI,
    provider
  );

  const [token0, token1, reserves] =
    await Promise.all([
      pair.token0(),
      pair.token1(),
      pair.getReserves(),
    ]);

  const correctTokens =
    (sameAddress(token0, tokenAddress) &&
      sameAddress(token1, USDT_ADDRESS)) ||
    (sameAddress(token1, tokenAddress) &&
      sameAddress(token0, USDT_ADDRESS));

  if (
    !correctTokens ||
    reserves[0] === 0n ||
    reserves[1] === 0n
  ) {
    return null;
  }

  return {
    protocol: "PancakeSwap V2",
    poolAddress: pairAddress,
    reserve0: reserves[0].toString(),
    reserve1: reserves[1].toString(),
  };
}

async function checkV3(provider, tokenAddress) {
  const factory = new Contract(
    V3_FACTORY,
    V3_FACTORY_ABI,
    provider
  );

  const pools = [];

  for (const fee of FEE_TIERS) {
    try {
      const poolAddress = await factory.getPool(
        tokenAddress,
        USDT_ADDRESS,
        fee
      );

      if (
        !poolAddress ||
        sameAddress(poolAddress, ZeroAddress)
      ) {
        continue;
      }

      const poolCode = await provider.getCode(poolAddress);

      if (!poolCode || poolCode === "0x") {
        continue;
      }

      const pool = new Contract(
        poolAddress,
        V3_POOL_ABI,
        provider
      );

      const [token0, token1, liquidity] =
        await Promise.all([
          pool.token0(),
          pool.token1(),
          pool.liquidity(),
        ]);

      const correctTokens =
        (sameAddress(token0, tokenAddress) &&
          sameAddress(token1, USDT_ADDRESS)) ||
        (sameAddress(token1, tokenAddress) &&
          sameAddress(token0, USDT_ADDRESS));

      if (correctTokens && liquidity > 0n) {
        pools.push({
          protocol: "PancakeSwap V3",
          fee,
          poolAddress,
          activeLiquidity: liquidity.toString(),
        });
      }
    } catch (error) {
      console.warn(
        `V3 fee ${fee} non disponible :`,
        error.message
      );
    }
  }

  return pools;
}

async function verifyMarket(provider, document) {
  const market = document.data();

  const baseAddress = market.baseTokenAddress;
  const quoteAddress = market.quoteTokenAddress;

  const result = {
    id: document.id,
    baseAsset: market.baseAsset,
    contractVerified: false,
    liquidityVerified: false,
    pools: [],
    errors: [],
  };

  try {
    if (
      !baseAddress ||
      !/^0x[a-fA-F0-9]{40}$/.test(baseAddress) ||
      !quoteAddress ||
      !sameAddress(quoteAddress, USDT_ADDRESS)
    ) {
      throw new Error("ADRESSE_TOKEN_INVALIDE");
    }

    const [base, quote] = await Promise.all([
      readToken(provider, baseAddress),
      readToken(provider, quoteAddress),
    ]);

    const expectedSymbol =
      EXPECTED_SYMBOLS[market.baseAsset];

    if (
      !expectedSymbol ||
      base.symbol.toUpperCase() !== expectedSymbol ||
      quote.symbol.toUpperCase() !== "USDT"
    ) {
      throw new Error("SYMBOLE_TOKEN_INCORRECT");
    }

    result.baseSymbol = base.symbol;
    result.quoteSymbol = quote.symbol;
    result.baseDecimals = base.decimals;
    result.quoteDecimals = quote.decimals;
    result.contractVerified = true;
  } catch (error) {
    result.errors.push(error.message);
  }

  if (result.contractVerified) {
    try {
      const v2 = await checkV2(provider, baseAddress);
      const v3 = await checkV3(provider, baseAddress);

      if (v2) {
        result.pools.push(v2);
      }

      result.pools.push(...v3);

      result.liquidityVerified =
        result.pools.length > 0;

      if (!result.liquidityVerified) {
        result.errors.push(
          "Aucun pool PancakeSwap V2/V3 avec liquidité active détecté."
        );
      }
    } catch (error) {
      result.errors.push(
        `Contrôle liquidité : ${error.message}`
      );
    }
  }
    let executionRouter = {
    verified: false,
    reason: "MARKET_CONTRACT_OR_LIQUIDITY_NOT_VERIFIED",
  };

  if (result.contractVerified && result.liquidityVerified) {
    try {
      executionRouter = await verifyV2ExecutionRouter(provider);
    } catch (error) {
      executionRouter = {
        verified: false,
        reason: String(
          error?.message || "ROUTER_VERIFICATION_FAILED"
        ).slice(0, 120),
      };
    }
  }

  result.executionRouter = executionRouter;
  result.executionReady =
    result.contractVerified &&
    result.liquidityVerified &&
    executionRouter.verified === true;

  const safeToEnable =
    result.contractVerified &&
    result.liquidityVerified;

  const updates = {
    contractVerified: result.contractVerified,
    liquidityVerified: result.liquidityVerified,
    verificationErrors: result.errors,
        verifiedPools: result.pools,
    verifiedExecutionRouter: executionRouter,
    executionReady: result.executionReady,
    lastVerificationAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };

  if (result.contractVerified) {
    updates.baseDecimals = result.baseDecimals;
    updates.quoteDecimals = result.quoteDecimals;
  }

  if (!safeToEnable) {
    updates.enabled = false;
    updates.status = "pending_verification";
  } else if (market.enabled === true) {
    updates.status = "active";
  } else {
    updates.status = "verified_ready";
  }

  await document.ref.update(updates);

  result.readyForManualActivation = safeToEnable;
  result.enabled = safeToEnable && market.enabled === true;

  return result;
}

export async function POST(request) {
  try {
    await authenticateAdmin(request);

    const provider = new JsonRpcProvider(
      RPC_URL,
      56,
      { staticNetwork: true }
    );

    const network = await provider.getNetwork();

    if (network.chainId !== 56n) {
      throw new Error("MAUVAIS_RESEAU_RPC");
    }

    const snapshot = await adminDb
      .collection("liveSpotMarkets")
      .get();

    if (snapshot.empty) {
      return jsonError(
        "Aucun marché LIVE configuré.",
        404
      );
    }

    const results = [];

    for (const document of snapshot.docs) {
      results.push(
        await verifyMarket(provider, document)
      );
    }

    const readyCount = results.filter(
      (item) => item.readyForManualActivation
    ).length;

    return Response.json({
      success: true,
      readOnly: true,
      transactionsBroadcast: false,
      network: "BNB Smart Chain",
      chainId: 56,
      checkedAt: new Date().toISOString(),
      count: results.length,
      readyCount,
      markets: results,
    });
  } catch (error) {
    if (error.message === "UNAUTHORIZED") {
      return jsonError("Connexion requise.", 401);
    }

    if (error.message === "ADMIN_REQUIRED") {
      return jsonError(
        "Accès administrateur requis.",
        403
      );
    }

    console.error(
      "Vérification des marchés Spot LIVE :",
      error
    );

    return jsonError(
      error.message === "MAUVAIS_RESEAU_RPC"
        ? "Le RPC connecté ne correspond pas à BNB Smart Chain."
        : "La vérification blockchain n'a pas abouti.",
      502
    );
  }
}
