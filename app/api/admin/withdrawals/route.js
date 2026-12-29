
import { adminAuth, adminDb } from "@/lib/firebase-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request) {
  try {
    const authorization = request.headers.get("authorization");

    if (!authorization?.startsWith("Bearer ")) {
      return Response.json(
        { success: false, message: "Connexion requise." },
        { status: 401 }
      );
    }

    const decoded = await adminAuth.verifyIdToken(
      authorization.slice(7)
    );

    if (decoded.admin !== true) {
      return Response.json(
        { success: false, message: "Accès administrateur requis." },
        { status: 403 }
      );
    }

    const snapshot = await adminDb
      .collectionGroup("withdrawals")
      .where("status", "in", ["pending_review", "approved"])
      .limit(100)
      .get();

    const withdrawals = snapshot.docs.map((doc) => {
      const data = doc.data();

      return {
        id: doc.id,
        uid: doc.ref.parent.parent.id,
        asset: data.asset,
        amount: data.amount,
        feeAmount: data.feeAmount,
        netAmount: data.netAmount,
        amountUnits: data.amountUnits,
        feeUnits: data.feeUnits,
        destinationAddress: data.destinationAddress,
        sourceAddress: data.sourceAddress ?? null,
        sourceAddressIndex: data.sourceAddressIndex,
        chainId: data.chainId,
        network: data.network,
        status: data.status,
        execution: data.execution ?? null,
        createdAt:
          data.createdAt?.toDate?.()?.toISOString() ?? null,
      };
    });

    withdrawals.sort((a, b) => {
      return (b.createdAt || "").localeCompare(a.createdAt || "");
    });

    return Response.json({
      success: true,
      withdrawals,
      count: withdrawals.length,
    });
  } catch (error) {
    console.error("Erreur chargement administration :", error);

    return Response.json(
      {
        success: false,
        message: "Impossible de charger les demandes.",
      },
      { status: 500 }
    );
  }
}
