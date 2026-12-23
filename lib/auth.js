import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  updateProfile,
  EmailAuthProvider,
  reauthenticateWithCredential,
  verifyBeforeUpdateEmail,
  sendPasswordResetEmail,
} from "firebase/auth";

import { auth } from "./firebase";

export async function registerUser(name, email, password) {
  const result = await createUserWithEmailAndPassword(
    auth,
    email.trim(),
    password
  );

  await updateProfile(result.user, {
    displayName: name.trim(),
  });

  return result.user;
}

export async function loginUser(email, password) {
  const result = await signInWithEmailAndPassword(
    auth,
    email.trim(),
    password
  );

  return result.user;
}
export async function updateUserName(name) {
  const currentUser = auth.currentUser;
  const cleanName = name.trim();

  if (!currentUser) {
    throw new Error("Aucun utilisateur connecté.");
  }

  if (cleanName.length < 2 || cleanName.length > 40) {
    throw new Error("Le nom doit contenir entre 2 et 40 caractères.");
  }

  await updateProfile(currentUser, {
    displayName: cleanName,
  });

  return currentUser;
}
export async function updateUserEmail(newEmail, password) {
  const currentUser = auth.currentUser;

  if (!currentUser) {
    throw new Error("Aucun utilisateur connecté.");
  }

  const cleanEmail = newEmail.trim().toLowerCase();

  if (!cleanEmail || !password) {
    throw new Error("Veuillez remplir tous les champs.");
  }

  if (cleanEmail === currentUser.email?.toLowerCase()) {
    throw new Error("Cette adresse e-mail est déjà utilisée.");
  }

  const credential = EmailAuthProvider.credential(
    currentUser.email,
    password
  );

  await reauthenticateWithCredential(currentUser, credential);

  await verifyBeforeUpdateEmail(currentUser, cleanEmail);
}

export async function logoutUser() {
  await signOut(auth);
}

export function observeAuth(callback) {
  return onAuthStateChanged(auth, callback);
}
export async function resetUserPassword(email) {
  const cleanEmail = email.trim().toLowerCase();

  if (!cleanEmail) {
    throw new Error("Veuillez saisir votre adresse e-mail.");
  }

  await sendPasswordResetEmail(auth, cleanEmail);
}
