
import { adminAuth, adminDb } from "@/lib/firebase-admin";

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

    const depositsRef = adminDb
      .collection("liveAccounts")
      .doc(decoded.uid)
      .collection("deposits");

    const snapshot = await depositsRef
      .orderBy("createdAt", "desc")
      .limit(50)
      .get();

    const deposits = snapshot.docs.map((doc) => {
      const data = doc.data();

      return {
        id: doc.id,
        asset: data.asset,
        amount: data.amount,
        network: data.network,
        status: data.status,
        transactionHash: data.transactionHash,
blockNumber: data.blockNumber,
confirmations: data.confirmations,
createdAt:
          data.createdAt?.toDate?.()?.toISOString() ?? null,
      };
    });

    return Response.json({
      success: true,
      deposits,
      count: deposits.length,
    });
  } catch (error) {
    if (error.message === "UNAUTHORIZED") {
      return Response.json(
        { success: false, message: "Connexion requise." },
        { status: 401 }
      );
    }

    console.error("Erreur historique des dépôts :", error);

    return Response.json(
      {
        success: false,
        message: "Impossible de charger l'historique des dépôts.",
      },
      { status: 500 }
    );
  }
}
