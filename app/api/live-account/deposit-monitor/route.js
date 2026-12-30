
import { timingSafeEqual, randomUUID } from "node:crypto";
import {
  JsonRpcProvider,
  FetchRequest,
  Interface,
  formatUnits,
  parseUnits,
  zeroPadValue,
} from "ethers";
import { adminDb } from "@/lib/firebase-admin";
import { FieldValue } from "firebase-admin/firestore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CHAIN_ID = 56;
const CONFIRMATIONS = 15;
const MAX_BLOCK_RANGE = 10;
const BLOCKS_PER_RUN = 50;
const RPC_RETRIES = 4;
const LOCK_LEASE_MS = 5 * 60 * 1000;

const TRANSFER_INTERFACE = new Interface([
  "event Transfer(address indexed from, address indexed to, uint256 value)",
]);

const TRANSFER_TOPIC =
  TRANSFER_INTERFACE.getEvent("Transfer").topicHash;

const TOKENS = {
  "0x55d398326f99059ff775485246999027b3197955": {
    symbol: "USDT",
    decimals: 18,
  },
  "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d": {
    symbol: "USDC",
    decimals: 18,
  },
};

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
async function acquireDepositMonitorLock(lockRef, token) {
  return adminDb.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(lockRef);
    const current = snapshot.exists ? snapshot.data() : {};

    if (
      Number(current.leaseUntilMs || 0) > Date.now()
    ) {
      return false;
    }

    transaction.set(lockRef, {
      token,
      leaseUntilMs: Date.now() + LOCK_LEASE_MS,
      updatedAt: FieldValue.serverTimestamp(),
    });

    return true;
  });
}

async function releaseDepositMonitorLock(lockRef, token) {
  await adminDb.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(lockRef);

    if (
      snapshot.exists &&
      snapshot.data().token === token
    ) {
      transaction.delete(lockRef);
    }
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getRpcErrorMessage(error) {
  return [
    error?.message,
    error?.shortMessage,
    error?.error?.message,
    error?.info?.error?.message,
    error?.info?.payload?.error?.message,
    error?.info?.payload?.error?.data?.message,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

function getRpcErrorCode(error) {
  return (
    error?.error?.code ??
    error?.info?.error?.code ??
    error?.info?.payload?.error?.code ??
    error?.code
  );
}

function isRateLimitError(error) {
  const message = getRpcErrorMessage(error);
  const code = getRpcErrorCode(error);

  return (
    code === -32005 ||
    message.includes("rate limit") ||
    message.includes("too many requests") ||
    message.includes("limit exceeded") ||
    message.includes("request limit") ||
    message.includes("throttle")
  );
}


function isRangeLimitError(error) {
  const message = getRpcErrorMessage(error);
  const code = getRpcErrorCode(error);

  return (
    message.includes("limit exceeded") ||
    message.includes("response size") ||
    message.includes("block range") ||
    message.includes("query returned") ||
    message.includes("please limit") ||
    message.includes("too many results") ||
    message.includes("exceed maximum block range") ||
    (
      code === -32005 &&
      message.includes("eth_getlogs")
    )
  );
}


async function getLogsSafely(
  provider,
  filter,
  fromBlock,
  toBlock
) {
  let lastError;

  for (let attempt = 0; attempt < RPC_RETRIES; attempt++) {
    try {
      return await provider.getLogs({
        ...filter,
        fromBlock,
        toBlock,
      });
    } catch (error) {
      lastError = error;

      if (!isRateLimitError(error)) {
        break;
      }

      if (attempt < RPC_RETRIES - 1) {
        const delay = Math.min(
          1000 * Math.pow(2, attempt),
          8000
        );

        await sleep(delay);
      }
    }
  }

  const range = toBlock - fromBlock + 1;

  if (isRangeLimitError(lastError) && range > 1) {
    const midpoint =
      fromBlock + Math.floor((range - 1) / 2);

    const firstHalf = await getLogsSafely(
      provider,
      filter,
      fromBlock,
      midpoint
    );

    const secondHalf = await getLogsSafely(
      provider,
      filter,
      midpoint + 1,
      toBlock
    );

    return [...firstHalf, ...secondHalf];
  }

  throw lastError;
}

function isValidCursor(data) {
  return (
    Number.isSafeInteger(data.initializationStartBlock) &&
    data.initializationStartBlock >= 0 &&
    typeof data.initializationMode === "string" &&
    data.initializationMode.length > 0 &&
    Number.isSafeInteger(data.lastScannedBlock) &&
    data.lastScannedBlock >= -1
  );
}

async function findBlockAtOrBeforeTimestamp(
  provider,
  timestampSeconds,
  latestBlock
) {
  let low = 0;
  let high = latestBlock;
  let result = 0;

  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const block = await provider.getBlock(mid);

    if (!block) {
      throw new Error(
        `Impossible de lire le bloc ${mid}`
      );
    }

    if (block.timestamp <= timestampSeconds) {
      result = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  return result;
}

async function determineInitialStartBlock(
  provider,
  accounts,
  latestBlock,
  safeBlock
) {
  const rawConfiguredStart =
    process.env.BNB_DEPOSIT_START_BLOCK;

  const configuredStart = Number(rawConfiguredStart);

  if (
    rawConfiguredStart !== undefined &&
    rawConfiguredStart !== ""
  ) {
    if (
      !Number.isSafeInteger(configuredStart) ||
      configuredStart < 0
    ) {
      throw new Error(
        "BNB_DEPOSIT_START_BLOCK invalide."
      );
    }

    return {
      startBlock: configuredStart,
      mode: "configured",
    };
  }

  const accountsWithAddresses = accounts.filter(
    (account) => account.depositAddress
  );

  if (accountsWithAddresses.length === 0) {
    return {
      startBlock: safeBlock,
      mode: "no_deposit_addresses",
    };
  }

  const timestamps = accountsWithAddresses.map(
    (account) => {
      const value = account.depositAddressCreatedAt;

      if (!value || typeof value.toDate !== "function") {
        return null;
      }

      const timestamp = Math.floor(
        value.toDate().getTime() / 1000
      );

      return Number.isSafeInteger(timestamp) &&
        timestamp > 0
        ? timestamp
        : null;
    }
  );

  if (timestamps.some((timestamp) => timestamp === null)) {
    throw new Error(
      "Date de création manquante pour une adresse de dépôt. Configurez BNB_DEPOSIT_START_BLOCK."
    );
  }

  const oldestTimestamp = Math.min(...timestamps);

  const block = await findBlockAtOrBeforeTimestamp(
    provider,
    oldestTimestamp,
    latestBlock
  );

  return {
    startBlock: Math.max(0, block - 1),
    mode: "oldest_deposit_address",
  };
}

async function creditDeposit(
  log,
  token,
  addressOwners
) {
  const parsed = TRANSFER_INTERFACE.parseLog({
    topics: log.topics,
    data: log.data,
  });

  const recipient = parsed.args.to.toLowerCase();
  const owner = addressOwners.get(recipient);

  if (!owner) {
    return false;
  }

  const amountUnits = parsed.args.value;

  if (amountUnits <= 0n) {
    return false;
  }

  const depositId =
    `${CHAIN_ID}_${log.transactionHash}_${log.index}`;

  const accountRef = adminDb
    .collection("liveAccounts")
    .doc(owner.uid);

  const depositRef = adminDb
    .collection("liveDeposits")
    .doc(depositId);
    const pendingRef = adminDb
    .collection("livePendingDeposits")
    .doc(depositId);

  const historyRef = accountRef
    .collection("deposits")
    .doc(depositId);

  return adminDb.runTransaction(async (transaction) => {
        const [
      depositSnapshot,
      accountSnapshot,
      pendingSnapshot,
    ] = await Promise.all([
      transaction.get(depositRef),
      transaction.get(accountRef),
      transaction.get(pendingRef),
    ]);

    if (
      depositSnapshot.exists ||
      !accountSnapshot.exists
    ) {
      return false;
    }

    const account = accountSnapshot.data();

    if (
      account.depositAddress?.toLowerCase() !== recipient
    ) {
      return false;
    }

    const symbol = token.symbol;

    const previousUnits =
      account.balanceUnits?.[symbol] !== undefined
        ? BigInt(account.balanceUnits[symbol])
        : parseUnits(
            String(account.balances?.[symbol] || 0),
            token.decimals
          );

    const nextUnits = previousUnits + amountUnits;

    const amount = formatUnits(
      amountUnits,
      token.decimals
    );

    const updatedBalance = Number(
      formatUnits(nextUnits, token.decimals)
    );

    const deposit = {
  ownerUid: owner.uid,
  accountType: "live",
  network: "BNB Smart Chain",
  chainId: CHAIN_ID,
  asset: symbol,
  tokenContract: log.address,
  from: parsed.args.from,
  to: parsed.args.to,
  amount,
  amountUnits: amountUnits.toString(),
  transactionHash: log.transactionHash,
  blockNumber: log.blockNumber,
  logIndex: log.index,
  confirmations: CONFIRMATIONS,
  status: "credited",
  createdAt: pendingSnapshot.exists
    ? pendingSnapshot.data().createdAt
    : FieldValue.serverTimestamp(),
};

    transaction.update(accountRef, {
      [`balances.${symbol}`]: updatedBalance,
      [`balanceUnits.${symbol}`]: nextUnits.toString(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    transaction.set(depositRef, deposit);
transaction.set(historyRef, deposit);

if (pendingSnapshot.exists) {
  transaction.delete(pendingRef);
}

    return true;
  });
}
async function recordPendingDeposit(
  log,
  token,
  addressOwners,
  latestBlock
) {
  const parsed = TRANSFER_INTERFACE.parseLog({
    topics: log.topics,
    data: log.data,
  });

  const recipient = parsed.args.to.toLowerCase();
  const owner = addressOwners.get(recipient);

  if (!owner || parsed.args.value <= 0n) {
    return false;
  }

  const depositId =
    `${CHAIN_ID}_${log.transactionHash}_${log.index}`;

  const accountRef = adminDb
    .collection("liveAccounts")
    .doc(owner.uid);

  const creditedRef = adminDb
    .collection("liveDeposits")
    .doc(depositId);

  const pendingRef = adminDb
    .collection("livePendingDeposits")
    .doc(depositId);

  const historyRef = accountRef
    .collection("deposits")
    .doc(depositId);

  const confirmations = Math.max(
    1,
    latestBlock - log.blockNumber + 1
  );

  const status = confirmations <= 1
    ? "detected"
    : confirmations >= CONFIRMATIONS
      ? "confirmations_reached"
      : "confirming";

  return adminDb.runTransaction(async (transaction) => {
    const [
      creditedSnapshot,
      pendingSnapshot,
      accountSnapshot,
    ] = await Promise.all([
      transaction.get(creditedRef),
      transaction.get(pendingRef),
      transaction.get(accountRef),
    ]);

    if (
      creditedSnapshot.exists ||
      pendingSnapshot.exists ||
      !accountSnapshot.exists
    ) {
      return false;
    }

    if (
      accountSnapshot.data().depositAddress?.toLowerCase()
      !== recipient
    ) {
      return false;
    }

    const deposit = {
      ownerUid: owner.uid,
      accountType: "live",
      network: "BNB Smart Chain",
      chainId: CHAIN_ID,
      asset: token.symbol,
      tokenContract: log.address,
      from: parsed.args.from,
      to: parsed.args.to,
      amount: formatUnits(parsed.args.value, token.decimals),
      amountUnits: parsed.args.value.toString(),
      transactionHash: log.transactionHash,
      blockNumber: log.blockNumber,
      logIndex: log.index,
      confirmations,
      status,
      createdAt: FieldValue.serverTimestamp(),
    };

    transaction.set(pendingRef, deposit);
    transaction.set(historyRef, deposit);

    return true;
  });
}

async function refreshPendingDeposits(latestBlock) {
  const snapshot = await adminDb
    .collection("livePendingDeposits")
    .where("status", "in", [
      "detected",
      "confirming",
      "confirmations_reached",
    ])
    .limit(200)
    .get();

  if (snapshot.empty) return 0;

  const batch = adminDb.batch();
  let updated = 0;

  for (const doc of snapshot.docs) {
    const deposit = doc.data();

    if (!deposit.ownerUid || !Number.isSafeInteger(deposit.blockNumber)) {
      continue;
    }

    const confirmations = Math.max(
      1,
      latestBlock - deposit.blockNumber + 1
    );

    const status = confirmations <= 1
      ? "detected"
      : confirmations >= CONFIRMATIONS
        ? "confirmations_reached"
        : "confirming";

    if (
      confirmations === deposit.confirmations &&
      status === deposit.status
    ) {
      continue;
    }

    const historyRef = adminDb
      .collection("liveAccounts")
      .doc(deposit.ownerUid)
      .collection("deposits")
      .doc(doc.id);

    const update = {
      confirmations,
      status,
      updatedAt: FieldValue.serverTimestamp(),
    };

    batch.set(doc.ref, update, { merge: true });
    batch.set(historyRef, update, { merge: true });

    updated += 1;
  }

  if (updated > 0) {
    await batch.commit();
  }

  return updated;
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

  const lockRef = adminDb
    .collection("depositMonitorLocks")
    .doc("bnb");

  const lockToken = randomUUID();
  let lockAcquired = false;

  try {
    lockAcquired = await acquireDepositMonitorLock(
      lockRef,
      lockToken
    );

    if (!lockAcquired) {
      return Response.json({
        success: true,
        skipped: true,
        reason: "already_running",
        message: "Une surveillance des dépôts est déjà en cours.",
      });
    }

    const rpcUrl = process.env.NOVA_RPC_GATEWAY_URL;
const rpcSecret = process.env.NOVA_RPC_GATEWAY_SECRET;

if (!rpcUrl || !rpcSecret) {
  throw new Error(
    "Configuration NOVA RPC GATEWAY incomplète."
  );
}

const rpcRequest = new FetchRequest(rpcUrl);

rpcRequest.setHeader(
  "Authorization",
  `Bearer ${rpcSecret}`
);

const provider = new JsonRpcProvider(
  rpcRequest,
  CHAIN_ID,
  { batchMaxCount: 1 }
);

    const latestBlock = await provider.getBlockNumber();
    const safeBlock = latestBlock - CONFIRMATIONS + 1;

    if (safeBlock < 0) {
      return Response.json({
        success: true,
        message: "En attente des premiers blocs.",
        latestBlock,
      });
    }

    const accountsSnapshot = await adminDb
      .collection("liveAccounts")
      .where("depositAddress", ">", "")
      .orderBy("depositAddress")
      .get();

    const addressOwners = new Map();

    for (const accountDoc of accountsSnapshot.docs) {
      const address = accountDoc.data().depositAddress;

      if (address) {
        addressOwners.set(address.toLowerCase(), {
          uid: accountDoc.id,
        });
      }
    }
        const depositAddresses = [...addressOwners.keys()];
    const ADDRESS_BATCH_SIZE = 50;

    let pendingDetected = 0;

    const pendingFromBlock = Math.max(
      0,
      latestBlock - MAX_BLOCK_RANGE + 1
    );

    for (
      let offset = 0;
      offset < depositAddresses.length;
      offset += ADDRESS_BATCH_SIZE
    ) {
      const addressBatch = depositAddresses
        .slice(offset, offset + ADDRESS_BATCH_SIZE)
        .map((address) => zeroPadValue(address, 32));

      for (const [contract, token] of Object.entries(TOKENS)) {
        const logs = await getLogsSafely(
          provider,
          {
            address: contract,
            topics: [TRANSFER_TOPIC, null, addressBatch],
          },
          pendingFromBlock,
          latestBlock
        );

        for (const log of logs) {
          const recorded = await recordPendingDeposit(
            log,
            token,
            addressOwners,
            latestBlock
          );

          if (recorded) {
            pendingDetected += 1;
          }
        }
      }
    }

    const pendingUpdated = await refreshPendingDeposits(latestBlock);

    const stateRef = adminDb
      .collection("depositMonitors")
      .doc("bnb");

    const stateSnapshot = await stateRef.get();
    const stateData = stateSnapshot.exists
      ? stateSnapshot.data()
      : {};

    const hasReliableInitialization =
      isValidCursor(stateData);

    const initial = hasReliableInitialization
      ? {
          startBlock: stateData.initializationStartBlock,
          mode: stateData.initializationMode,
        }
      : await determineInitialStartBlock(
          provider,
          accountsSnapshot.docs.map((doc) => ({
            uid: doc.id,
            ...doc.data(),
          })),
          latestBlock,
          safeBlock
        );

    const lastScannedBlock = hasReliableInitialization
      ? stateData.lastScannedBlock
      : initial.startBlock - 1;

    if (
      !Number.isSafeInteger(lastScannedBlock) ||
      lastScannedBlock < -1
    ) {
      throw new Error(
        "Curseur de surveillance BNB invalide."
      );
    }

    const fromBlock = lastScannedBlock + 1;

    if (fromBlock > safeBlock) {
      await adminDb.runTransaction(async (transaction) => {
        const current = await transaction.get(stateRef);
        const currentData = current.exists
          ? current.data()
          : {};

        if (!isValidCursor(currentData)) {
          transaction.set(
            stateRef,
            {
              network: "BNB Smart Chain",
              chainId: CHAIN_ID,
              lastScannedBlock,
              initializationStartBlock: initial.startBlock,
              initializationMode: initial.mode,
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
        }
      });

      return Response.json({
        success: true,
        network: "BNB Smart Chain",
        processed: 0,
        detected: 0,
        credited: 0,
pendingDetected,
pendingUpdated,
lastScannedBlock,
latestBlock,
        safeBlock,
        confirmations: CONFIRMATIONS,
      });
    }

    const toBlock = Math.min(
  safeBlock,
  fromBlock + BLOCKS_PER_RUN - 1
);

let credited = 0;
let detected = 0;

for (
  let rangeFromBlock = fromBlock;
  rangeFromBlock <= toBlock;
  rangeFromBlock += MAX_BLOCK_RANGE
) {
  const rangeToBlock = Math.min(
    toBlock,
    rangeFromBlock + MAX_BLOCK_RANGE - 1
  );

  for (
    let offset = 0;
    offset < depositAddresses.length;
    offset += ADDRESS_BATCH_SIZE
  ) {
    const addressBatch = depositAddresses
      .slice(offset, offset + ADDRESS_BATCH_SIZE)
      .map((address) => zeroPadValue(address, 32));

    for (const [contract, token] of Object.entries(TOKENS)) {
      const logs = await getLogsSafely(
        provider,
        {
          address: contract,
          topics: [TRANSFER_TOPIC, null, addressBatch],
        },
        rangeFromBlock,
        rangeToBlock
      );

      detected += logs.length;

      for (const log of logs) {
        const wasCredited = await creditDeposit(
          log,
          token,
          addressOwners
        );

        if (wasCredited) {
          credited += 1;
        }
      }
    }
  }
}

    await adminDb.runTransaction(async (transaction) => {
      const current = await transaction.get(stateRef);
      const currentData = current.exists
        ? current.data()
        : {};

      const currentIsValid = isValidCursor(currentData);
      const currentBlock = currentIsValid
        ? currentData.lastScannedBlock
        : -1;

      const needsInitialization = !currentIsValid;

      if (
        needsInitialization ||
        toBlock > currentBlock
      ) {
        transaction.set(
          stateRef,
          {
            network: "BNB Smart Chain",
            chainId: CHAIN_ID,
            lastScannedBlock: needsInitialization
              ? toBlock
              : Math.max(currentBlock, toBlock),
            initializationStartBlock: needsInitialization
              ? initial.startBlock
              : currentData.initializationStartBlock,
            initializationMode: needsInitialization
              ? initial.mode
              : currentData.initializationMode,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      }
    });

    return Response.json({
  success: true,
  network: "BNB Smart Chain",
  fromBlock,
  toBlock,
  latestBlock,
  safeBlock,
  confirmations: CONFIRMATIONS,
  detected,
  credited,
  pendingDetected,
  pendingUpdated,
  adaptiveRangeHandling: true,
});
  } catch (error) {
    console.error(
      "Erreur surveillance dépôts BNB :",
      error
    );

    return Response.json(
      {
        success: false,
        message:
          "Le moteur de dépôts n'a pas pu terminer son traitement.",
      },
      { status: 500 }
    );
  } finally {
    if (lockAcquired) {
      try {
        await releaseDepositMonitorLock(
          lockRef,
          lockToken
        );
      } catch (lockError) {
        console.error(
          "Impossible de libérer le verrou des dépôts BNB :",
          lockError
        );
      }
    }
  }
}

