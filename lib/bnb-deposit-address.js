import { HDNodeWallet } from "ethers";

/**
 * Dérivation publique des adresses BNB Chain.
 * Xpub attendu : m/44'/60'/0' (profondeur 3).
 */
export function deriveBnbDepositAddress(accountXpub, index) {
  if (
    typeof accountXpub !== "string" ||
    !accountXpub.startsWith("xpub")
  ) {
    throw new Error("BNB_ACCOUNT_XPUB invalide.");
  }

  if (
    !Number.isSafeInteger(index) ||
    index < 0 ||
    index >= 0x80000000
  ) {
    throw new Error("Index d'adresse invalide.");
  }

  const accountNode =
    HDNodeWallet.fromExtendedKey(accountXpub);

  if (accountNode.depth !== 3) {
    throw new Error("Profondeur xpub incorrecte.");
  }

  const externalChainNode =
    accountNode.deriveChild(0);

  const addressNode =
    externalChainNode.deriveChild(index);

  return addressNode.address;
}
