
import { adminAuth, adminDb } from "@/lib/firebase-admin";
import { FieldValue } from "firebase-admin/firestore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function authenticate(request) {
  const authorization = request.headers.get("authorization");

  if (!authorization?.startsWith("Bearer ")) {
    throw new Error("UNAUTHORIZED");
  }

  return adminAuth.verifyIdToken(authorization.slice(7));
}

export async function GET(request) {
  try {
    const decoded = await authenticate(request);
    const accountRef = adminDb.collection("liveAccounts").doc(decoded.uid);

    await adminDb.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(accountRef);

      if (!snapshot.exists) {
        transaction.set(accountRef, {
          ownerUid: decoded.uid,
          accountType: "live",
          status: "setup",
          environment: "sandbox",
          baseCurrency: "USD",
          network: "BNB Smart Chain Mainnet",
          networkStandard: "BEP-20",
          acceptedAssets: ["USDT", "USDC"],
          balances: {
            USDT: 0,
            USDC: 0,
          },
          provider: null,
          providerAccountId: null,
          permissions: {
  trading: false,
  deposits: true,
  withdrawals: false,
},
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        return;
      }

      const account = snapshot.data();
      const updates = {};
      // Autoriser automatiquement les dépôts pour chaque compte Live.
if (account.permissions?.deposits !== true) {
  updates["permissions.deposits"] = true;
}

      // Ajouter les champs manquants sans écraser les soldes existants.
      if (account.balances?.USDT === undefined) {
        updates["balances.USDT"] = 0;
      }

      if (account.balances?.USDC === undefined) {
        updates["balances.USDC"] = 0;
      }

      if (!account.network) {
        updates.network = "BNB Smart Chain Mainnet";
      }

      if (!account.networkStandard) {
        updates.networkStandard = "BEP-20";
      }

      if (!Array.isArray(account.acceptedAssets)) {
        updates.acceptedAssets = ["USDT", "USDC"];
      }

      if (Object.keys(updates).length > 0) {
        updates.updatedAt = FieldValue.serverTimestamp();
        transaction.update(accountRef, updates);
      }
    });

    const snapshot = await accountRef.get();
    const account = snapshot.data();

    const usdt = Number.isFinite(account.balances?.USDT)
      ? account.balances.USDT
      : 0;

    const usdc = Number.isFinite(account.balances?.USDC)
      ? account.balances.USDC
      : 0;

    return Response.json({
      success: true,
      account: {
        accountType: account.accountType,
        status: account.status,
        environment: account.environment,
        baseCurrency: account.baseCurrency,
        network: account.network,
        networkStandard: account.networkStandard,
        acceptedAssets: account.acceptedAssets,
        balances: {
          USDT: usdt,
          USDC: usdc,
          totalEstimatedUSD: usdt + usdc,
        },
        provider: account.provider ?? null,
        permissions: account.permissions ?? {
          trading: false,
          deposits: false,
          withdrawals: false,
        },
        createdAt: account.createdAt?.toDate?.()?.toISOString() ?? null,
        updatedAt: account.updatedAt?.toDate?.()?.toISOString() ?? null,
      },
    });
  } catch (error) {
    if (error.message === "UNAUTHORIZED") {
      return Response.json(
        { success: false, message: "Connexion requise." },
        { status: 401 }
      );
    }

    console.error("Erreur chargement Live Account :", error);

    return Response.json(
      { success: false, message: "Impossible de charger le compte Live." },
      { status: 500 }
    );
  }
}

