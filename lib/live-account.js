
import { auth } from "@/lib/firebase";

async function readResponse(response) {
  let data;

  try {
    data = await response.json();
  } catch {
    throw new Error("Réponse du serveur invalide.");
  }

  if (!response.ok || !data.success) {
    throw new Error(
      data.message || "Impossible de charger le compte Live."
    );
  }

  return data;
}

async function getAuthenticatedToken() {
  const user = auth.currentUser;

  if (!user) {
    throw new Error("Veuillez vous connecter.");
  }

  return user.getIdToken();
}

export async function getLiveAccountState() {
  const token = await getAuthenticatedToken();

  const response = await fetch("/api/live-account", {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`,
    },
    cache: "no-store",
  });

  return readResponse(response);
}

export async function getBnbDepositAddress() {
  const token = await getAuthenticatedToken();

  const response = await fetch(
    "/api/live-account/deposit-address",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
      },
      cache: "no-store",
    }
  );

  return readResponse(response);
}

export async function getLiveAccountDeposits() {
  const token = await getAuthenticatedToken();

  const response = await fetch(
    "/api/live-account/deposits",
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
      },
      cache: "no-store",
    }
  );

  return readResponse(response);
}

export async function createLiveAccountWithdrawal({
  asset,
  amount,
  destinationAddress,
  requestId,
}) {
  const token = await getAuthenticatedToken();

  const response = await fetch("/api/live-account/withdrawals", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      asset,
      amount,
      destinationAddress,
      requestId,
    }),
    cache: "no-store",
  });

  return readResponse(response);
}

export async function getLiveAccountWithdrawals() {
  const token = await getAuthenticatedToken();

  const response = await fetch("/api/live-account/withdrawals", {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`,
    },
    cache: "no-store",
  });

  return readResponse(response);
}

