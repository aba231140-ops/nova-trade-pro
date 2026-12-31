
"use client";

import { useEffect, useRef, useState } from "react";
import {
  getLiveAccountState,
  getBnbDepositAddress,
  getLiveAccountDeposits,
  createLiveAccountWithdrawal,
  getLiveAccountWithdrawals,
} from "@/lib/live-account";
import { QRCodeSVG } from "qrcode.react";

const TOKEN_UNITS = 10n ** 18n;
const MIN_WITHDRAWAL_FEE_UNITS = TOKEN_UNITS / 2n;

function parseTokenUnits(value) {
  const text = String(value || "").trim();
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,18})?$/.test(text)) return null;

  const [whole, fraction = ""] = text.split(".");
  return BigInt(whole) * TOKEN_UNITS +
    BigInt((fraction + "0".repeat(18)).slice(0, 18));
}

function formatTokenUnits(units) {
  const whole = units / TOKEN_UNITS;
  const fraction = (units % TOKEN_UNITS)
    .toString()
    .padStart(18, "0")
    .replace(/0+$/, "");

  return fraction ? `${whole}.${fraction}` : whole.toString();
}

function calculateWithdrawalPreview(value) {
  const amountUnits = parseTokenUnits(value);
  if (amountUnits === null || amountUnits <= 0n) return null;

  const proportionalFee = (amountUnits * 100n) / 10000n;
  const feeUnits = proportionalFee > MIN_WITHDRAWAL_FEE_UNITS
    ? proportionalFee
    : MIN_WITHDRAWAL_FEE_UNITS;
  const netUnits = amountUnits - feeUnits;

  return {
    amount: formatTokenUnits(amountUnits),
    fee: formatTokenUnits(feeUnits),
    net: netUnits > 0n ? formatTokenUnits(netUnits) : null,
  };
}

function getDepositStatusLabel(status) {
  switch (status) {
    case "detected":
      return "Transaction détectée";
    case "pending":
      return "En attente de confirmation";
    case "confirming":
      return "Confirmations en cours";
    case "confirmations_reached":
      return "15 confirmations atteintes · crédit en cours";
    case "credited":
      return "Dépôt crédité";
    default:
      return status || "Statut indisponible";
  }
}

function getWithdrawalStatusStyle(status) {
  switch (status) {
    case "pending_review":
      return {
        background: "#49391d",
        color: "#f6c76b",
      };

    case "approved":
      return {
        background: "#173b32",
        color: "#69d6a4",
      };

    case "rejected":
      return {
        background: "#48252b",
        color: "#ff8792",
      };

    case "completed":
      return {
        background: "#173b32",
        color: "#69d6a4",
      };

    case "reconciliation_required":
      return {
        background: "#3b2d50",
        color: "#c7a5ff",
      };

    default:
      return {
        background: "#293448",
        color: "#b8c7dc",
      };
  }
}
function getWithdrawalStatusLabel(status) {
  switch (status) {
    case "pending_review":
      return "En attente de vérification";
    case "approved":
      return "Demande approuvée";
    case "rejected":
      return "Demande refusée";
    case "completed":
      return "Retrait terminé";
    case "reconciliation_required":
      return "Vérification en cours";
    default:
      return status || "Statut indisponible";
  }
}


function getWithdrawalExecutionLabel(execution) {
  switch (execution) {
    case "not_submitted":
      return "En attente de traitement";
    case "awaiting_engine":
      return "En attente d'exécution";
    case "submitting":
      return "Traitement en cours";
    case "completed":
      return "Transaction confirmée";
    case "reconciliation_required":
      return "Contrôle complémentaire nécessaire";
    case "failed":
      return "Échec du traitement";
    default:
      return execution
        ? `État : ${execution}`
        : "État d'exécution indisponible";
  }
}

export default function LiveAccountPanel({ user }) {
  const [account, setAccount] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activeSection, setActiveSection] = useState("portfolio");
  const [withdrawals, setWithdrawals] = useState([]);
const [withdrawalsLoading, setWithdrawalsLoading] = useState(true);
const [withdrawalsError, setWithdrawalsError] = useState("");
  const withdrawalRequestIdRef = useRef(null);

const [withdrawalAsset, setWithdrawalAsset] = useState("USDT");
const [withdrawalAmount, setWithdrawalAmount] = useState("");
const [withdrawalAddress, setWithdrawalAddress] = useState("");
const [withdrawalLoading, setWithdrawalLoading] = useState(false);
const [withdrawalMessage, setWithdrawalMessage] = useState("");
const [withdrawalError, setWithdrawalError] = useState("");
  const [depositAddress, setDepositAddress] = useState("");
  const [depositOpen, setDepositOpen] = useState(false);
  const [withdrawalOpen, setWithdrawalOpen] = useState(false);
  const [depositAsset, setDepositAsset] = useState("USDT");
const [addressLoading, setAddressLoading] = useState(false);
const [addressError, setAddressError] = useState("");
const [copied, setCopied] = useState(false);
  const [deposits, setDeposits] = useState([]);
const [depositsLoading, setDepositsLoading] = useState(true);
const [depositsError, setDepositsError] = useState("");

async function handleGenerateAddress() {
  setAddressLoading(true);
  setAddressError("");
  setCopied(false);

  try {
    const result = await getBnbDepositAddress();
    setDepositAddress(result.address);
  } catch (err) {
    setAddressError(
      err.message || "Impossible de récupérer votre adresse."
    );
  } finally {
    setAddressLoading(false);
  }
}
  async function handleOpenDeposit() {
  setDepositOpen(true);

  if (!depositAddress && !addressLoading) {
    await handleGenerateAddress();
  }
  }

async function handleCopyAddress() {
  if (!depositAddress) return;

  try {
    await navigator.clipboard.writeText(depositAddress);
    setCopied(true);
  } catch {
    setAddressError("Copie impossible sur cet appareil.");
  }
}
  async function handleWithdrawalSubmit(event) {
  event.preventDefault();

  if (withdrawalLoading) return;

  setWithdrawalLoading(true);
  setWithdrawalError("");
  setWithdrawalMessage("");

  try {
    if (!withdrawalRequestIdRef.current) {
      withdrawalRequestIdRef.current = crypto.randomUUID();
    }

    const result = await createLiveAccountWithdrawal({
      asset: withdrawalAsset,
      amount: withdrawalAmount.trim(),
      destinationAddress: withdrawalAddress.trim(),
      requestId: withdrawalRequestIdRef.current,
    });

    withdrawalRequestIdRef.current = null;

    setWithdrawalMessage(
      result.existing
        ? "Cette demande existe déjà."
        : "Votre demande de retrait a été enregistrée."
    );

    setWithdrawalAmount("");
    setWithdrawalAddress("");

    const history = await getLiveAccountWithdrawals();
    setWithdrawals(history.withdrawals || []);
  } catch (err) {
    setWithdrawalError(
      err.message || "Impossible d'enregistrer la demande."
    );
  } finally {
    setWithdrawalLoading(false);
  }
  }

  useEffect(() => {
    let active = true;

    async function loadAccount() {
      if (!user) {
        setAccount(null);
        setError("Connectez-vous pour accéder à votre compte Live.");
        setLoading(false);
        return;
      }

      setLoading(true);
      setError("");

      try {
        const result = await getLiveAccountState();

        if (active) {
          setAccount(result.account);
        }
      } catch (err) {
        if (active) {
          setError(err.message || "Impossible de charger le compte Live.");
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    loadAccount();

    return () => {
      active = false;
    };
  }, [user]);
  
  // Actualiser les soldes sans relancer le chargement de la page.
  useEffect(() => {
    let active = true;
    let requestInProgress = false;

    async function refreshAccountBalances() {
      if (!user || requestInProgress) return;

      requestInProgress = true;

      try {
        const result = await getLiveAccountState();

        if (active) {
          setAccount(result.account);
        }
      } catch {
        // Conserver le dernier solde connu si l'actualisation échoue.
      } finally {
        requestInProgress = false;
      }
    }

    const interval = setInterval(refreshAccountBalances, 30000);

    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [user]);

    
useEffect(() => {
  let active = true;
  let requestInProgress = false;

  async function loadDeposits() {
    if (!user) {
      setDeposits([]);
      setDepositsLoading(false);
      return;
    }

    if (requestInProgress) return;
    requestInProgress = true;

    setDepositsError("");

    try {
      const result = await getLiveAccountDeposits();

      if (active) {
        setDeposits(result.deposits || []);
      }
    } catch (err) {
      if (active) {
        setDepositsError(
          err.message || "Impossible de charger l'historique."
        );
      }
    } finally {
      requestInProgress = false;

      if (active) {
        setDepositsLoading(false);
      }
    }
  }

  loadDeposits();

  const interval = setInterval(loadDeposits, 30000);

  return () => {
    active = false;
    clearInterval(interval);
  };
}, [user]);


  const balances = account?.balances || {};

  const formatBalance = (value) =>
    Number(value || 0).toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 6,
    });
  const withdrawalPreview = calculateWithdrawalPreview(withdrawalAmount);
  const activityItems = [
  ...deposits.map((item) => ({
    ...item,
    activityType: "deposit",
    activityTimestamp: item.createdAt
      ? Date.parse(item.createdAt) || 0
      : 0,
  })),

  ...withdrawals.map((item) => ({
    ...item,
    activityType: "withdrawal",
    activityTimestamp: item.createdAt
      ? Date.parse(item.createdAt) || 0
      : 0,
  })),
].sort((a, b) => b.activityTimestamp - a.activityTimestamp);
  
useEffect(() => {
  let active = true;

  async function loadWithdrawals() {
    if (!user) {
      setWithdrawals([]);
      setWithdrawalsLoading(false);
      return;
    }

    setWithdrawalsError("");

    try {
      const result = await getLiveAccountWithdrawals();

      if (active) {
        setWithdrawals(result.withdrawals || []);
      }
    } catch (err) {
      if (active) {
        setWithdrawalsError(
          err.message || "Impossible de charger les retraits."
        );
      }
    } finally {
      if (active) {
        setWithdrawalsLoading(false);
      }
    }
  }

  loadWithdrawals();

  const interval = setInterval(loadWithdrawals, 30000);

  return () => {
    active = false;
    clearInterval(interval);
  };
}, [user]);


  return (
    <section style={{ color: "#e8edf7", padding: "24px 0" }}>
      <div style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        flexWrap: "wrap",
        gap: "16px",
        marginBottom: "24px"
      }}>
        <div>
          <p style={mutedStyle}>ENVIRONNEMENT FINANCIER</p>
          <h1 style={{ fontSize: "28px", margin: "8px 0" }}>
            Live Account
          </h1>
          <p style={{ color: "#9aa8bf" }}>
            Votre compte financier indépendant du Demo Account.
          </p>
        </div>

      </div>

      {loading && <p>Chargement du compte Live...</p>}

      {!loading && error && (
        <div style={{
          padding: "16px",
          border: "1px solid #713f46",
          borderRadius: "12px",
          color: "#ffb4b4"
        }}>
          {error}
        </div>
      )}

      {!loading && account && (
        <>
        <div style={{
  display: "flex",
  gap: "10px",
  padding: "6px",
  marginBottom: "22px",
  background: "#0b1422",
  border: "1px solid #263247",
  borderRadius: "12px",
}}>
  <button
    type="button"
    onClick={() => setActiveSection("portfolio")}
    style={{
      flex: 1,
      padding: "13px",
      border: "none",
      borderRadius: "9px",
      background: activeSection === "portfolio"
        ? "linear-gradient(135deg, #176b58, #164b46)"
        : "transparent",
      color: "#ffffff",
      fontWeight: 700,
      cursor: "pointer",
    }}
  >
    Portefeuille
  </button>

  <button
    type="button"
    onClick={() => setActiveSection("activity")}
    style={{
      flex: 1,
      padding: "13px",
      border: "none",
      borderRadius: "9px",
      background: activeSection === "activity"
        ? "linear-gradient(135deg, #176b58, #164b46)"
        : "transparent",
      color: "#ffffff",
      fontWeight: 700,
      cursor: "pointer",
    }}
  >
    Activité
  </button>
</div>
      {activeSection === "portfolio" && (
  <>
          <div style={{
            ...cardStyle,
            marginBottom: "16px",
            background: "linear-gradient(135deg, #14263a, #111b2b)"
          }}>
            <p style={mutedStyle}>SOLDE TOTAL ESTIMÉ</p>

            <h2 style={{
              fontSize: "36px",
              margin: "12px 0",
              color: "#69d6a4"
            }}>
              ${formatBalance(balances.totalEstimatedUSD)}
            </h2>

            <p style={{ color: "#8d9bb5", fontSize: "12px" }}>
              Estimation nominale basée sur les soldes USDT et USDC.
            </p>
          </div>

          <div style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
            gap: "16px",
            marginBottom: "24px"
          }}>
            <div style={cardStyle}>
              <div style={{
                display: "flex",
                alignItems: "center",
                gap: "12px"
              }}>
                <div style={assetIconStyle("#26a17b")}>₮</div>
                <div>
                  <h3 style={{ margin: 0 }}>Tether</h3>
                  <p style={mutedStyle}>USDT · BEP-20</p>
                </div>
              </div>

              <h2 style={{ fontSize: "26px", marginBottom: 0 }}>
                {formatBalance(balances.USDT)} USDT
              </h2>
            </div>

            <div style={cardStyle}>
              <div style={{
                display: "flex",
                alignItems: "center",
                gap: "12px"
              }}>
                <div style={assetIconStyle("#2775ca")}>$</div>
                <div>
                  <h3 style={{ margin: 0 }}>USD Coin</h3>
                  <p style={mutedStyle}>USDC · BEP-20</p>
                </div>
              </div>

              <h2 style={{ fontSize: "26px", marginBottom: 0 }}>
                {formatBalance(balances.USDC)} USDC
              </h2>
            </div>
          </div>

          <div style={{ ...cardStyle, marginBottom: "16px" }}>
            <h2 style={{ marginTop: 0 }}>Réseau de dépôt prévu</h2>

            <h3>{account.network}</h3>

            <p style={{ color: "#aebbd0" }}>
              Standard : {account.networkStandard}
            </p>

            <p style={mutedStyle}>
              Actifs acceptés : {(account.acceptedAssets || []).join(" / ")}
            </p>
          </div>
              
<div style={{ ...cardStyle, marginBottom: "16px" }}>
  <h2 style={{ marginTop: 0 }}>Dépôt</h2>

  <p style={{ color: "#aebbd0", lineHeight: 1.7 }}>
    Déposez des USDT ou USDC sur votre compte Live.
  </p>

  {!depositOpen ? (
    <button
      onClick={handleOpenDeposit}
      style={buttonStyle}
    >
      Déposer
    </button>
  ) : (
    <>
      <button
        onClick={() => setDepositOpen(false)}
        style={buttonStyle}
      >
        Fermer
      </button>

      <label style={fieldLabelStyle}>
        Sélectionner l'actif à déposer
      </label>

      <select
        value={depositAsset}
        onChange={(event) => setDepositAsset(event.target.value)}
        style={fieldStyle}
      >
        <option value="USDT">USDT · Tether</option>
        <option value="USDC">USDC · USD Coin</option>
      </select>

      {addressLoading && (
        <p style={mutedStyle}>
          Récupération de votre adresse...
        </p>
      )}

      {depositAddress && (
        <>
          <div style={{
            display: "flex",
            justifyContent: "center",
            padding: "20px",
            marginTop: "18px",
            background: "#ffffff",
            borderRadius: "12px"
          }}>
            <QRCodeSVG
              value={depositAddress}
              size={210}
              level="H"
              includeMargin
            />
          </div>

          <p style={{
            textAlign: "center",
            color: "#aebbd0",
            marginTop: "16px"
          }}>
            Scanner pour envoyer {depositAsset}
          </p>

          <p style={mutedStyle}>VOTRE ADRESSE DE DÉPÔT</p>

          <div style={{
            padding: "14px",
            background: "#0b1422",
            border: "1px solid #30415a",
            borderRadius: "10px",
            overflowWrap: "anywhere",
            lineHeight: 1.7
          }}>
            {depositAddress}
          </div>

          <button
            onClick={handleCopyAddress}
            style={{ ...buttonStyle, marginTop: "12px" }}
          >
            {copied ? "Adresse copiée" : "Copier l'adresse"}
          </button>

          <div style={{
            marginTop: "18px",
            padding: "14px",
            border: "1px solid #66502c",
            borderRadius: "10px",
            background: "#171b24"
          }}>
            <strong style={{ color: "#f6c76b" }}>
              Attention au réseau
            </strong>

            <p style={{ color: "#aebbd0", lineHeight: 1.7 }}>
              Envoyez uniquement {depositAsset} sur BNB Smart Chain
              (BEP-20). Vérifiez le réseau et l'actif avant de confirmer
              votre transaction.
            </p>
          </div>
        </>
      )}

      {addressError && (
        <p style={{ color: "#ffb4b4", marginTop: "12px" }}>
          {addressError}
        </p>
      )}

      <p style={{ ...mutedStyle, marginTop: "16px" }}>
        Réseau : BNB Smart Chain · BEP-20
      </p>
    </>
  )}
</div>
      </>
)}
  {activeSection === "activity" && (
  <>
    <div style={{ ...cardStyle, marginBottom: "16px" }}>
      <div style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        flexWrap: "wrap",
        gap: "12px",
        marginBottom: "20px",
      }}>
        <div>
          <h2 style={{ margin: 0 }}>Activité du compte</h2>
          <p style={{ ...mutedStyle, marginTop: "8px" }}>
            HISTORIQUE DES OPÉRATIONS LIVE
          </p>
        </div>

        <span style={{
          padding: "8px 12px",
          borderRadius: "20px",
          background: "#172b40",
          color: "#9ec8ff",
          fontSize: "12px",
          fontWeight: 700,
        }}>
          {activityItems.length} opération(s)
        </span>
      </div>

      {depositsLoading || withdrawalsLoading ? (
        <p style={mutedStyle}>Actualisation de votre activité...</p>
      ) : null}

      {depositsError && (
        <p style={{ color: "#ffb4b4" }}>
          Historique des dépôts : {depositsError}
        </p>
      )}

      {withdrawalsError && (
        <p style={{ color: "#ffb4b4" }}>
          Historique des retraits : {withdrawalsError}
        </p>
      )}

      {!depositsLoading &&
        !withdrawalsLoading &&
        !depositsError &&
        !withdrawalsError &&
        activityItems.length === 0 && (
          <div style={{
            padding: "28px 16px",
            textAlign: "center",
            border: "1px dashed #30415a",
            borderRadius: "12px",
          }}>
            <h3 style={{ marginTop: 0 }}>Aucune activité</h3>
            <p style={{ color: "#8d9bb5", marginBottom: 0 }}>
              Vos dépôts et retraits apparaîtront ici.
            </p>
          </div>
        )}

      {activityItems.map((item) => {
        const isDeposit = item.activityType === "deposit";

        return (
          <div
            key={`${item.activityType}-${item.id}`}
            style={{
              padding: "18px 0",
              borderTop: "1px solid #263247",
            }}
          >
            <div style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "flex-start",
              flexWrap: "wrap",
              gap: "12px",
            }}>
              <div style={{
                display: "flex",
                alignItems: "center",
                gap: "12px",
              }}>
                <div style={{
                  width: "40px",
                  height: "40px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: "12px",
                  background: isDeposit ? "#153b30" : "#302b42",
                  color: isDeposit ? "#69d6a4" : "#c7a5ff",
                  fontSize: "20px",
                  fontWeight: 700,
                }}>
                  {isDeposit ? "↓" : "↑"}
                </div>

                <div>
                  <strong style={{ display: "block" }}>
                    {isDeposit ? "Dépôt reçu" : "Retrait demandé"}
                  </strong>

                  <span style={{
                    color: "#8d9bb5",
                    fontSize: "12px",
                  }}>
                    {item.asset || "Crypto"} · {
                      item.network || "BNB Smart Chain"
                    }
                  </span>
                </div>
              </div>

              <strong style={{
                color: isDeposit ? "#69d6a4" : "#e8edf7",
                fontSize: "17px",
              }}>
                {isDeposit ? "+" : "−"}
                {formatBalance(item.amount)} {item.asset}
              </strong>
            </div>

            <p style={{
              color: "#8d9bb5",
              fontSize: "12px",
              margin: "12px 0",
            }}>
              {item.createdAt
                ? new Date(item.createdAt).toLocaleString("fr-FR")
                : "Date indisponible"}
            </p>

            <div style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "8px",
              alignItems: "center",
            }}>
              <span style={{
                padding: "7px 11px",
                borderRadius: "20px",
                background: isDeposit
                  ? item.status === "credited" ? "#153b30" : "#49391d"
                  : getWithdrawalStatusStyle(item.status).background,
                color: isDeposit
                  ? item.status === "credited" ? "#69d6a4" : "#f6c76b"
                  : getWithdrawalStatusStyle(item.status).color,
                fontSize: "12px",
                fontWeight: 700,
              }}>
                {isDeposit
                  ? getDepositStatusLabel(item.status)
                  : getWithdrawalStatusLabel(item.status)}
              </span>

              <span style={{
                padding: "7px 11px",
                borderRadius: "20px",
                background: "#172b40",
                color: "#9ec8ff",
                fontSize: "12px",
                fontWeight: 700,
              }}>
                {isDeposit ? "Dépôt" : "Retrait"}
              </span>
            </div>

            {isDeposit && (
              <>
                <p style={{
                  color: "#8d9bb5",
                  fontSize: "12px",
                  marginTop: "12px",
                }}>
                  Confirmations réseau : {
                    item.status === "credited"
                      ? 15
                      : Math.min(Number(item.confirmations || 0), 15)
                  } / 15
                </p>

                {item.blockNumber && (
                  <p style={{
                    color: "#8d9bb5",
                    fontSize: "12px",
                  }}>
                    Bloc blockchain : {item.blockNumber}
                  </p>
                )}

                {item.transactionHash && (
                  <a
                    href={`https://bscscan.com/tx/${item.transactionHash}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{
                      color: "#69a9ff",
                      fontSize: "12px",
                      overflowWrap: "anywhere",
                    }}
                  >
                    Voir le dépôt sur BscScan ↗
                  </a>
                )}
              </>
            )}

            {!isDeposit && (
              <>
                {item.feeAmount != null && item.netAmount != null && (
                  <div style={{
                    marginTop: "12px",
                    padding: "12px",
                    borderRadius: "10px",
                    background: "#0b1422",
                    border: "1px solid #263247",
                  }}>
                    <p style={mutedStyle}>
                      Montant demandé : {item.amount} {item.asset}
                    </p>

                    <p style={mutedStyle}>
                      Commission : {item.feeAmount} {item.asset}
                    </p>

                    <p style={{
                      color: "#69d6a4",
                      fontSize: "13px",
                      fontWeight: 700,
                      marginBottom: 0,
                    }}>
                      Montant net : {item.netAmount} {item.asset}
                    </p>
                  </div>
                )}

                <p style={{
                  color: "#8d9bb5",
                  fontSize: "12px",
                  marginTop: "12px",
                }}>
                  {getWithdrawalExecutionLabel(item.execution)}
                </p>

                {item.destinationAddress && (
                  <p style={{
                    color: "#8d9bb5",
                    fontSize: "12px",
                    overflowWrap: "anywhere",
                  }}>
                    Destination : {item.destinationAddress}
                  </p>
                )}

                {item.netTransferTxHash && (
                  <p style={{ fontSize: "12px" }}>
                    <a
                      href={`https://bscscan.com/tx/${item.netTransferTxHash}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ color: "#69a9ff" }}
                    >
                      Transaction du retrait sur BscScan ↗
                    </a>
                  </p>
                )}

                {item.commissionTxHash && (
                  <p style={{ fontSize: "12px" }}>
                    <a
                      href={`https://bscscan.com/tx/${item.commissionTxHash}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ color: "#69a9ff" }}
                    >
                      Transaction de commission sur BscScan ↗
                    </a>
                  </p>
                )}

                {item.fundingTxHash && (
                  <p style={{ fontSize: "12px" }}>
                    <a
                      href={`https://bscscan.com/tx/${item.fundingTxHash}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ color: "#69a9ff" }}
                    >
                      Transaction des frais réseau sur BscScan ↗
                    </a>
                  </p>
                )}
              </>
            )}
          </div>
        );
      })}
    </div>
  </>
)}
  {activeSection === "portfolio" && (
  <>
    
<div style={{ ...cardStyle, marginBottom: "16px" }}>
  <h2 style={{ marginTop: 0 }}>Effectuer un retrait</h2>

  <p style={{ color: "#aebbd0", lineHeight: 1.7 }}>
    Demandez un retrait de vos USDT ou USDC vers une adresse BNB Chain.
  </p>
        {!withdrawalOpen && (
    <button
      type="button"
      onClick={() => setWithdrawalOpen(true)}
      style={buttonStyle}
    >
      Retirer des fonds
    </button>
  )}

  {withdrawalOpen && (
    <>
      <button
        type="button"
        onClick={() => setWithdrawalOpen(false)}
        style={{
          ...buttonStyle,
          marginBottom: "14px",
          background: "#263247",
        }}
      >
        Fermer le formulaire
      </button>

  <form onSubmit={handleWithdrawalSubmit}>
    <label style={fieldLabelStyle}>Actif à retirer</label>
    <select
      value={withdrawalAsset}
      onChange={(event) => setWithdrawalAsset(event.target.value)}
      style={fieldStyle}
    >
      <option value="USDT">USDT</option>
      <option value="USDC">USDC</option>
    </select>

    <label style={fieldLabelStyle}>Montant</label>
    <input
      type="number"
      min="0.000000000000000001"
      step="0.000000000000000001"
      value={withdrawalAmount}
      onChange={(event) => setWithdrawalAmount(event.target.value)}
      placeholder="Exemple : 25"
      required
      style={fieldStyle}
    />

    <label style={fieldLabelStyle}>Adresse de destination BNB Chain</label>
    <input
      type="text"
      value={withdrawalAddress}
      onChange={(event) => setWithdrawalAddress(event.target.value)}
      placeholder="0x..."
      required
      style={fieldStyle}
    />

    <p style={mutedStyle}>
      Réseau : BNB Smart Chain · BEP-20 uniquement
    </p>
        {withdrawalPreview && (
  <div style={{
    marginTop: "14px",
    padding: "14px",
    border: "1px solid #30415a",
    borderRadius: "10px",
    background: "#0b1422",
  }}>
    <p style={{ ...mutedStyle, marginTop: 0 }}>
      RÉCAPITULATIF DU RETRAIT
    </p>

    <div style={{ display: "flex", justifyContent: "space-between", gap: "12px", margin: "8px 0" }}>
      <span style={{ color: "#aebbd0" }}>Montant demandé</span>
      <strong>{withdrawalPreview.amount} {withdrawalAsset}</strong>
    </div>

    <div style={{ display: "flex", justifyContent: "space-between", gap: "12px", margin: "8px 0" }}>
      <span style={{ color: "#aebbd0" }}>Commission NOVATRADE (1 %, min. 0,50)</span>
      <strong style={{ color: "#f6c76b" }}>
        {withdrawalPreview.fee} {withdrawalAsset}
      </strong>
    </div>

    <div style={{ display: "flex", justifyContent: "space-between", gap: "12px", marginTop: "12px", paddingTop: "12px", borderTop: "1px solid #263247" }}>
      <strong>Vous recevrez</strong>
      <strong style={{ color: "#69d6a4" }}>
        {withdrawalPreview.net
          ? `${withdrawalPreview.net} ${withdrawalAsset}`
          : "Montant insuffisant"}
      </strong>
    </div>
  </div>
)}

    <button
      type="submit"
      disabled={withdrawalLoading}
      style={{
        ...buttonStyle,
        marginTop: "12px",
        opacity: withdrawalLoading ? 0.6 : 1,
      }}
    >
      {withdrawalLoading
        ? "Enregistrement..."
        : "Envoyer la demande de retrait"}
    </button>
  </form>

  {withdrawalMessage && (
    <p style={{ color: "#69d6a4", marginTop: "12px" }}>
      {withdrawalMessage}
    </p>
  )}

  {withdrawalError && (
    <p style={{ color: "#ffb4b4", marginTop: "12px" }}>
      {withdrawalError}
    </p>
  )}
      </>
  )}
</div>
  {activeSection === "activity" && (
  <>

<div style={{ ...cardStyle, marginBottom: "16px" }}>
  <h2 style={{ marginTop: 0 }}>Historique des retraits</h2>

  {withdrawalsLoading && (
    <p style={mutedStyle}>Chargement des demandes...</p>
  )}

  {withdrawalsError && (
    <p style={{ color: "#ffb4b4" }}>{withdrawalsError}</p>
  )}

  {!withdrawalsLoading &&
    !withdrawalsError &&
    withdrawals.length === 0 && (
      <p style={{ color: "#8d9bb5" }}>
        Aucune demande de retrait pour le moment.
      </p>
  )}

  {!withdrawalsLoading &&
    withdrawals.map((withdrawal) => (
      <div
        key={withdrawal.id}
        style={{
          padding: "14px 0",
          borderTop: "1px solid #263247",
        }}
      >
        <div style={{
          display: "flex",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: "8px",
        }}>
          <strong>{withdrawal.asset}</strong>
          <strong>
            {formatBalance(withdrawal.amount)} {withdrawal.asset}
          </strong>
        </div>
            {withdrawal.feeAmount != null &&
 withdrawal.netAmount != null && (
  <div style={{
    marginTop: "10px",
    padding: "12px",
    borderRadius: "8px",
    background: "#0b1422",
    border: "1px solid #263247",
  }}>
    <p style={{
      ...mutedStyle,
      margin: "0 0 8px",
    }}>
      Montant demandé : {withdrawal.amount} {withdrawal.asset}
    </p>

    <p style={{
      ...mutedStyle,
      margin: "0 0 8px",
    }}>
      Commission : {withdrawal.feeAmount} {withdrawal.asset}
    </p>

    <p style={{
      color: "#69d6a4",
      fontSize: "13px",
      fontWeight: 700,
      margin: 0,
    }}>
      Montant net : {withdrawal.netAmount} {withdrawal.asset}
    </p>
  </div>
)}

        <p style={mutedStyle}>
          {withdrawal.createdAt
            ? new Date(withdrawal.createdAt).toLocaleString("fr-FR")
            : "Date en cours d'enregistrement"}
        </p>

        <div style={{
  display: "flex",
  flexWrap: "wrap",
  gap: "8px",
  alignItems: "center",
  marginTop: "12px",
}}>
    <span
    style={{
      display: "inline-block",
      padding: "7px 11px",
      borderRadius: "20px",
      fontSize: "12px",
      fontWeight: 700,
      ...getWithdrawalStatusStyle(withdrawal.status),
    }}
  >
    {getWithdrawalStatusLabel(withdrawal.status)}
  </span>
</div>

<p style={{
  color: "#8d9bb5",
  fontSize: "12px",
  marginTop: "8px",
}}>
  {getWithdrawalExecutionLabel(withdrawal.execution)}
</p>
  
{withdrawal.netTransferTxHash && (
  <p style={{
    color: "#8d9bb5",
    fontSize: "12px",
    overflowWrap: "anywhere",
    marginTop: "8px",
  }}>
    Transaction du retrait :{" "}
    <a
      href={`https://bscscan.com/tx/${withdrawal.netTransferTxHash}`}
      target="_blank"
      rel="noopener noreferrer"
      style={{ color: "#65aaff" }}
    >
      Voir sur BscScan
    </a>
  </p>
)}

{withdrawal.commissionTxHash && (
  <p style={{
    color: "#8d9bb5",
    fontSize: "12px",
    overflowWrap: "anywhere",
  }}>
    Transaction de commission :{" "}
    <a
      href={`https://bscscan.com/tx/${withdrawal.commissionTxHash}`}
      target="_blank"
      rel="noopener noreferrer"
      style={{ color: "#65aaff" }}
    >
      Voir sur BscScan
    </a>
  </p>
)}

{withdrawal.fundingTxHash && (
  <p style={{
    color: "#8d9bb5",
    fontSize: "12px",
    overflowWrap: "anywhere",
  }}>
    Frais réseau :{" "}
    <a
      href={`https://bscscan.com/tx/${withdrawal.fundingTxHash}`}
      target="_blank"
      rel="noopener noreferrer"
      style={{ color: "#65aaff" }}
    >
      Voir sur BscScan
    </a>
  </p>
)}

{withdrawal.executionCompletedAt && (
  <p style={{
    color: "#8d9bb5",
    fontSize: "12px",
  }}>
    Retrait confirmé le :{" "}
    {new Date(withdrawal.executionCompletedAt).toLocaleString("fr-FR")}
  </p>
)}


        <p style={{
          color: "#8d9bb5",
          fontSize: "12px",
          overflowWrap: "anywhere",
        }}>
          Destination : {withdrawal.destinationAddress}
        </p>
      </div>
    ))}
</div>
        </>
)}
  {activeSection === "portfolio" && (
  <>



          <div style={{
            ...cardStyle,
            marginTop: "16px",
            borderColor: "#66502c"
          }}>
            <h3 style={{ marginTop: 0 }}>Protection des fonds</h3>

                        <p style={{ color: "#aebbd0", lineHeight: 1.7 }}>
              Les dépôts USDT et USDC sont disponibles sur BNB Smart Chain
              (BEP-20). Les transactions sont suivies sur la blockchain
              et créditées après 15 confirmations.
              Les retraits conservent leur procédure de validation et
              d'exécution actuelle.
              Le compte Live reste totalement séparé du Demo Account.
            </p>
          </div>
        </>
      )}
    </section>
  );
}

const cardStyle = {
  background: "#111b2b",
  border: "1px solid #263247",
  borderRadius: "14px",
  padding: "20px"
};

const mutedStyle = {
  color: "#8d9bb5",
  fontSize: "11px",
  letterSpacing: "1px"
};

const assetIconStyle = (color) => ({
  width: "44px",
  height: "44px",
  borderRadius: "12px",
  background: `${color}22`,
  color,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  fontSize: "24px",
  fontWeight: 700
});
const buttonStyle = {
  width: "100%",
  padding: "14px",
  border: "none",
  borderRadius: "10px",
  background: "#2878f0",
  color: "#ffffff",
  fontWeight: 700,
  fontSize: "14px",
  cursor: "pointer",
  opacity: 1
};

const fieldLabelStyle = {
  display: "block",
  marginTop: "16px",
  marginBottom: "8px",
  color: "#aebbd0",
  fontSize: "13px",
};

const fieldStyle = {
  width: "100%",
  boxSizing: "border-box",
  padding: "14px",
  border: "1px solid #30415a",
  borderRadius: "10px",
  background: "#0b1422",
  color: "#e8edf7",
  fontSize: "14px",
};

