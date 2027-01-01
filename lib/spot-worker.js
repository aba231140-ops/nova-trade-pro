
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
