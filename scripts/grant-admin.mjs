
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

const TARGET_UID = "0Ag3l1atBWg8CbGNZPsadVKYkJv1";
const TARGET_EMAIL = "aba63244@gmail.com";

const projectId = process.env.FIREBASE_PROJECT_ID;
const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n");

if (!projectId || !clientEmail || !privateKey) {
  throw new Error("Configuration Firebase Admin incomplète.");
}

const app = getApps()[0] || initializeApp({
  credential: cert({
    projectId,
    clientEmail,
    privateKey,
  }),
});

const auth = getAuth(app);

async function main() {
  const user = await auth.getUser(TARGET_UID);

  if (user.email !== TARGET_EMAIL) {
    throw new Error("Le compte Firebase ne correspond pas à l'adresse attendue.");
  }

  const existingClaims = user.customClaims || {};

  await auth.setCustomUserClaims(TARGET_UID, {
    ...existingClaims,
    admin: true,
  });

  const updatedUser = await auth.getUser(TARGET_UID);

  if (updatedUser.customClaims?.admin !== true) {
    throw new Error("La vérification du rôle administrateur a échoué.");
  }

  console.log("Rôle administrateur attribué avec succès.");
  console.log("Compte :", TARGET_EMAIL);
  console.log("UID :", TARGET_UID);
}

main().catch((error) => {
  console.error("Erreur :", error.message);
  process.exitCode = 1;
});
