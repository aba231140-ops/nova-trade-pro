
import {
  HDNodeWallet,
  getAddress,
  Wallet,
  JsonRpcProvider,
  formatEther,
  Interface,
  Contract,
  keccak256
} from "ethers";

const HARDENED = 0x80000000;
const CHAIN_ID = 56;
const SPOT_V2_ROUTER = getAddress(
  "0x10ED43C718714eb63d5aA57B78B54704E256024E"
);

const SPOT_ERC20_ABI = [
  "function balanceOf(address account) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)"
];

const TREASURY_ADDRESS = getAddress(
  "0x0980B4d5b7C5a964645fd95644195566e18696bF"
);

const TOKENS = {
  USDT: getAddress(
    "0x55d398326f99059fF775485246999027B3197955"
  ),
    USDC: getAddress(
    "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d"
  )
};

const TOKEN_INTERFACE = new Interface([
  "function transfer(address to, uint256 amount) returns (bool)",
  "function balanceOf(address account) view returns (uint256)"
]);

const MIN_COMMISSION = 500000000000000000n;
const GAS_BUFFER_BPS = 12000n;
const EXTRA_GAS_BUFFER = 20000000000000n;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8"
    }
  });
}

function constantTimeEqual(a, b) {
  if (
    typeof a !== "string" ||
    typeof b !== "string" ||
    a.length !== b.length
  ) return false;

  let diff = 0;

  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }

  return diff === 0;
}

function deriveWallet(xprv, index) {
  if (
    typeof xprv !== "string" ||
    !xprv.startsWith("xprv")
  ) {
    throw new Error("XPRV_SECRET_INVALID");
  }

  if (
    !Number.isSafeInteger(index) ||
    index < 0 ||
    index >= HARDENED
  ) {
    throw new Error("ADDRESS_INDEX_INVALID");
  }

  let accountNode = HDNodeWallet.fromExtendedKey(xprv);

  if (accountNode.depth === 0) {
    accountNode = accountNode
      .deriveChild(44 + HARDENED)
      .deriveChild(60 + HARDENED)
      .deriveChild(0 + HARDENED);
  }

  if (
    accountNode.depth !== 3 ||
    !accountNode.privateKey
  ) {
    throw new Error("XPRV_DEPTH_INVALID");
  }

  return accountNode
    .deriveChild(0)
    .deriveChild(index);
}

function authenticate(request, env) {
  const configuredSecret = env.WITHDRAWAL_WORKER_SECRET;
  const suppliedSecret =
    request.headers.get("authorization") || "";

  return Boolean(
    configuredSecret &&
    constantTimeEqual(
      suppliedSecret,
      `Bearer ${configuredSecret}`
    )
  );
}
async function verifySpotWallet(request, env) {
  if (!authenticate(request, env)) {
    return json({
      ok: false,
      error: "UNAUTHORIZED"
    }, 401);
  }

  let body;

  try {
    body = await request.json();
  } catch {
    return json({
      ok: false,
      error: "INVALID_JSON"
    }, 400);
  }

  const addressIndex = body?.addressIndex;
  const expectedAddress = body?.expectedAddress;

  if (
    !Number.isSafeInteger(addressIndex) ||
    addressIndex < 0 ||
    addressIndex >= HARDENED
  ) {
    return json({
      ok: false,
      error: "ADDRESS_INDEX_INVALID"
    }, 400);
  }

  if (typeof expectedAddress !== "string") {
    return json({
      ok: false,
      error: "EXPECTED_ADDRESS_REQUIRED"
    }, 400);
  }

  if (!env.BNB_ACCOUNT_XPRV) {
    return json({
      ok: false,
      error: "BNB_ACCOUNT_XPRV_NOT_CONFIGURED"
    }, 503);
  }

  try {
    const wallet = deriveWallet(
      env.BNB_ACCOUNT_XPRV,
      addressIndex
    );

    const derivedAddress = getAddress(wallet.address);
    const registeredAddress = getAddress(expectedAddress);

    if (derivedAddress !== registeredAddress) {
      return json({
        ok: false,
        verified: false,
        error: "WALLET_ADDRESS_MISMATCH"
      }, 409);
    }

    return json({
      ok: true,
      verified: true,
      chainId: CHAIN_ID,
      addressIndex,
      walletAddress: derivedAddress,
      readOnly: true,
      transactionsBroadcast: false
    });
  } catch (error) {
    return json({
      ok: false,
      error: String(
        error?.message || "WALLET_VERIFICATION_FAILED"
      ).slice(0, 120)
    }, 400);
  }
}
async function inspectSpotAllowance(request, env) {
  if (!authenticate(request, env)) {
    return json({
      ok: false,
      error: "UNAUTHORIZED"
    }, 401);
  }

  let body;

  try {
    body = await request.json();
  } catch {
    return json({
      ok: false,
      error: "INVALID_JSON"
    }, 400);
  }

  const addressIndex = body?.addressIndex;
  const expectedAddress = body?.expectedAddress;
  const tokenAddressInput = body?.tokenAddress;
  const amountUnitsInput = body?.amountUnits;

  if (
    !Number.isSafeInteger(addressIndex) ||
    addressIndex < 0 ||
    addressIndex >= HARDENED
  ) {
    return json({
      ok: false,
      error: "ADDRESS_INDEX_INVALID"
    }, 400);
  }

  if (
    typeof expectedAddress !== "string" ||
    !/^0x[a-fA-F0-9]{40}$/.test(expectedAddress)
  ) {
    return json({
      ok: false,
      error: "EXPECTED_ADDRESS_INVALID"
    }, 400);
  }

  if (
    typeof tokenAddressInput !== "string" ||
    !/^0x[a-fA-F0-9]{40}$/.test(tokenAddressInput)
  ) {
    return json({
      ok: false,
      error: "TOKEN_ADDRESS_INVALID"
    }, 400);
  }

  if (
    typeof amountUnitsInput !== "string" ||
    !/^[1-9]\d*$/.test(amountUnitsInput)
  ) {
    return json({
      ok: false,
      error: "AMOUNT_UNITS_INVALID"
    }, 400);
  }

  if (!env.BNB_ACCOUNT_XPRV) {
    return json({
      ok: false,
      error: "BNB_ACCOUNT_XPRV_NOT_CONFIGURED"
    }, 503);
  }

  try {
    const wallet = deriveWallet(
      env.BNB_ACCOUNT_XPRV,
      addressIndex
    );

    const walletAddress = getAddress(wallet.address);
    const registeredAddress = getAddress(expectedAddress);

    if (walletAddress !== registeredAddress) {
      return json({
        ok: false,
        error: "WALLET_ADDRESS_MISMATCH"
      }, 409);
    }

    const provider = await getProvider(env);

    const tokenAddress = getAddress(tokenAddressInput);
    const tokenCode = await provider.getCode(tokenAddress);
    const routerCode = await provider.getCode(
      SPOT_V2_ROUTER
    );

    if (!tokenCode || tokenCode === "0x") {
      return json({
        ok: false,
        error: "TOKEN_CONTRACT_NOT_DEPLOYED"
      }, 409);
    }

    if (!routerCode || routerCode === "0x") {
      return json({
        ok: false,
        error: "SPOT_ROUTER_NOT_DEPLOYED"
      }, 409);
    }

    const token = new Contract(
      tokenAddress,
      SPOT_ERC20_ABI,
      provider
    );

    const [
      tokenBalance,
      allowance,
      nativeBalance
    ] = await Promise.all([
      token.balanceOf(walletAddress),
      token.allowance(
        walletAddress,
        SPOT_V2_ROUTER
      ),
      provider.getBalance(walletAddress)
    ]);

    const requiredUnits = BigInt(amountUnitsInput);

    return json({
      ok: true,
      chainId: CHAIN_ID,
      walletAddress,
      tokenAddress,
      routerAddress: SPOT_V2_ROUTER,
      tokenBalanceUnits: tokenBalance.toString(),
      allowanceUnits: allowance.toString(),
      requiredUnits: requiredUnits.toString(),
      sufficientBalance: tokenBalance >= requiredUnits,
      sufficientAllowance: allowance >= requiredUnits,
      nativeBalanceWei: nativeBalance.toString(),
      nativeBalance: formatEther(nativeBalance),
      readOnly: true,
      approvalRequired: allowance < requiredUnits,
      transactionsBroadcast: false
    });
  } catch (error) {
    return json({
      ok: false,
      error: String(
        error?.message ||
        "SPOT_ALLOWANCE_INSPECTION_FAILED"
      ).slice(0, 160)
    }, 502);
  }
}

function expectedCommission(amount) {
  const proportional = amount / 100n;

  return proportional > MIN_COMMISSION
    ? proportional
    : MIN_COMMISSION;
}

async function getProvider(env) {
  const provider = new JsonRpcProvider(
    env.BNB_RPC_URL ||
      "https://bsc-dataseed.binance.org",
    CHAIN_ID,
    { batchMaxCount: 1 }
  );

  const network = await provider.getNetwork();

  if (Number(network.chainId) !== CHAIN_ID) {
    throw new Error("RPC_CHAIN_MISMATCH");
  }

  return provider;
}
async function signAndBroadcastTransaction({
  wallet,
  provider,
  transaction,
  stage,
  onProgress,
  hashField
}) {
  const network = await provider.getNetwork();

  const nonce = transaction.nonce !== undefined
    ? transaction.nonce
    : await wallet.getNonce("pending");

  const rawTransaction = await wallet.signTransaction({
    ...transaction,
    nonce,
    chainId: Number(network.chainId)
  });

  const transactionHash = keccak256(rawTransaction);

  // Enregistrer la transaction signée AVANT sa diffusion.
  await onProgress({
    status: `${stage}_signed`,
    stage,
    [hashField]: transactionHash,
    pendingSignedTransaction: rawTransaction,
    pendingTransactionHash: transactionHash
  });

  const response = await provider.broadcastTransaction(
    rawTransaction
  );

  if (
    response.hash.toLowerCase() !==
    transactionHash.toLowerCase()
  ) {
    throw new Error("SIGNED_TRANSACTION_HASH_MISMATCH");
  }

  await onProgress({
    status: `${stage}_submitted`,
    stage,
    [hashField]: transactionHash,
    pendingSignedTransaction: rawTransaction,
    pendingTransactionHash: transactionHash
  });

  return response;
}

async function gasHealth(env) {
  if (!env.BNB_GAS_TREASURY_PRIVATE_KEY) {
    return json({
      ok: false,
      error: "GAS_TREASURY_KEY_MISSING"
    }, 503);
  }

  try {
    const provider = await getProvider(env);

    const treasury = new Wallet(
      env.BNB_GAS_TREASURY_PRIVATE_KEY,
      provider
    );

    if (
      getAddress(treasury.address) !== TREASURY_ADDRESS
    ) {
      return json({
        ok: false,
        error: "TREASURY_ADDRESS_MISMATCH"
      }, 409);
    }

    const [balance, feeData] = await Promise.all([
      provider.getBalance(treasury.address),
      provider.getFeeData()
    ]);

    return json({
      ok: true,
      mode: "gas-treasury-check",
      chainId: CHAIN_ID,
      treasuryAddress: treasury.address,
      balanceWei: balance.toString(),
      balanceBNB: formatEther(balance),
      gasPriceWei: feeData.gasPrice?.toString() || null
    });
  } catch (error) {
    return json({
      ok: false,
      error: "GAS_TREASURY_CHECK_FAILED",
      detail: String(error?.message || "Unknown error").slice(0, 180)
    }, 502);
  }
}

async function preflightWithdrawal(request, env) {
  if (!authenticate(request, env)) {
    return json({ ok: false, error: "UNAUTHORIZED" }, 401);
  }

  if (!env.BNB_ACCOUNT_XPRV) {
    return json({ ok: false, error: "ACCOUNT_DERIVATION_SECRET_MISSING" }, 503);
  }

  let body;
  try {
    const raw = await request.text();
    if (raw.length > 8192) {
      return json({ ok: false, error: "REQUEST_TOO_LARGE" }, 413);
    }
    body = JSON.parse(raw);
  } catch {
    return json({ ok: false, error: "INVALID_JSON" }, 400);
  }

  let requestId, asset, index, amount, fee;
  let sourceAddress, destinationAddress;

  try {
    requestId = String(body.requestId || "");
    if (!/^[a-zA-Z0-9_-]{16,80}$/.test(requestId)) {
      throw new Error("INVALID_REQUEST_ID");
    }

    asset = String(body.asset || "").toUpperCase();
    if (!TOKENS[asset]) throw new Error("UNSUPPORTED_ASSET");

    index = body.index;
    if (!Number.isSafeInteger(index) || index < 0 || index >= HARDENED) {
      throw new Error("ADDRESS_INDEX_INVALID");
    }

    if (
      !/^[1-9]\d*$/.test(String(body.amountUnits || "")) ||
      !/^[1-9]\d*$/.test(String(body.feeUnits || ""))
    ) {
      throw new Error("INVALID_AMOUNT_UNITS");
    }

    amount = BigInt(body.amountUnits);
    fee = BigInt(body.feeUnits);

    if (amount <= 0n || fee <= 0n || fee >= amount) {
      throw new Error("INVALID_WITHDRAWAL_AMOUNT");
    }

    if (fee !== expectedCommission(amount)) {
      throw new Error("INVALID_COMMISSION");
    }

    sourceAddress = getAddress(body.sourceAddress || "");
    destinationAddress = getAddress(body.destinationAddress || "");

    if (sourceAddress === destinationAddress) {
      throw new Error("DESTINATION_EQUALS_SOURCE");
    }

    if (sourceAddress === TREASURY_ADDRESS) {
      throw new Error("SOURCE_EQUALS_TREASURY");
    }
  } catch (error) {
    return json({
      ok: false,
      status: "preparation_refused",
      error: String(error?.message || "INVALID_REQUEST")
    }, 400);
  }

  try {
    const provider = await getProvider(env);
    const derivedWallet = deriveWallet(env.BNB_ACCOUNT_XPRV, index);

    if (getAddress(derivedWallet.address) !== sourceAddress) {
      return json({
        ok: false,
        status: "preparation_refused",
        requestId,
        error: "SOURCE_ADDRESS_MISMATCH"
      }, 409);
    }

    const tokenAddress = TOKENS[asset];

    if (await provider.getCode(tokenAddress) === "0x") {
      return json({
        ok: false,
        status: "preparation_refused",
        requestId,
        error: "TOKEN_CONTRACT_NOT_FOUND"
      }, 503);
    }

    const balanceData = TOKEN_INTERFACE.encodeFunctionData(
      "balanceOf",
      [sourceAddress]
    );

    const rawBalance = await provider.call({
      to: tokenAddress,
      data: balanceData
    });

    const [tokenBalance] = TOKEN_INTERFACE.decodeFunctionResult(
      "balanceOf",
      rawBalance
    );

    if (tokenBalance < amount) {
      return json({
        ok: false,
        status: "preparation_refused",
        requestId,
        error: "INSUFFICIENT_TOKEN_BALANCE",
        requiredTokenUnits: amount.toString(),
        availableTokenUnits: tokenBalance.toString()
      }, 409);
    }

    const netAmount = amount - fee;

    const netData = TOKEN_INTERFACE.encodeFunctionData(
      "transfer",
      [destinationAddress, netAmount]
    );

    const commissionData = TOKEN_INTERFACE.encodeFunctionData(
      "transfer",
      [TREASURY_ADDRESS, fee]
    );

    const [
      netGasEstimate,
      commissionGasEstimate,
      feeData,
      treasuryBalance
    ] = await Promise.all([
      provider.estimateGas({
        from: sourceAddress,
        to: tokenAddress,
        data: netData
      }),
      provider.estimateGas({
        from: sourceAddress,
        to: tokenAddress,
        data: commissionData
      }),
      provider.getFeeData(),
      provider.getBalance(TREASURY_ADDRESS)
    ]);

    if (!feeData.gasPrice) {
      throw new Error("GAS_PRICE_UNAVAILABLE");
    }

    const gasPrice = feeData.gasPrice;

    const clientGasLimit =
      ((netGasEstimate + commissionGasEstimate) * GAS_BUFFER_BPS) / 10000n;

    const fundingAmount =
      (clientGasLimit * gasPrice) + EXTRA_GAS_BUFFER;

    const requiredTreasuryBalance =
      fundingAmount + (21000n * gasPrice);

    if (treasuryBalance < requiredTreasuryBalance) {
      return json({
        ok: false,
        status: "preparation_refused",
        requestId,
        error: "TREASURY_BNB_BALANCE_INSUFFICIENT",
        requiredBNB: formatEther(requiredTreasuryBalance),
        availableBNB: formatEther(treasuryBalance)
      }, 409);
    }

    return json({
      ok: true,
      status: "preparation_validated",
      requestId,
      chainId: CHAIN_ID,
      asset,
      sourceAddress,
      destinationAddress,
      treasuryAddress: TREASURY_ADDRESS,
      amountUnits: amount.toString(),
      netAmountUnits: netAmount.toString(),
      commissionUnits: fee.toString(),
      tokenBalanceUnits: tokenBalance.toString(),
      estimatedGas: {
        netTransfer: netGasEstimate.toString(),
        commissionTransfer: commissionGasEstimate.toString(),
        gasPriceWei: gasPrice.toString(),
        treasuryFundingBNB: formatEther(fundingAmount),
        treasuryRequiredBNB: formatEther(requiredTreasuryBalance),
        treasuryAvailableBNB: formatEther(treasuryBalance)
      },
      readOnly: true,
      transactionsBroadcast: false
    });
  } catch (error) {
    return json({
      ok: false,
      status: "preparation_refused",
      requestId,
      error: String(
        error?.message || "WITHDRAWAL_PREFLIGHT_FAILED"
      ).slice(0, 180)
    }, 502);
  }
}


async function executeWithdrawal(
  request,
  env,
  onProgress = async () => {}
) {
  if (!authenticate(request, env)) {
    return json({
      ok: false,
      error: "UNAUTHORIZED"
    }, 401);
  }

  if (
    !env.BNB_ACCOUNT_XPRV ||
    !env.BNB_GAS_TREASURY_PRIVATE_KEY
  ) {
    return json({
      ok: false,
      error: "WITHDRAWAL_SIGNING_SECRETS_MISSING"
    }, 503);
  }

  let body;

  try {
    const raw = await request.text();

    if (raw.length > 8192) {
      return json({
        ok: false,
        error: "REQUEST_TOO_LARGE"
      }, 413);
    }

    body = JSON.parse(raw);
  } catch {
    return json({
      ok: false,
      error: "INVALID_JSON"
    }, 400);
  }

  let amount;
  let fee;
  let index;
  let sourceAddress;
  let destinationAddress;
  let asset;
  let requestId;

  try {
    requestId = String(body.requestId || "");

    if (!/^[a-zA-Z0-9_-]{16,80}$/.test(requestId)) {
      throw new Error("INVALID_REQUEST_ID");
    }

    asset = String(body.asset || "").toUpperCase();

    if (!TOKENS[asset]) {
      throw new Error("UNSUPPORTED_ASSET");
    }

    index = body.index;

    if (
      !Number.isSafeInteger(index) ||
      index < 0 ||
      index >= HARDENED
    ) {
      throw new Error("ADDRESS_INDEX_INVALID");
    }

    if (
      !/^[1-9]\d*$/.test(String(body.amountUnits || "")) ||
      !/^[1-9]\d*$/.test(String(body.feeUnits || ""))
    ) {
      throw new Error("INVALID_AMOUNT_UNITS");
    }

    amount = BigInt(body.amountUnits);
    fee = BigInt(body.feeUnits);

    if (
      amount <= 0n ||
      fee <= 0n ||
      fee >= amount
    ) {
      throw new Error("INVALID_WITHDRAWAL_AMOUNT");
    }

    if (fee !== expectedCommission(amount)) {
      throw new Error("INVALID_COMMISSION");
    }

    sourceAddress = getAddress(body.sourceAddress || "");
    destinationAddress = getAddress(
      body.destinationAddress || ""
    );

    if (sourceAddress === destinationAddress) {
      throw new Error("DESTINATION_EQUALS_SOURCE");
    }

    if (sourceAddress === TREASURY_ADDRESS) {
      throw new Error("SOURCE_EQUALS_TREASURY");
    }
  } catch (error) {
    return json({
      ok: false,
      error: String(error?.message || "INVALID_REQUEST")
    }, 400);
  }

  let fundingTxHash = null;
  let netTransferTxHash = null;
  let commissionTxHash = null;

  try {
    const provider = await getProvider(env);

    const clientWallet = deriveWallet(
      env.BNB_ACCOUNT_XPRV,
      index
    ).connect(provider);

    if (
      getAddress(clientWallet.address) !== sourceAddress
    ) {
      return json({
        ok: false,
        error: "SOURCE_ADDRESS_MISMATCH"
      }, 409);
    }

    const treasuryWallet = new Wallet(
      env.BNB_GAS_TREASURY_PRIVATE_KEY,
      provider
    );

    if (
      getAddress(treasuryWallet.address) !== TREASURY_ADDRESS
    ) {
      return json({
        ok: false,
        error: "TREASURY_ADDRESS_MISMATCH"
      }, 409);
    }

    const tokenAddress = TOKENS[asset];

    const tokenCode = await provider.getCode(tokenAddress);

    if (tokenCode === "0x") {
      return json({
        ok: false,
        error: "TOKEN_CONTRACT_NOT_FOUND"
      }, 503);
    }

    const tokenBalanceData =
      TOKEN_INTERFACE.encodeFunctionData(
        "balanceOf",
        [sourceAddress]
      );

    const rawTokenBalance = await provider.call({
      to: tokenAddress,
      data: tokenBalanceData
    });

    const [tokenBalance] =
      TOKEN_INTERFACE.decodeFunctionResult(
        "balanceOf",
        rawTokenBalance
      );

    if (tokenBalance < amount) {
      return json({
        ok: false,
        error: "INSUFFICIENT_TOKEN_BALANCE"
      }, 400);
    }

    const netAmount = amount - fee;

    const netData =
      TOKEN_INTERFACE.encodeFunctionData(
        "transfer",
        [destinationAddress, netAmount]
      );

    const commissionData =
      TOKEN_INTERFACE.encodeFunctionData(
        "transfer",
        [TREASURY_ADDRESS, fee]
      );

    const [netGasEstimate, commissionGasEstimate, feeData] =
      await Promise.all([
        provider.estimateGas({
          from: sourceAddress,
          to: tokenAddress,
          data: netData
        }),
        provider.estimateGas({
          from: sourceAddress,
          to: tokenAddress,
          data: commissionData
        }),
        provider.getFeeData()
      ]);

    if (!feeData.gasPrice) {
      throw new Error("GAS_PRICE_UNAVAILABLE");
    }

    const gasPrice = feeData.gasPrice;

    const clientGasLimit =
      (
        (netGasEstimate + commissionGasEstimate) *
        GAS_BUFFER_BPS
      ) / 10000n;

    const fundingAmount =
      (clientGasLimit * gasPrice) +
      EXTRA_GAS_BUFFER;

    const treasuryGasCost = 21000n * gasPrice;

    const treasuryBalance =
      await provider.getBalance(TREASURY_ADDRESS);

    if (
      treasuryBalance <
      fundingAmount + treasuryGasCost
    ) {
      return json({
        ok: false,
        error: "TREASURY_BNB_BALANCE_INSUFFICIENT",
        requiredBNB: formatEther(
          fundingAmount + treasuryGasCost
        ),
        availableBNB: formatEther(treasuryBalance)
      }, 409);
    }

    // 1. La trésorerie finance le gas du wallet client.
    const fundingTx = await signAndBroadcastTransaction({
  wallet: treasuryWallet,
  provider,
  transaction: {
    to: sourceAddress,
    value: fundingAmount,
    gasLimit: 21000n,
    gasPrice
  },
  stage: "gas_funding",
  onProgress,
  hashField: "fundingTxHash"
});
        fundingTxHash = fundingTx.hash;

    const fundingReceipt = await fundingTx.wait(1);

if (!fundingReceipt || fundingReceipt.status !== 1) {
  return json({
    ok: false,
    stage: "gas_funding",
    fundingTxHash,
    error: "GAS_FUNDING_FAILED"
  }, 502);
}

await onProgress({
  status: "funding_confirmed",
  stage: "gas_funding",
  fundingTxHash,
  fundingBlockNumber: fundingReceipt.blockNumber,
  pendingSignedTransaction: null,
  pendingTransactionHash: null
});

    // 2. Le wallet client envoie le montant net.
    const netTx = await signAndBroadcastTransaction({
  wallet: clientWallet,
  provider,
  transaction: {
    to: tokenAddress,
    data: netData,
    gasLimit: netGasEstimate * GAS_BUFFER_BPS / 10000n,
    gasPrice
  },
  stage: "net_transfer",
  onProgress,
  hashField: "netTransferTxHash"
});
        netTransferTxHash = netTx.hash;

    const netReceipt = await netTx.wait(1);

if (!netReceipt || netReceipt.status !== 1) {
  return json({
    ok: false,
    stage: "net_transfer",
    fundingTxHash,
    netTransferTxHash,
    error: "NET_TRANSFER_FAILED"
  }, 502);
}

await onProgress({
  status: "net_transfer_confirmed",
  stage: "net_transfer",
  fundingTxHash,
  netTransferTxHash,
  netTransferBlockNumber: netReceipt.blockNumber,
  pendingSignedTransaction: null,
  pendingTransactionHash: null
});

    // 3. Le wallet client verse la commission à la même trésorerie.
    const commissionTx = await signAndBroadcastTransaction({
  wallet: clientWallet,
  provider,
  transaction: {
    to: tokenAddress,
    data: commissionData,
    gasLimit: commissionGasEstimate * GAS_BUFFER_BPS / 10000n,
    gasPrice
  },
  stage: "commission_transfer",
  onProgress,
  hashField: "commissionTxHash"
});
        commissionTxHash = commissionTx.hash;

    const commissionReceipt = await commissionTx.wait(1);

if (!commissionReceipt || commissionReceipt.status !== 1) {
  return json({
    ok: false,
    stage: "commission_transfer",
    fundingTxHash,
    netTransferTxHash,
    commissionTxHash,
    error: "COMMISSION_TRANSFER_FAILED"
  }, 502);
}

await onProgress({
  status: "commission_confirmed",
  stage: "commission_transfer",
  fundingTxHash,
  netTransferTxHash,
  commissionTxHash,
  commissionBlockNumber: commissionReceipt.blockNumber,
  pendingSignedTransaction: null,
  pendingTransactionHash: null
});

    return json({
      ok: true,
      requestId,
      chainId: CHAIN_ID,
      asset,
      sourceAddress,
      destinationAddress,
      treasuryAddress: TREASURY_ADDRESS,
      amountUnits: amount.toString(),
      netAmountUnits: netAmount.toString(),
      commissionUnits: fee.toString(),
      fundingTxHash,
      netTransferTxHash,
      commissionTxHash,
      status: "completed"
    });
  } catch (error) {
    return json({
      ok: false,
      requestId,
      stage: commissionTxHash
        ? "commission_submitted"
        : netTransferTxHash
          ? "net_transfer_submitted"
          : fundingTxHash
            ? "gas_funding_submitted"
            : "preparation",
      fundingTxHash,
      netTransferTxHash,
      commissionTxHash,
      error: String(
        error?.message || "WITHDRAWAL_EXECUTION_FAILED"
      ).slice(0, 180)
    }, 502);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (
      request.method === "GET" &&
      url.pathname === "/health"
    ) {
      return json({
        ok: true,
        service: "nova-trade-withdrawal-engine",
        mode: "withdrawal-engine",
        chainId: CHAIN_ID
      });
    }    if (
      request.method === "POST" &&
      url.pathname === "/v1/spot/wallet/verify"
    ) {
      return verifySpotWallet(request, env);
    }
    if (
  request.method === "POST" &&
  url.pathname === "/v1/spot/allowance/inspect"
) {
  return inspectSpotAllowance(request, env);
    }

    if (
      request.method === "POST" &&
      url.pathname === "/v1/gas/health"
    ) {
      if (!authenticate(request, env)) {
        return json({
          ok: false,
          error: "UNAUTHORIZED"
        }, 401);
      }

      return gasHealth(env);
    }
        if (
      request.method === "POST" &&
      url.pathname === "/v1/withdrawals/preflight"
    ) {
      return preflightWithdrawal(request, env);
        }
        if (
      request.method === "POST" &&
      url.pathname === "/v1/admin/wallet-queue/inspect"
    ) {
      if (!authenticate(request, env)) {
        return json({
          ok: false,
          error: "UNAUTHORIZED"
        }, 401);
      }

      let body;

      try {
        body = await request.json();
      } catch {
        return json({
          ok: false,
          error: "INVALID_JSON"
        }, 400);
      }

      let walletAddress;

      try {
        walletAddress = getAddress(
          body?.walletAddress || ""
        ).toLowerCase();
      } catch {
        return json({
          ok: false,
          error: "INVALID_WALLET_ADDRESS"
        }, 400);
      }

      if (
        !env.WALLET_EXECUTION_QUEUE ||
        !env.WITHDRAWAL_STATE
      ) {
        return json({
          ok: false,
          error: "DURABLE_STATE_NOT_CONFIGURED"
        }, 503);
      }

      try {
        const queueId =
          env.WALLET_EXECUTION_QUEUE.idFromName(
            walletAddress
          );

        const queueStub =
          env.WALLET_EXECUTION_QUEUE.get(queueId);

        const queueResponse = await queueStub.fetch(
          "https://wallet-queue.internal/inspect",
          {
            method: "POST",
            headers: {
              "content-type": "application/json"
            },
            body: JSON.stringify({
              action: "inspect"
            })
          }
        );

        const queueResult = await queueResponse.json();

        if (!queueResponse.ok || !queueResult.ok) {
          return json({
            ok: false,
            error: "WALLET_QUEUE_INSPECTION_FAILED"
          }, 502);
        }

        if (!queueResult.found) {
          return json({
            ok: true,
            walletAddress,
            locked: false,
            queue: null,
            execution: null
          });
        }

        const activeRequestId =
          queueResult.active.requestId;

        const stateId =
          env.WITHDRAWAL_STATE.idFromName(
            activeRequestId
          );

        const stateStub =
          env.WITHDRAWAL_STATE.get(stateId);

        const stateResponse = await stateStub.fetch(
          "https://withdrawal-state.internal/inspect",
          {
            method: "POST",
            headers: {
              "content-type": "application/json"
            },
            body: JSON.stringify({
              action: "inspect",
              requestId: activeRequestId
            })
          }
        );

        const executionResult =
          await stateResponse.json();

        if (!stateResponse.ok || !executionResult.ok) {
          return json({
            ok: false,
            walletAddress,
            locked: true,
            queue: queueResult.active,
            error: "EXECUTION_STATE_INSPECTION_FAILED"
          }, 502);
        }

        return json({
          ok: true,
          walletAddress,
          locked: true,
          queue: queueResult.active,
          execution: executionResult
        });
      } catch {
        return json({
          ok: false,
          error: "WALLET_INSPECTION_UNAVAILABLE"
        }, 503);
      }
        }
        if (
      request.method === "POST" &&
      url.pathname === "/v1/spot/state"
    ) {
      if (!authenticate(request, env)) {
        return json({
          ok: false,
          error: "UNAUTHORIZED"
        }, 401);
      }

      let body;

      try {
        body = await request.clone().json();
      } catch {
        return json({
          ok: false,
          error: "INVALID_JSON"
        }, 400);
      }

      const requestId = String(body?.requestId || "");
      const action = String(body?.action || "");

      if (!/^[a-zA-Z0-9_-]{16,80}$/.test(requestId)) {
        return json({
          ok: false,
          error: "INVALID_REQUEST_ID"
        }, 400);
      }

      if (
        ![
          "begin",
          "progress",
          "inspect",
          "finish"
        ].includes(action)
      ) {
        return json({
          ok: false,
          error: "INVALID_SPOT_STATE_ACTION"
        }, 400);
      }

      if (!env.SPOT_EXECUTION_STATE) {
        return json({
          ok: false,
          error: "SPOT_EXECUTION_STATE_NOT_CONFIGURED"
        }, 503);
      }

      try {
        const stateId =
          env.SPOT_EXECUTION_STATE.idFromName(requestId);

        const stateStub =
          env.SPOT_EXECUTION_STATE.get(stateId);

        return stateStub.fetch(
          "https://spot-execution-state.internal/state",
          {
            method: "POST",
            headers: {
              "content-type": "application/json"
            },
            body: JSON.stringify(body)
          }
        );
      } catch {
        return json({
          ok: false,
          error: "SPOT_STATE_UNAVAILABLE"
        }, 503);
      }
        }
    
    if (
      request.method === "POST" &&
      url.pathname === "/v1/spot/wallet-queue"
    ) {
      if (!authenticate(request, env)) {
        return json({
          ok: false,
          error: "UNAUTHORIZED"
        }, 401);
      }

      if (!env.WALLET_EXECUTION_QUEUE) {
        return json({
          ok: false,
          error: "WALLET_EXECUTION_QUEUE_NOT_CONFIGURED"
        }, 503);
      }

      let body;

      try {
        const raw = await request.text();

        if (raw.length > 2048) {
          return json({
            ok: false,
            error: "REQUEST_TOO_LARGE"
          }, 413);
        }

        body = JSON.parse(raw);
      } catch {
        return json({
          ok: false,
          error: "INVALID_JSON"
        }, 400);
      }

      const action = String(body?.action || "");
      const requestId = String(body?.requestId || "");
      let walletAddress;

      if (
        !["acquire", "release", "inspect"].includes(action)
      ) {
        return json({
          ok: false,
          error: "INVALID_QUEUE_ACTION"
        }, 400);
      }

      if (
        action !== "inspect" &&
        !/^[a-zA-Z0-9_-]{16,80}$/.test(requestId)
      ) {
        return json({
          ok: false,
          error: "INVALID_REQUEST_ID"
        }, 400);
      }

      try {
        walletAddress = getAddress(
          body?.walletAddress || ""
        ).toLowerCase();
      } catch {
        return json({
          ok: false,
          error: "INVALID_SOURCE_WALLET"
        }, 400);
      }

      try {
        const queueId =
          env.WALLET_EXECUTION_QUEUE.idFromName(
            walletAddress
          );

        const queueStub =
          env.WALLET_EXECUTION_QUEUE.get(queueId);

        return await queueStub.fetch(
          "https://wallet-queue.internal/lock",
          {
            method: "POST",
            headers: {
              "content-type": "application/json"
            },
            body: JSON.stringify({
              action,
              requestId
            })
          }
        );
      } catch {
        return json({
          ok: false,
          error: "WALLET_QUEUE_UNAVAILABLE"
        }, 503);
      }
    }


    if (
  request.method === "POST" &&
  url.pathname === "/v1/withdrawals/execute"
) {
  if (!authenticate(request, env)) {
    return json({ ok: false, error: "UNAUTHORIZED" }, 401);
  }

  let body;
  try {
    body = await request.clone().json();
  } catch {
    return json({ ok: false, error: "INVALID_JSON" }, 400);
  }

  const requestId = String(body?.requestId || "");

  if (!/^[a-zA-Z0-9_-]{16,80}$/.test(requestId)) {
    return json({ ok: false, error: "INVALID_REQUEST_ID" }, 400);
  }

  if (!env.WITHDRAWAL_STATE) {
    return json({ ok: false, error: "DURABLE_STATE_NOT_CONFIGURED" }, 503);
  }

  const id = env.WITHDRAWAL_STATE.idFromName(requestId);
  const stub = env.WITHDRAWAL_STATE.get(id);

  return stub.fetch("https://withdrawal-state.internal/execute", {
    method: "POST",
    headers: request.headers,
    body: JSON.stringify(body)
  });
    }

    if (
      request.method === "POST" &&
      url.pathname === "/v1/derive/verify"
    ) {
      if (!authenticate(request, env)) {
        return json({
          ok: false,
          error: "UNAUTHORIZED"
        }, 401);
      }

      if (!env.BNB_ACCOUNT_XPRV) {
        return json({
          ok: false,
          error: "WORKER_SECRET_MISSING"
        }, 503);
      }

      let body;

      try {
        body = await request.json();
      } catch {
        return json({
          ok: false,
          error: "INVALID_JSON"
        }, 400);
      }

      try {
        const wallet = deriveWallet(
          env.BNB_ACCOUNT_XPRV,
          body?.index
        );

        const expectedAddress = getAddress(
          body?.expectedAddress || ""
        );

        if (wallet.address !== expectedAddress) {
          return json({
            ok: false,
            verified: false,
            error: "DERIVED_ADDRESS_MISMATCH"
          }, 409);
        }

        return json({
          ok: true,
          verified: true,
          chainId: CHAIN_ID,
          index: body.index,
          derivationPath:
            `m/44'/60'/0'/0/${body.index}`,
          address: wallet.address
        });
      } catch (error) {
        return json({
          ok: false,
          error: String(
            error?.message || "DERIVATION_FAILED"
          )
        }, 400);
      }
    }

    
    return json({
      ok: false,
      error: "NOT_FOUND"
    }, 404);
  },

  async scheduled(controller, env, ctx) {
    ctx.waitUntil((async () => {
      const monitorUrl = env.LIVE_SPOT_MONITOR_URL;
      const monitorSecret = env.LIVE_SPOT_MONITOR_SECRET;

            const monitorConfigStatus = {
        urlPresent: typeof monitorUrl === "string" && monitorUrl.length > 0,
        urlHttps: typeof monitorUrl === "string" && monitorUrl.startsWith("https://"),
        secretPresent: typeof monitorSecret === "string" && monitorSecret.length > 0
      };

      if (
        !monitorConfigStatus.urlPresent ||
        !monitorConfigStatus.urlHttps ||
        !monitorConfigStatus.secretPresent
      ) {
        console.error("LIVE Spot monitor configuration invalid:", monitorConfigStatus);
        return;
      }

      try {
        const response = await fetch(monitorUrl, {
          method: "POST",
          headers: {
            authorization: `Bearer ${monitorSecret}`,
            "content-type": "application/json"
          },
          body: "{}",
          signal: AbortSignal.timeout(45000)
        });

        if (!response.ok) {
          console.error(
            "LIVE Spot monitor HTTP error:",
            response.status,
            (await response.text()).slice(0, 500)
          );
          return;
        }

        const result = await response.json();

        if (
          result?.success !== true ||
          result?.mode !== "read_only_monitor"
        ) {
          console.error("Unexpected LIVE Spot monitor response.");
          return;
        }

        console.log("LIVE Spot monitor completed:", JSON.stringify({
          scannedOrders: result.scannedOrders,
          triggeredOrders: result.triggeredOrders,
          skippedOrders: result.skippedOrders,
          blockNumber: result.blockNumber
        }));
      } catch (error) {
        console.error(
          "LIVE Spot monitor failed:",
          String(error?.message || error).slice(0, 300)
        );
      }
    })());
  }
};

export class WithdrawalState {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  async createPayloadFingerprint(body) {
    const canonicalPayload = {
      requestId: String(body?.requestId || ""),
      asset: String(body?.asset || "").toUpperCase(),
      index: Number(body?.index),
      amountUnits: String(body?.amountUnits || ""),
      feeUnits: String(body?.feeUnits || ""),
      sourceAddress: String(body?.sourceAddress || "").toLowerCase(),
      destinationAddress: String(body?.destinationAddress || "").toLowerCase()
    };

    const encoded = new TextEncoder().encode(
      JSON.stringify(canonicalPayload)
    );

    const digest = await crypto.subtle.digest("SHA-256", encoded);

    return Array.from(new Uint8Array(digest))
      .map(byte => byte.toString(16).padStart(2, "0"))
      .join("");
  }

  async fetch(request) {
    if (request.method !== "POST") {
      return json({ ok: false, error: "NOT_FOUND" }, 404);
    }

    const body = await request.json().catch(() => null);

    if (!body || typeof body !== "object") {
      return json({ ok: false, error: "INVALID_JSON" }, 400);
    }

    const requestId = String(body.requestId || "");

    if (!/^[a-zA-Z0-9_-]{16,80}$/.test(requestId)) {
      return json({ ok: false, error: "INVALID_REQUEST_ID" }, 400);
    }
    
    const action = String(body.action || "");

    if (action === "inspect") {
      return this.state.blockConcurrencyWhile(async () => {
        const saved =
          await this.state.storage.get("execution");

        if (!saved || saved.requestId !== requestId) {
          return json({
            ok: true,
            found: false,
            requestId
          });
        }

        return json({
          ok: true,
          found: true,
          execution: {
            requestId: saved.requestId,
            status: saved.status,
            sourceAddress: saved.sourceAddress || null,
            startedAt: saved.startedAt || null,
            updatedAt: saved.updatedAt || null,
            finishedAt: saved.finishedAt || null,
            walletLockAcquired:
              saved.walletLockAcquired === true,
            walletLockReleased:
              saved.walletLockReleased === true,
            walletLockReleasePending:
              saved.walletLockReleasePending === true,
            fundingTxHash: saved.fundingTxHash || null,
            netTransferTxHash:
              saved.netTransferTxHash || null,
            commissionTxHash:
              saved.commissionTxHash || null,
            pendingTransactionHash:
              saved.pendingTransactionHash || null,
            hasPendingSignedTransaction:
              Boolean(saved.pendingSignedTransaction)
          }
        });
      });
    }


    let payloadHash;

    try {
      payloadHash = await this.createPayloadFingerprint(body);
    } catch {
      return json({ ok: false, error: "FINGERPRINT_FAILED" }, 500);
    }

    return this.state.blockConcurrencyWhile(async () => {
      const saved = await this.state.storage.get("execution");

      if (saved) {
        if (!saved.payloadHash) {
          return json({
            ok: false,
            requestId,
            error: "REQUEST_ID_ALREADY_USED_LEGACY_STATE",
            status: "reconciliation_required"
          }, 409);
        }

        if (saved.payloadHash !== payloadHash) {
          return json({
            ok: false,
            requestId,
            error: "REQUEST_ID_PAYLOAD_MISMATCH"
          }, 409);
        }

        
        if (
          saved.status === "completed" ||
          saved.status === "failed"
        ) {
          return new Response(saved.body, {
            status: saved.httpStatus,
            headers: {
              "content-type": "application/json"
            }
          });
        }

        return json({
          ok: false,
          requestId,
          status: "reconciliation_required",
          error: "REQUEST_ALREADY_STARTED_NO_AUTOMATIC_RETRY"
        }, 409);
      }

      if (!this.env.WALLET_EXECUTION_QUEUE) {
        return json({
          ok: false,
          requestId,
          error: "WALLET_EXECUTION_QUEUE_NOT_CONFIGURED"
        }, 503);
      }


      let walletAddress;

      try {
        walletAddress = getAddress(
          body.sourceAddress || ""
        ).toLowerCase();
      } catch {
        return json({
          ok: false,
          requestId,
          error: "INVALID_SOURCE_WALLET"
        }, 400);
      }

      const queueId =
        this.env.WALLET_EXECUTION_QUEUE.idFromName(
          walletAddress
        );

      const queueStub =
        this.env.WALLET_EXECUTION_QUEUE.get(queueId);

      let acquireResponse;
      let acquireResult;

      try {
        acquireResponse = await queueStub.fetch(
          "https://wallet-queue.internal/lock",
          {
            method: "POST",
            headers: {
              "content-type": "application/json"
            },
            body: JSON.stringify({
              action: "acquire",
              requestId
            })
          }
        );

        acquireResult = await acquireResponse.json();
      } catch {
        return json({
          ok: false,
          requestId,
          error: "WALLET_QUEUE_UNAVAILABLE"
        }, 503);
      }

      if (
        !acquireResponse.ok ||
        acquireResult?.acquired !== true
      ) {
        return json({
          ok: false,
          requestId,
          status: acquireResult?.status || "wallet_busy",
          error: acquireResult?.error ||
            "WALLET_EXECUTION_LOCK_FAILED"
        }, acquireResponse.status || 503);
      }

            try {
        await this.state.storage.put("execution", {
          requestId,
          payloadHash,
          sourceAddress: walletAddress,
          status: "started",
          walletLockAcquired: true,
          startedAt: new Date().toISOString()
        });
      } catch {
        try {
          await queueStub.fetch(
            "https://wallet-queue.internal/release",
            {
              method: "POST",
              headers: {
                "content-type": "application/json"
              },
              body: JSON.stringify({
                action: "release",
                requestId
              })
            }
          );
        } catch {
          // Le verrou reste conservé si sa libération est incertaine.
        }

        return json({
          ok: false,
          requestId,
          error: "EXECUTION_STATE_PERSISTENCE_FAILED"
        }, 503);
            }

      let response;

      try {
        const internalRequest = new Request(
          "https://withdrawal-engine.internal/v1/withdrawals/execute",
          {
            method: "POST",
            headers: request.headers,
            body: JSON.stringify(body)
          }
        );

        response = await executeWithdrawal(
  internalRequest,
  this.env,
  async (progress) => {
    const current = await this.state.storage.get("execution");

    await this.state.storage.put("execution", {
      ...current,
      ...progress,
      updatedAt: new Date().toISOString()
    });
  }
);
      } catch (error) {
        response = json({
          ok: false,
          requestId,
          status: "reconciliation_required",
          error: String(
            error?.message || "EXECUTION_INTERRUPTED"
          )
        }, 502);
      }

      const responseBody = await response.text();

      let finalStatus = response.ok ? "completed" : "failed";

      let parsedBody = null;

      try {
        parsedBody = JSON.parse(responseBody);
      } catch {
        // Le corps reste conservé même s'il n'est pas du JSON valide.
      }

      if (parsedBody?.status === "reconciliation_required") {
        finalStatus = "reconciliation_required";
      }

      const latestExecution =
        await this.state.storage.get("execution");

      const hasPreviousTransaction = Boolean(
        latestExecution?.fundingTxHash ||
        latestExecution?.netTransferTxHash ||
        latestExecution?.commissionTxHash
      );

      const hasPendingSignedTransaction = Boolean(
        latestExecution?.pendingSignedTransaction
      );

      if (
        hasPendingSignedTransaction ||
        (!response.ok && hasPreviousTransaction)
      ) {
        finalStatus = "reconciliation_required";
      }

      await this.state.storage.put("execution", {
        ...latestExecution,
        requestId,
        payloadHash,
        status: finalStatus,
        httpStatus: response.status,
        body: responseBody,
        finishedAt: new Date().toISOString()
      });

      if (
        finalStatus === "completed" ||
        finalStatus === "failed"
      ) {
        let lockReleased = false;

        try {
          const releaseResponse = await queueStub.fetch(
            "https://wallet-queue.internal/release",
            {
              method: "POST",
              headers: {
                "content-type": "application/json"
              },
              body: JSON.stringify({
                action: "release",
                requestId
              })
            }
          );

          const releaseResult =
            await releaseResponse.json();

          lockReleased =
            releaseResponse.ok &&
            releaseResult?.released === true;
        } catch {
          lockReleased = false;
        }

        const savedAfterRelease =
          await this.state.storage.get("execution");

        await this.state.storage.put("execution", {
          ...savedAfterRelease,
          walletLockReleased: lockReleased,
          walletLockReleasePending: !lockReleased,
          walletLockReleasedAt: lockReleased
            ? new Date().toISOString()
            : null
        });
      }

      return new Response(responseBody, {
        status: response.status,
        headers: {
          "content-type": "application/json"
        }
      });
    });
  }
}
export class WalletExecutionQueue {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  async fetch(request) {
    if (request.method !== "POST") {
      return json({
        ok: false,
        error: "METHOD_NOT_ALLOWED"
      }, 405);
    }

    let body;

    try {
      body = await request.json();
    } catch {
      return json({
        ok: false,
        error: "INVALID_JSON"
      }, 400);
    }

    const action = String(body?.action || "");
        if (action === "inspect") {
      return this.state.blockConcurrencyWhile(async () => {
        const current =
          await this.state.storage.get("active");

        return json({
          ok: true,
          found: Boolean(current),
          active: current
            ? {
                requestId: current.requestId,
                acquiredAt: current.acquiredAt
              }
            : null
        });
      });
        }
    const requestId = String(body?.requestId || "");

    if (!/^[a-zA-Z0-9_-]{16,80}$/.test(requestId)) {
      return json({
        ok: false,
        error: "INVALID_REQUEST_ID"
      }, 400);
    }

    if (action === "acquire") {
      return this.state.blockConcurrencyWhile(async () => {
        const current = await this.state.storage.get("active");

        if (current) {
          if (current.requestId === requestId) {
            return json({
              ok: true,
              acquired: true,
              alreadyOwned: true,
              requestId
            });
          }

          return json({
            ok: false,
            acquired: false,
            status: "wallet_busy",
            error: "WALLET_EXECUTION_ALREADY_IN_PROGRESS",
            activeRequestId: current.requestId,
            activeSince: current.acquiredAt
          }, 409);
        }

        const lock = {
          requestId,
          acquiredAt: new Date().toISOString()
        };

        await this.state.storage.put("active", lock);

        return json({
          ok: true,
          acquired: true,
          requestId,
          acquiredAt: lock.acquiredAt
        });
      });
    }

    if (action === "release") {
      return this.state.blockConcurrencyWhile(async () => {
        const current = await this.state.storage.get("active");

        if (!current) {
          return json({
            ok: true,
            released: true,
            alreadyReleased: true,
            requestId
          });
        }

        if (current.requestId !== requestId) {
          return json({
            ok: false,
            released: false,
            error: "WALLET_LOCK_OWNER_MISMATCH",
            activeRequestId: current.requestId
          }, 409);
        }

        await this.state.storage.delete("active");

        return json({
          ok: true,
          released: true,
          requestId
        });
      });
    }

    return json({
      ok: false,
      error: "INVALID_QUEUE_ACTION"
    }, 400);
  }
}
export class SpotExecutionState {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  async fetch(request) {
    if (request.method !== "POST") {
      return json({
        ok: false,
        error: "METHOD_NOT_ALLOWED"
      }, 405);
    }

    let body;

    try {
      body = await request.json();
    } catch {
      return json({
        ok: false,
        error: "INVALID_JSON"
      }, 400);
    }

    const action = String(body?.action || "");
    const requestId = String(body?.requestId || "");

    if (!/^[a-zA-Z0-9_-]{16,80}$/.test(requestId)) {
      return json({
        ok: false,
        error: "INVALID_REQUEST_ID"
      }, 400);
    }

    if (action === "inspect") {
      return this.state.blockConcurrencyWhile(async () => {
        const saved = await this.state.storage.get("execution");

        if (!saved || saved.requestId !== requestId) {
          return json({
            ok: true,
            found: false,
            requestId
          });
        }

        return json({
          ok: true,
          found: true,
          execution: {
            requestId: saved.requestId,
            status: saved.status,
            marketId: saved.marketId,
            side: saved.side,
            sourceAddress: saved.sourceAddress,
            startedAt: saved.startedAt,
            updatedAt: saved.updatedAt,
            finishedAt: saved.finishedAt,
            fundingTxHash: saved.fundingTxHash || null,
approvalTxHash: saved.approvalTxHash || null,
swapTxHash: saved.swapTxHash || null,
            pendingTransactionHash:
              saved.pendingTransactionHash || null,
            hasPendingSignedTransaction:
              Boolean(saved.pendingSignedTransaction)
          }
        });
      });
    }

    if (action === "begin") {
      const payloadHash = String(body?.payloadHash || "");

      if (!/^[a-f0-9]{64}$/i.test(payloadHash)) {
        return json({
          ok: false,
          error: "INVALID_PAYLOAD_HASH"
        }, 400);
      }

      let sourceAddress;

      try {
        sourceAddress = getAddress(
          body?.sourceAddress || ""
        ).toLowerCase();
      } catch {
        return json({
          ok: false,
          error: "INVALID_SOURCE_WALLET"
        }, 400);
      }

      const marketId = String(body?.marketId || "");
      const side = String(body?.side || "");

      if (
        !/^[A-Z0-9]+_USDT$/.test(marketId) ||
        !["buy", "sell"].includes(side)
      ) {
        return json({
          ok: false,
          error: "INVALID_SPOT_ORDER"
        }, 400);
      }

      return this.state.blockConcurrencyWhile(async () => {
        const saved = await this.state.storage.get("execution");

        if (saved) {
          if (saved.requestId !== requestId) {
            return json({
              ok: false,
              error: "SPOT_STATE_ALREADY_OCCUPIED"
            }, 409);
          }

          if (saved.payloadHash !== payloadHash) {
            return json({
              ok: false,
              error: "REQUEST_ID_PAYLOAD_MISMATCH"
            }, 409);
          }

          return json({
            ok: true,
            alreadyStarted: true,
            execution: {
              requestId: saved.requestId,
              status: saved.status,
              startedAt: saved.startedAt
            }
          });
        }

        const now = new Date().toISOString();

        const execution = {
          requestId,
          payloadHash: payloadHash.toLowerCase(),
          sourceAddress,
          marketId,
          side,
          status: "started",
          fundingTxHash: null,
approvalTxHash: null,
swapTxHash: null,
          pendingSignedTransaction: null,
          pendingTransactionHash: null,
          startedAt: now,
          updatedAt: now,
          finishedAt: null
        };

        await this.state.storage.put("execution", execution);

        return json({
          ok: true,
          alreadyStarted: false,
          execution: {
            requestId,
            status: execution.status,
            startedAt: now
          }
        });
      });
    }

    if (action === "progress") {
      return this.state.blockConcurrencyWhile(async () => {
        const saved = await this.state.storage.get("execution");

        if (!saved || saved.requestId !== requestId) {
          return json({
            ok: false,
            error: "SPOT_EXECUTION_NOT_FOUND"
          }, 404);
        }

        if (
          ["completed", "failed"].includes(saved.status)
        ) {
          return json({
            ok: false,
            error: "SPOT_EXECUTION_ALREADY_TERMINAL"
          }, 409);
        }

        const allowedFields = [
  "status",
  "stage",
  "fundingTxHash",
  "approvalTxHash",
  "swapTxHash",
  "pendingSignedTransaction",
  "pendingTransactionHash"
];

        const update = {};

        for (const field of allowedFields) {
          if (Object.prototype.hasOwnProperty.call(body, field)) {
            update[field] = body[field];
          }
        }

        const allowedStatuses = [
  "started",
  "gas_funding_signed",
  "gas_funding_submitted",
  "approval_signed",
  "approval_submitted",
  "swap_signed",
  "swap_submitted",
  "reconciliation_required"
];

        if (
          update.status !== undefined &&
          !allowedStatuses.includes(update.status)
        ) {
          return json({
            ok: false,
            error: "INVALID_SPOT_EXECUTION_STATUS"
          }, 400);
        }

        const updated = {
          ...saved,
          ...update,
          updatedAt: new Date().toISOString()
        };

        await this.state.storage.put("execution", updated);

        return json({
          ok: true,
          requestId,
          status: updated.status
        });
      });
    }

    if (action === "finish") {
      const finalStatus = String(body?.status || "");

      if (
        !["completed", "failed", "reconciliation_required"].includes(
          finalStatus
        )
      ) {
        return json({
          ok: false,
          error: "INVALID_FINAL_STATUS"
        }, 400);
      }

      return this.state.blockConcurrencyWhile(async () => {
        const saved = await this.state.storage.get("execution");

        if (!saved || saved.requestId !== requestId) {
          return json({
            ok: false,
            error: "SPOT_EXECUTION_NOT_FOUND"
          }, 404);
        }

        if (
          saved.status === "completed" ||
          saved.status === "failed"
        ) {
          return json({
            ok: false,
            error: "SPOT_EXECUTION_ALREADY_TERMINAL"
          }, 409);
        }

        const hasTransactionEvidence = Boolean(
  saved.fundingTxHash ||
  saved.approvalTxHash ||
  saved.swapTxHash ||
  saved.pendingSignedTransaction ||
  saved.pendingTransactionHash
);

        if (
          finalStatus === "failed" &&
          hasTransactionEvidence
        ) {
          return json({
            ok: false,
            error: "TRANSACTION_RECONCILIATION_REQUIRED",
            status: "reconciliation_required"
          }, 409);
        }

        const now = new Date().toISOString();

        await this.state.storage.put("execution", {
          ...saved,
          status: finalStatus,
          updatedAt: now,
          finishedAt: now
        });

        return json({
          ok: true,
          requestId,
          status: finalStatus
        });
      });
    }

    return json({
      ok: false,
      error: "INVALID_SPOT_STATE_ACTION"
    }, 400);
  }
}

