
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

// Crée uniquement la structure du compte Live.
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
          provider: null,
          providerAccountId: null,
          permissions: {
            trading: false,
            deposits: false,
            withdrawals: false,
          },
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
    });

    const snapshot = await accountRef.get();
    const account = snapshot.data();

    return Response.json({
      success: true,
      account: {
        accountType: account.accountType,
        status: account.status,
        environment: account.environment,
        baseCurrency: account.baseCurrency,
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
