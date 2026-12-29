
import { adminAuth, adminDb } from "@/lib/firebase-admin";
import { FieldValue } from "firebase-admin/firestore";
import { deriveBnbDepositAddress } from "@/lib/bnb-deposit-address";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function authenticate(request) {
  const authorization = request.headers.get("authorization");

  if (!authorization?.startsWith("Bearer ")) {
    throw new Error("UNAUTHORIZED");
  }

  return adminAuth.verifyIdToken(authorization.slice(7));
}

export async function POST(request) {
  try {
    const decoded = await authenticate(request);
    const accountXpub = process.env.BNB_ACCOUNT_XPUB;

    if (!accountXpub) {
      return Response.json(
        {
          success: false,
          message: "Configuration des adresses BNB manquante sur le serveur.",
        },
        { status: 503 }
      );
    }

    const accountRef = adminDb
      .collection("liveAccounts")
      .doc(decoded.uid);

    const counterRef = adminDb
      .collection("systemCounters")
      .doc("bnbDepositAddress");

    const result = await adminDb.runTransaction(async (transaction) => {
      const [accountSnapshot, counterSnapshot] = await Promise.all([
        transaction.get(accountRef),
        transaction.get(counterRef),
      ]);

      const account = accountSnapshot.exists
        ? accountSnapshot.data()
        : {};

      // Une adresse déjà attribuée reste toujours la même.
      if (account.depositAddress) {
        return {
          address: account.depositAddress,
          index: account.depositAddressIndex,
          created: false,
        };
      }

      // Un compteur central garantit une adresse différente
      // pour chaque utilisateur.
      const index = counterSnapshot.exists
        ? Number(counterSnapshot.data().nextIndex || 0)
        : 0;

      if (!Number.isSafeInteger(index) || index < 0) {
        throw new Error("INVALID_ADDRESS_COUNTER");
      }

      const address = deriveBnbDepositAddress(accountXpub, index);

      transaction.set(
        accountRef,
        {
          ownerUid: decoded.uid,
          accountType: "live",
          network: "BNB Smart Chain Mainnet",
          chainId: 56,
          networkStandard: "BEP-20",
          acceptedAssets: ["USDT", "USDC"],
          depositAddress: address,
          depositAddressIndex: index,
          depositAddressCreatedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      transaction.set(counterRef, {
        nextIndex: index + 1,
        updatedAt: FieldValue.serverTimestamp(),
      });

      return {
        address,
        index,
        created: true,
      };
    });

    return Response.json({
      success: true,
      network: "BNB Smart Chain",
      chainId: 56,
      standard: "BEP-20",
      acceptedAssets: ["USDT", "USDC"],
      address: result.address,
      addressIndex: result.index,
      created: result.created,
    });
  } catch (error) {
    if (error.message === "UNAUTHORIZED") {
      return Response.json(
        { success: false, message: "Connexion requise." },
        { status: 401 }
      );
    }

    console.error("Erreur attribution adresse BNB :", error);

    return Response.json(
      {
        success: false,
        message: "Impossible de générer l'adresse de dépôt.",
      },
      { status: 500 }
    );
  }
}
