
import { timingSafeEqual } from "node:crypto";
import { adminDb } from "@/lib/firebase-admin";
import { FieldPath, FieldValue } from "firebase-admin/firestore";
import {
  Contract,
  JsonRpcProvider,
} from "ethers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RPC_URL =
  process.env.BNB_RPC_URL ||
  "https://bsc-dataseed.bnbchain.org";

const MAX_ORDERS_PER_RUN = 100;
const Q192 = 1n << 192n;

const V2_ABI = [
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function getReserves() view returns (uint112,uint112,uint32)",
];

const V3_ABI = [
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)",
];

function isAuthorized(request) {
  const secret = process.env.CRON_SECRET;
  const authorization = request.headers.get("authorization");

  if (!secret || !authorization?.startsWith("Bearer ")) {
    return false;
  }

  const supplied = Buffer.from(authorization.slice(7));
  const expected = Buffer.from(secret);

  return (
    supplied.length === expected.length &&
    timingSafeEqual(supplied, expected)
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

function validUnits(value) {
  return (
    typeof value === "string" &&
    /^(0|[1-9]\d*)$/.test(value)
  );
}

async function readPoolPrice(
  provider,
  poolConfig,
  market
) {
  const poolAddress = poolConfig?.poolAddress;

  if (!validAddress(poolAddress)) {
    throw new Error("INVALID_POOL_ADDRESS");
  }

  const code = await provider.getCode(poolAddress);

  if (!code || code === "0x") {
    throw new Error("POOL_CONTRACT_MISSING");
  }

  const baseAddress = market.baseTokenAddress;
  const quoteAddress = market.quoteTokenAddress;

  const baseScale = 10n ** BigInt(market.baseDecimals);

  let token0;
  let token1;
  let priceUnits;

  if (poolConfig.protocol === "PancakeSwap V2") {
    const pool = new Contract(
      poolAddress,
      V2_ABI,
      provider
    );

    const [first, second, reserves] = await Promise.all([
      pool.token0(),
      pool.token1(),
      pool.getReserves(),
    ]);

    token0 = first;
    token1 = second;

    if (
      sameAddress(token0, baseAddress) &&
      sameAddress(token1, quoteAddress)
    ) {
      if (reserves[0] <= 0n || reserves[1] <= 0n) {
        throw new Error("EMPTY_POOL");
      }

      priceUnits =
        (reserves[1] * baseScale) / reserves[0];
    } else if (
      sameAddress(token1, baseAddress) &&
      sameAddress(token0, quoteAddress)
    ) {
      if (reserves[0] <= 0n || reserves[1] <= 0n) {
        throw new Error("EMPTY_POOL");
      }

      priceUnits =
        (reserves[0] * baseScale) / reserves[1];
    } else {
      throw new Error("POOL_TOKEN_MISMATCH");
    }
  } else if (poolConfig.protocol === "PancakeSwap V3") {
    const pool = new Contract(
      poolAddress,
      V3_ABI,
      provider
    );

    const [first, second, slot0] = await Promise.all([
      pool.token0(),
      pool.token1(),
      pool.slot0(),
    ]);

    token0 = first;
    token1 = second;

    const sqrtPriceX96 = BigInt(slot0[0]);

    if (sqrtPriceX96 <= 0n) {
      throw new Error("INVALID_POOL_PRICE");
    }

    const square = sqrtPriceX96 * sqrtPriceX96;

    if (
      sameAddress(token0, baseAddress) &&
      sameAddress(token1, quoteAddress)
    ) {
      priceUnits =
        (square * baseScale) / Q192;
    } else if (
      sameAddress(token1, baseAddress) &&
      sameAddress(token0, quoteAddress)
    ) {
      priceUnits =
        (Q192 * baseScale) / square;
    } else {
      throw new Error("POOL_TOKEN_MISMATCH");
    }
  } else {
    throw new Error("UNSUPPORTED_POOL_PROTOCOL");
  }

  if (priceUnits <= 0n) {
    throw new Error("INVALID_POOL_PRICE");
  }

  return {
    priceUnits,
    poolAddress,
    protocol: poolConfig.protocol,
  };
}

async function getMarketPrice(provider, market) {
  if (
    market.chainId !== 56 ||
    market.contractVerified !== true ||
    market.liquidityVerified !== true ||
    !validAddress(market.baseTokenAddress) ||
    !validAddress(market.quoteTokenAddress) ||
    !Number.isInteger(market.baseDecimals) ||
    !Number.isInteger(market.quoteDecimals) ||
    market.baseDecimals < 0 ||
    market.baseDecimals > 36 ||
    market.quoteDecimals < 0 ||
    market.quoteDecimals > 36 ||
    !Array.isArray(market.verifiedPools) ||
    market.verifiedPools.length === 0
  ) {
    throw new Error("MARKET_NOT_VERIFIED");
  }

  const prices = [];

  for (const pool of market.verifiedPools) {
    try {
      const result = await readPoolPrice(
        provider,
        pool,
        market
      );

      prices.push(result);
    } catch (error) {
      console.warn(
        "Pool LIVE ignoré pendant surveillance :",
        error.message
      );
    }
  }

  if (prices.length === 0) {
    throw new Error("NO_VALID_POOL_PRICE");
  }

  return prices;
}

async function processOrder(
  orderSnapshot,
  provider,
  marketCache,
  blockNumber
) {
  const order = orderSnapshot.data();

  if (
    order.orderType !== "limit" ||
    !["buy", "sell"].includes(order.side) ||
    order.chainId !== 56 ||
    !validUnits(order.limitPriceUnits) ||
    !validUnits(order.quantityUnits) ||
    typeof order.marketId !== "string"
  ) {
    return "skipped";
  }

  const accountRef = orderSnapshot.ref.parent.parent;

  if (!accountRef) {
    return "skipped";
  }

  const marketId = order.marketId;

  let marketPrices = marketCache.get(marketId);

  if (!marketPrices) {
    const marketSnapshot = await adminDb
      .collection("liveSpotMarkets")
      .doc(marketId)
      .get();

    if (!marketSnapshot.exists) {
      return "skipped";
    }

    marketPrices = await getMarketPrice(
      provider,
      marketSnapshot.data()
    );

    marketCache.set(marketId, marketPrices);
  }

  // BUY : meilleur prix disponible = prix le plus bas.
  // SELL : meilleur prix disponible = prix le plus haut.
  marketPrices.sort((a, b) => {
    if (order.side === "buy") {
      if (a.priceUnits < b.priceUnits) return -1;
      if (a.priceUnits > b.priceUnits) return 1;
    } else {
      if (a.priceUnits > b.priceUnits) return -1;
      if (a.priceUnits < b.priceUnits) return 1;
    }

    return 0;
  });

  const best = marketPrices[0];
  const limitPrice = BigInt(order.limitPriceUnits);

  const triggered =
    order.side === "buy"
      ? best.priceUnits <= limitPrice
      : best.priceUnits >= limitPrice;

  if (!triggered) {
    return "not_triggered";
  }

  const reservationId = order.reservationId;

  if (
    typeof reservationId !== "string" ||
    reservationId.length === 0
  ) {
    return "skipped";
  }

  const reservationRef = accountRef
    .collection("reservations")
    .doc(reservationId);

  return adminDb.runTransaction(async (transaction) => {
    const [currentOrderSnapshot, accountSnapshot, reservationSnapshot] =
      await Promise.all([
        transaction.get(orderSnapshot.ref),
        transaction.get(accountRef),
        transaction.get(reservationRef),
      ]);

    if (
      !currentOrderSnapshot.exists ||
      !accountSnapshot.exists ||
      !reservationSnapshot.exists
    ) {
      return "skipped";
    }

    const currentOrder = currentOrderSnapshot.data();
    const account = accountSnapshot.data();
    const reservation = reservationSnapshot.data();

    if (
      currentOrder.status !== "open" ||
      currentOrder.ownerUid !== accountRef.id ||
      currentOrder.accountType !== "live" ||
      account.ownerUid !== accountRef.id ||
      account.accountType !== "live" ||
      reservation.ownerUid !== accountRef.id ||
      reservation.accountType !== "live" ||
      reservation.orderId !== currentOrder.orderId ||
      reservation.reservationId !== reservationId ||
      reservation.kind !== "persistent" ||
      reservation.status !== "reserved"
    ) {
      return "skipped";
    }

    if (
      currentOrder.marketId !== marketId ||
      currentOrder.side !== order.side ||
      currentOrder.limitPriceUnits !== order.limitPriceUnits
    ) {
      return "skipped";
    }

    transaction.update(orderSnapshot.ref, {
      status: "triggered_pending_review",
      executionEnabled: false,
      triggerPriceUnits: best.priceUnits.toString(),
      triggerPoolAddress: best.poolAddress,
      triggerPoolProtocol: best.protocol,
      triggerBlockNumber: blockNumber,
      triggeredAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    return "triggered";
  });
}

export async function POST(request) {
  if (!isAuthorized(request)) {
    return Response.json(
      {
        success: false,
        message: "Accès non autorisé.",
      },
      { status: 401 }
    );
  }

  try {
    const provider = new JsonRpcProvider(
      RPC_URL,
      56,
      { staticNetwork: true }
    );

    const network = await provider.getNetwork();

    if (network.chainId !== 56n) {
      throw new Error("WRONG_NETWORK");
    }

    const blockNumber = await provider.getBlockNumber();

    const monitorStateRef = adminDb
  .collection("system")
  .doc("liveSpotMonitorState");

const monitorStateSnapshot = await monitorStateRef.get();

const cursorPath =
  typeof monitorStateSnapshot.data()?.lastOrderPath === "string"
    ? monitorStateSnapshot.data().lastOrderPath
    : null;

let query = adminDb
  .collectionGroup("spotOrders")
  .where("status", "==", "open")
  .orderBy(FieldPath.documentId());

if (cursorPath) {
  query = query.startAfter(cursorPath);
}

let ordersSnapshot = await query
  .limit(MAX_ORDERS_PER_RUN)
  .get();

if (ordersSnapshot.empty && cursorPath) {
  ordersSnapshot = await adminDb
    .collectionGroup("spotOrders")
    .where("status", "==", "open")
    .orderBy(FieldPath.documentId())
    .limit(MAX_ORDERS_PER_RUN)
    .get();
}

const marketCache = new Map();

    let triggered = 0;
    let notTriggered = 0;
    let skipped = 0;

    for (const orderSnapshot of ordersSnapshot.docs) {
      try {
        const result = await processOrder(
          orderSnapshot,
          provider,
          marketCache,
          blockNumber
        );

        if (result === "triggered") {
          triggered += 1;
        } else if (result === "not_triggered") {
          notTriggered += 1;
        } else {
          skipped += 1;
        }
      } catch (error) {
        skipped += 1;

        console.warn(
          "Ordre LIVE ignoré pendant surveillance :",
          orderSnapshot.id,
          error.message
        );
      }
    }
    const lastOrderPath =
  ordersSnapshot.size === MAX_ORDERS_PER_RUN
    ? ordersSnapshot.docs[ordersSnapshot.docs.length - 1].ref.path
    : null;

await monitorStateRef.set(
  {
    lastOrderPath,
    lastRunAt: FieldValue.serverTimestamp(),
    lastScannedOrders: ordersSnapshot.size,
  },
  { merge: true }
);

    return Response.json({
      success: true,
      mode: "read_only_monitor",
      network: "BNB Smart Chain",
      chainId: 56,
      blockNumber,
      scannedOrders: ordersSnapshot.size,
      triggeredOrders: triggered,
      ordersNotTriggered: notTriggered,
      skippedOrders: skipped,
      moreCandidatesPossible:
        ordersSnapshot.size === MAX_ORDERS_PER_RUN,
      transactionsBroadcast: false,
      balancesModified: false,
      reservationsModified: false,
    });
  } catch (error) {
    console.error(
      "Surveillance automatique Spot LIVE :",
      error
    );

    return Response.json(
      {
        success: false,
        message:
          "La surveillance des ordres LIVE n'a pas abouti.",
        transactionsBroadcast: false,
      },
      { status: 500 }
    );
  }
}
