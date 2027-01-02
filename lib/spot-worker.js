
import "server-only";

const ALLOWED_ACTIONS = [
  "begin",
  "progress",
  "inspect",
  "finish",
];

export async function callSpotExecutionState({
  requestId,
  action,
  ...payload
}) {
  if (
    typeof requestId !== "string" ||
    !/^[a-zA-Z0-9_-]{16,80}$/.test(requestId)
  ) {
    throw new Error("INVALID_REQUEST_ID");
  }

  if (!ALLOWED_ACTIONS.includes(action)) {
    throw new Error("INVALID_SPOT_STATE_ACTION");
  }

  const workerUrl = process.env.WITHDRAWAL_WORKER_URL;
  const workerSecret = process.env.WITHDRAWAL_WORKER_SECRET;

  if (!workerUrl || !workerSecret) {
    throw new Error("WORKER_CONFIGURATION_MISSING");
  }

  const endpoint =
    `${workerUrl.replace(/\/+$/, "")}/v1/spot/state`;

  let response;

  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${workerSecret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        ...payload,
        requestId,
        action,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(30000),
    });
  } catch {
    throw new Error("SPOT_WORKER_RESPONSE_UNCONFIRMED");
  }

  const result = await response.json().catch(() => null);

  if (!response.ok || result?.ok !== true) {
    const error = new Error(
      result?.error || "SPOT_WORKER_REQUEST_FAILED"
    );

    error.status = response.status;
    throw error;
  }

  return result;
}

const ALLOWED_QUEUE_ACTIONS = [
  "acquire",
  "release",
  "inspect",
];

export async function callSpotWalletQueue({
  walletAddress,
  requestId,
  action,
}) {
  if (!ALLOWED_QUEUE_ACTIONS.includes(action)) {
    throw new Error("INVALID_QUEUE_ACTION");
  }

  if (
    typeof walletAddress !== "string" ||
    !/^0x[a-fA-F0-9]{40}$/.test(walletAddress)
  ) {
    throw new Error("INVALID_SOURCE_WALLET");
  }

  if (
    action !== "inspect" &&
    (
      typeof requestId !== "string" ||
      !/^[a-zA-Z0-9_-]{16,80}$/.test(requestId)
    )
  ) {
    throw new Error("INVALID_REQUEST_ID");
  }

  const workerUrl = process.env.WITHDRAWAL_WORKER_URL;
  const workerSecret = process.env.WITHDRAWAL_WORKER_SECRET;

  if (!workerUrl || !workerSecret) {
    throw new Error("WORKER_CONFIGURATION_MISSING");
  }

  const endpoint =
    `${workerUrl.replace(/\/+$/, "")}/v1/spot/wallet-queue`;

  let response;

  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${workerSecret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        walletAddress,
        requestId: requestId || "",
        action,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(30000),
    });
  } catch {
    throw new Error("SPOT_QUEUE_RESPONSE_UNCONFIRMED");
  }

  const result = await response.json().catch(() => null);

  if (!response.ok || result?.ok !== true) {
    const error = new Error(
      result?.error || "SPOT_QUEUE_REQUEST_FAILED"
    );

    error.status = response.status;
    throw error;
  }

  return result;
}

export async function callSpotAllowanceInspection({
  addressIndex,
  expectedAddress,
  tokenAddress,
  amountUnits,
}) {
  if (
    !Number.isSafeInteger(addressIndex) ||
    addressIndex < 0 ||
    addressIndex >= 0x80000000
  ) {
    throw new Error("INVALID_ADDRESS_INDEX");
  }

  if (
    typeof expectedAddress !== "string" ||
    !/^0x[a-fA-F0-9]{40}$/.test(expectedAddress)
  ) {
    throw new Error("INVALID_EXPECTED_ADDRESS");
  }

  if (
    typeof tokenAddress !== "string" ||
    !/^0x[a-fA-F0-9]{40}$/.test(tokenAddress)
  ) {
    throw new Error("INVALID_TOKEN_ADDRESS");
  }

  if (
    typeof amountUnits !== "string" ||
    !/^[1-9]\d*$/.test(amountUnits)
  ) {
    throw new Error("INVALID_AMOUNT_UNITS");
  }

  const workerUrl = process.env.WITHDRAWAL_WORKER_URL;
  const workerSecret = process.env.WITHDRAWAL_WORKER_SECRET;

  if (!workerUrl || !workerSecret) {
    throw new Error("WORKER_CONFIGURATION_MISSING");
  }

  let response;

  try {
    response = await fetch(
      `${workerUrl.replace(/\/+$/, "")}/v1/spot/allowance/inspect`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${workerSecret}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          addressIndex,
          expectedAddress,
          tokenAddress,
          amountUnits,
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(30000),
      }
    );
  } catch {
    throw new Error("SPOT_ALLOWANCE_RESPONSE_UNCONFIRMED");
  }

  const result = await response.json().catch(() => null);

  if (
    !response.ok ||
    result?.ok !== true ||
    result?.readOnly !== true ||
    result?.transactionsBroadcast !== false
  ) {
    const error = new Error(
      result?.error || "SPOT_ALLOWANCE_INSPECTION_FAILED"
    );

    error.status = response.status;
    throw error;
  }

  return result;
}


