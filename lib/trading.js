import { auth } from "@/lib/firebase";

export async function getDemoTradingState() {
  const user = auth.currentUser;

  if (!user) {
    throw new Error("Veuillez vous connecter.");
  }

  const token = await user.getIdToken();

  const response = await fetch("/api/trading", {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`,
    },
    cache: "no-store",
  });

  const data = await response.json();

  if (!response.ok || !data.success) {
    throw new Error(data.message || "Impossible de charger le compte démo.");
  }

  return data;
}

export async function placeDemoOrder({ side, symbol, quantity }) {
  const user = auth.currentUser;

  if (!user) {
    throw new Error("Veuillez vous connecter.");
  }

  const token = await user.getIdToken();
  const idempotencyKey = crypto.randomUUID();

  const response = await fetch("/api/trading", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({
      side,
      symbol,
      quantity,
    }),
  });

  const data = await response.json();

  if (!response.ok || !data.success) {
    throw new Error(data.message || "Impossible d'exécuter l'ordre.");
  }

  return data;
}
