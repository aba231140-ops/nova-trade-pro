
"use client";

import { useCallback, useEffect, useState } from "react";

const styles = {
  page: { color: "#e8edf7", width: "100%" },
  heading: { marginBottom: 24 },
  eyebrow: { color: "#8b9bb8", fontSize: 11, letterSpacing: 2 },
  title: { fontSize: 26, fontWeight: 800, margin: "8px 0" },
  subtitle: { color: "#8b9bb8", fontSize: 13 },
  card: {
    background: "rgba(18, 27, 45, .88)",
    border: "1px solid rgba(120, 150, 190, .16)",
    borderRadius: 14,
    padding: 18,
    marginBottom: 14,
  },
  button: {
    border: 0,
    borderRadius: 8,
    padding: "11px 16px",
    fontWeight: 700,
    cursor: "pointer",
    fontSize: 12,
  },
  muted: { color: "#91a0b8", fontSize: 12 },
  value: {
    color: "#f3f6fc",
    fontWeight: 700,
    overflowWrap: "anywhere",
  },
};

function formatDate(value) {
  if (!value) return "Date indisponible";
  return new Date(value).toLocaleString("fr-FR");
}

function formatTokenUnits(value) {
  if (value === undefined || value === null) return "—";

  try {
    const units = BigInt(value);
    const divisor = 10n ** 18n;
    const whole = units / divisor;
    const fraction = (units % divisor)
      .toString()
      .padStart(18, "0")
      .slice(0, 6);

    return `${whole}.${fraction}`;
  } catch {
    return "—";
  }
}

export default function AdminPanel({ user }) {
  const [withdrawals, setWithdrawals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [processingId, setProcessingId] = useState(null);
  const [message, setMessage] = useState("");
  const [loadError, setLoadError] = useState("");
  const [isAdmin, setIsAdmin] = useState(false);
  const [preflightById, setPreflightById] = useState({});
  const [preflightProcessingId, setPreflightProcessingId] =
    useState(null);
    const [liveMarkets, setLiveMarkets] = useState([]);
  const [marketsLoading, setMarketsLoading] = useState(true);
  const [marketsError, setMarketsError] = useState("");
  const [marketMessage, setMarketMessage] = useState("");
  const [marketProcessingId, setMarketProcessingId] = useState(null);
  const [verificationLoading, setVerificationLoading] = useState(false);
const [verificationResult, setVerificationResult] = useState(null);
const [verificationError, setVerificationError] = useState("");

  const loadWithdrawals = useCallback(async () => {
    if (!user) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setMessage("");
    setLoadError("");

    try {
      const token = await user.getIdToken(true);
      const tokenResult = await user.getIdTokenResult();

      if (tokenResult.claims.admin !== true) {
        setIsAdmin(false);
        setWithdrawals([]);
        return;
      }

      setIsAdmin(true);

      const response = await fetch("/api/admin/withdrawals", {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.message || "Chargement impossible.");
      }

      setWithdrawals(data.withdrawals || []);
    } catch (error) {
      console.error("Admin withdrawals:", error);
      setLoadError(
        error.message || "Impossible de charger les demandes."
      );
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadWithdrawals();
  }, [loadWithdrawals]);
    const loadLiveMarkets = useCallback(async () => {
    if (!user) {
      setMarketsLoading(false);
      return;
    }

    setMarketsLoading(true);
    setMarketsError("");

    try {
      const token = await user.getIdToken();

      const response = await fetch("/api/admin/live-spot-markets", {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
        },
        cache: "no-store",
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(
          data.message || "Impossible de charger les marchés LIVE."
        );
      }

      setLiveMarkets(data.markets || []);
    } catch (error) {
      setMarketsError(
        error.message || "Erreur de chargement des marchés."
      );
    } finally {
      setMarketsLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadLiveMarkets();
  }, [loadLiveMarkets]);
  async function handleVerifyLiveMarkets() {
  setVerificationLoading(true);
  setVerificationError("");
  setVerificationResult(null);
  setMarketMessage("");

  try {
    const token = await user.getIdToken();

    const response = await fetch(
      "/api/admin/live-spot-markets/verify",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        cache: "no-store",
      }
    );

    const data = await response.json();

    if (!response.ok || !data.success) {
      throw new Error(
        data.message || "Vérification des marchés impossible."
      );
    }

    if (
      data.readOnly !== true ||
      data.transactionsBroadcast !== false
    ) {
      throw new Error(
        "Le caractère lecture seule du contrôle n'a pas été confirmé."
      );
    }

    setVerificationResult(data);
    await loadLiveMarkets();
  } catch (error) {
    setVerificationError(
      error.message || "Erreur pendant la vérification."
    );
  } finally {
    setVerificationLoading(false);
  }
  }

  async function handleMarketToggle(market) {
    const enabled = !market.enabled;

    if (
      enabled &&
      !window.confirm(
        `Confirmer l'activation de ${market.baseAsset}/USDT ? Le serveur vérifiera les conditions techniques avant toute activation.`
      )
    ) {
      return;
    }

    setMarketProcessingId(market.id);
    setMarketMessage("");

    try {
      const token = await user.getIdToken();

      const response = await fetch("/api/admin/live-spot-markets", {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          marketId: market.id,
          enabled,
        }),
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(
          data.message || "Modification du marché impossible."
        );
      }

      setMarketMessage(
        enabled
          ? `${market.baseAsset}/USDT activé.`
          : `${market.baseAsset}/USDT désactivé.`
      );

      await loadLiveMarkets();
    } catch (error) {
      setMarketMessage(
        error.message || "Impossible de modifier ce marché."
      );
    } finally {
      setMarketProcessingId(null);
    }
  }

  async function handlePreflight(withdrawal) {
    const key = `${withdrawal.uid}-${withdrawal.id}`;

    setPreflightProcessingId(key);
    setMessage("");

    setPreflightById((current) => ({
      ...current,
      [key]: { loading: true, data: null, error: "" },
    }));

    try {
      const token = await user.getIdToken();

      const response = await fetch(
        `/api/admin/withdrawals/${encodeURIComponent(withdrawal.uid)}/${encodeURIComponent(withdrawal.id)}/preflight`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          cache: "no-store",
        }
      );

      const data = await response.json();

      if (!response.ok || !data.success) {
        const details = data.preflight?.error;
        throw new Error(
          details || data.message || "Préparation impossible."
        );
      }

      if (
        data.readOnly !== true ||
        data.transactionsBroadcast !== false ||
        data.preflight?.readOnly !== true ||
        data.preflight?.transactionsBroadcast !== false
      ) {
        throw new Error(
          "Le contrôle en lecture seule n'a pas été confirmé."
        );
      }

      setPreflightById((current) => ({
        ...current,
        [key]: {
          loading: false,
          data: data.preflight,
          error: "",
        },
      }));
    } catch (error) {
      setPreflightById((current) => ({
        ...current,
        [key]: {
          loading: false,
          data: null,
          error: error.message || "Erreur de préparation.",
        },
      }));
    } finally {
      setPreflightProcessingId(null);
    }
  }

  async function handleDecision(withdrawal, decision) {
    const key = `${withdrawal.uid}-${withdrawal.id}`;

    if (decision === "approve" && !preflightById[key]?.data) {
      setMessage(
        "Veuillez d'abord cliquer sur Préparer et attendre la validation du contrôle préalable."
      );
      return;
    }

    const action = decision === "approve" ? "approuver" : "rejeter";

    if (!window.confirm(`Confirmer la décision : ${action} ce retrait ?`)) {
      return;
    }

    setProcessingId(key);
    setMessage("");

    try {
      const token = await user.getIdToken();

      const response = await fetch(
        `/api/admin/withdrawals/${encodeURIComponent(withdrawal.uid)}/${encodeURIComponent(withdrawal.id)}/decision`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ decision }),
        }
      );

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.message || "Décision impossible.");
      }

      setMessage(
        decision === "approve"
          ? "Retrait approuvé. Il est maintenant prêt pour l'étape d'exécution."
          : "Retrait rejeté. La réservation du solde a été libérée."
      );

      await loadWithdrawals();
    } catch (error) {
      setMessage(error.message || "Une erreur est survenue.");
    } finally {
      setProcessingId(null);
    }
  }

  async function handleExecute(withdrawal) {
    const key = `${withdrawal.uid}-${withdrawal.id}`;

    if (
      withdrawal.status !== "approved" ||
      withdrawal.execution !== "awaiting_engine"
    ) {
      setMessage("Cette demande n'est pas prête à être exécutée.");
      return;
    }

    if (
      !window.confirm(
        "Confirmer l'exécution de ce retrait ? Cette action déclenchera les transactions sur BNB Chain."
      )
    ) {
      return;
    }

    setProcessingId(key);
    setMessage("");

    try {
      const token = await user.getIdToken();

      const response = await fetch(
        `/api/admin/withdrawals/${encodeURIComponent(withdrawal.uid)}/${encodeURIComponent(withdrawal.id)}/execute`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          cache: "no-store",
        }
      );

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(
          data.message || "L'exécution nécessite une vérification."
        );
      }

      setMessage("Retrait exécuté avec succès.");
      await loadWithdrawals();
    } catch (error) {
      setMessage(
        error.message || "Résultat de l'exécution à vérifier."
      );
      await loadWithdrawals();
    } finally {
      setProcessingId(null);
    }
  }

  if (!user) {
    return (
      <div style={styles.card}>
        <h2>Administration</h2>
        <p style={styles.muted}>
          Connectez-vous pour accéder à cet espace.
        </p>
      </div>
    );
  }

  if (loading) {
    return (
      <div style={styles.card}>
        <h2>Administration</h2>
        <p style={styles.muted}>
          Chargement des demandes de retrait...
        </p>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div style={styles.card}>
        <h2>Accès non autorisé</h2>
        <p style={styles.muted}>
          Ce compte ne possède pas les droits administrateur.
          Déconnectez-vous puis reconnectez-vous si votre rôle vient
          d'être attribué.
        </p>
      </div>
    );
  }

  return (
    <section style={styles.page}>
      <header style={styles.heading}>
        <div style={styles.eyebrow}>
          NOVATRADE PRO · CONTROL CENTER
        </div>
        <h1 style={styles.title}>Administration</h1>
        <p style={styles.subtitle}>
          Gestion et validation des demandes de retrait Live Account.
        </p>
      </header>
          <section style={styles.card}>
        <div style={{ marginBottom: 18 }}>
          <div style={styles.eyebrow}>LIVE ACCOUNT · BNB SMART CHAIN</div>
          <h2 style={{ fontSize: 19, margin: "8px 0" }}>
            Marchés Spot LIVE
          </h2>
          <p style={styles.muted}>
            Catalogue des paires disponibles dans le terminal LIVE.
            L'activation réelle exige la validation technique du marché.
          </p>
        </div>
        <button
          style={{
            ...styles.button,
            background: "#176b58",
            color: "#fff",
            marginBottom: 14,
            opacity: verificationLoading ? 0.6 : 1,
          }}
          disabled={verificationLoading || marketsLoading}
          onClick={handleVerifyLiveMarkets}
        >
          {verificationLoading
            ? "Vérification blockchain en cours..."
            : "Vérifier les 6 marchés sur BNB Chain"}
        </button>

        {verificationError && (
          <p style={{ color: "#ff8585", fontSize: 12 }}>
            {verificationError}
          </p>
        )}

        {verificationResult && (
          <div
            style={{
              padding: 14,
              marginBottom: 16,
              borderRadius: 10,
              background: "rgba(7, 14, 27, .65)",
              border: "1px solid rgba(120, 150, 190, .2)",
            }}
          >
            <strong>Résultat de la vérification LIVE</strong>

            <p style={styles.muted}>
              Réseau : {verificationResult.network} · Chain ID 56
            </p>

            <p style={styles.muted}>
              Marchés contrôlés : {verificationResult.count}
            </p>

            <p style={styles.muted}>
              Marchés techniquement prêts : {verificationResult.readyCount}
            </p>

            <p style={styles.muted}>
              Contrôle blockchain en lecture seule : confirmé.
              Aucune transaction envoyée.
            </p>

            {verificationResult.markets?.map((item) => (
              <div
                key={item.id}
                style={{
                  borderTop: "1px solid rgba(120, 150, 190, .16)",
                  paddingTop: 10,
                  marginTop: 10,
                }}
              >
                <strong>{item.baseAsset}/USDT</strong>

                <p style={styles.muted}>
                  Contrat : {item.contractVerified ? "Vérifié" : "Non vérifié"}
                  {" · "}
                  Liquidité : {item.liquidityVerified ? "Détectée" : "Non détectée"}
                </p>

                <p style={styles.muted}>
                  Pools détectés : {item.pools?.length || 0}
                </p>

                {item.errors?.map((error, index) => (
                  <p
                    key={`${item.id}-error-${index}`}
                    style={{ color: "#ff8585", fontSize: 11 }}
                  >
                    {error}
                  </p>
                                ))}

                <p
                  style={{
                    color: item.readyForManualActivation
                      ? "#55d6a5"
                      : "#f4bd65",
                    fontSize: 11,
                    fontWeight: 700,
                  }}
                >
                  {item.readyForManualActivation
                    ? "PRÊT POUR EXAMEN ET ACTIVATION MANUELLE"
                    : "ACTIVATION BLOQUÉE"}
                </p>
              </div>
            ))}
          </div>
        )}

        {marketMessage && (
          <p style={{ fontSize: 12, marginBottom: 14 }}>
            {marketMessage}
          </p>
        )}

        {marketsLoading ? (
          <p style={styles.muted}>Chargement des marchés...</p>
        ) : marketsError ? (
          <>
            <p style={{ color: "#ff8585", fontSize: 13 }}>
              {marketsError}
            </p>
            <button
              style={{
                ...styles.button,
                background: "#263b5b",
                color: "#fff",
              }}
              onClick={loadLiveMarkets}
            >
              Réessayer
            </button>
          </>
        ) : (
          <div style={{ display: "grid", gap: 12 }}>
            {liveMarkets.map((market) => (
              <article
                key={market.id}
                style={{
                  padding: 14,
                  borderRadius: 10,
                  background: "rgba(7, 14, 27, .65)",
                  border: "1px solid rgba(120, 150, 190, .16)",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 12,
                    flexWrap: "wrap",
                  }}
                >
                  <div>
                    <strong style={{ fontSize: 16 }}>
                      {market.baseAsset}/USDT
                    </strong>
                    <p style={styles.muted}>
                      {market.displayName} · BNB Smart Chain
                    </p>
                  </div>

                  <span
                    style={{
                      color: market.enabled ? "#55d6a5" : "#f4bd65",
                      fontSize: 11,
                      fontWeight: 800,
                    }}
                  >
                    {market.enabled ? "ACTIF" : "EN ATTENTE"}
                  </span>
                </div>

                <p style={{ ...styles.muted, margin: "12px 0" }}>
                  Contrat :{" "}
                  {market.contractVerified ? "Vérifié" : "À vérifier"}
                  {" · "}
                  Liquidité :{" "}
                  {market.liquidityVerified ? "Vérifiée" : "À vérifier"}
                </p>

                <button
                  style={{
                    ...styles.button,
                    background: market.enabled ? "#713b48" : "#245a83",
                    color: "#fff",
                    opacity: marketProcessingId === market.id ? 0.6 : 1,
                  }}
                  disabled={marketProcessingId !== null}
                  onClick={() => handleMarketToggle(market)}
                >
                  {marketProcessingId === market.id
                    ? "Traitement..."
                    : market.enabled
                      ? "Désactiver"
                      : "Activer le trading"}
                </button>
              </article>
            ))}
          </div>
        )}
      </section>

      <div style={styles.card}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <div>
            <div style={styles.muted}>Demandes de retrait</div>
            <div
              style={{
                fontSize: 30,
                fontWeight: 800,
                marginTop: 6,
              }}
            >
              {loadError ? "—" : withdrawals.length}
            </div>
          </div>
          <div
            style={{
              color: "#55d6a5",
              fontSize: 12,
              alignSelf: "center",
            }}
          >
            ● ADMINISTRATEUR
          </div>
        </div>
      </div>

      {message && (
        <div
          style={{
            ...styles.card,
            fontSize: 13,
            lineHeight: 1.6,
          }}
        >
          {message}
        </div>
      )}

      {loadError && (
        <div style={styles.card}>
          <p style={{ color: "#ff8585", fontSize: 13 }}>
            Erreur de chargement : {loadError}
          </p>
          <button
            style={{
              ...styles.button,
              background: "#263b5b",
              color: "#fff",
              marginTop: 12,
            }}
            onClick={loadWithdrawals}
          >
            Réessayer
          </button>
        </div>
      )}

      <h2 style={{ fontSize: 17, margin: "24px 0 14px" }}>
        Demandes de retrait
      </h2>

      {!loadError && withdrawals.length === 0 ? (
        <div style={styles.card}>
          <p style={styles.muted}>
            Aucune demande de retrait pour le moment.
          </p>
        </div>
      ) : (
        withdrawals.map((item) => {
          const key = `${item.uid}-${item.id}`;
          const check = preflightById[key];

          return (
            <article
              key={key}
              style={styles.card}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  gap: 10,
                  flexWrap: "wrap",
                  marginBottom: 18,
                }}
              >
                <strong style={{ fontSize: 17 }}>
                  {item.asset} · {item.amount}
                </strong>

                <span
                  style={{
                    color:
                      item.status === "approved"
                        ? "#55d6a5"
                        : "#f4bd65",
                    fontSize: 11,
                    fontWeight: 700,
                  }}
                >
                  {item.status === "approved"
                    ? item.execution === "awaiting_engine"
                      ? "APPROUVÉ · PRÊT À EXÉCUTER"
                      : item.execution === "submitting"
                        ? "TRAITEMENT EN COURS"
                        : "APPROUVÉ"
                    : "EN ATTENTE"}
                </span>
              </div>

              <div style={{ display: "grid", gap: 13 }}>
                <div>
                  <div style={styles.muted}>Montant demandé</div>
                  <div style={styles.value}>
                    {item.amount} {item.asset}
                  </div>
                </div>

                <div>
                  <div style={styles.muted}>
                    Commission (1 % minimum 0,50)
                  </div>
                  <div style={styles.value}>
                    {item.feeAmount} {item.asset}
                  </div>
                </div>

                <div>
                  <div style={styles.muted}>Montant net prévu</div>
                  <div style={styles.value}>
                    {item.netAmount} {item.asset}
                  </div>
                </div>

                <div>
                  <div style={styles.muted}>
                    Adresse de destination
                  </div>
                  <div
                    style={{
                      ...styles.value,
                      fontSize: 12,
                    }}
                  >
                    {item.destinationAddress}
                  </div>
                </div>

                <div>
                  <div style={styles.muted}>Adresse source</div>
                  <div
                    style={{
                      ...styles.value,
                      fontSize: 12,
                    }}
                  >
                    {item.sourceAddress || "Non renseignée"}
                  </div>
                </div>

                <div>
                  <div style={styles.muted}>Réseau</div>
                  <div style={styles.value}>
                    {item.network || "BNB Smart Chain"}
                  </div>
                </div>

                <div>
                  <div style={styles.muted}>Date de demande</div>
                  <div style={styles.value}>
                    {formatDate(item.createdAt)}
                  </div>
                </div>

                <div>
                  <div style={styles.muted}>
                    Identifiant utilisateur
                  </div>
                  <div
                    style={{
                      ...styles.value,
                      fontSize: 11,
                    }}
                  >
                    {item.uid}
                  </div>
                </div>
              </div>

              <div
                style={{
                  display: "flex",
                  gap: 10,
                  marginTop: 20,
                  flexWrap: "wrap",
                }}
              >
                {item.status === "pending_review" && (
                  <>
                    <button
                      style={{
                        ...styles.button,
                        background: "#245a83",
                        color: "#fff",
                      }}
                      disabled={
                        processingId !== null ||
                        preflightProcessingId !== null
                      }
                      onClick={() => handlePreflight(item)}
                    >
                      {preflightProcessingId === key
                        ? "Préparation..."
                        : "Préparer"}
                    </button>

                    <button
                      style={{
                        ...styles.button,
                        background: "#167b59",
                        color: "#fff",
                      }}
                      disabled={
                        processingId !== null ||
                        preflightProcessingId !== null
                      }
                      onClick={() =>
                        handleDecision(item, "approve")
                      }
                    >
                      {processingId === key
                        ? "Traitement..."
                        : "Approuver"}
                    </button>

                    <button
                      style={{
                        ...styles.button,
                        background: "#713b48",
                        color: "#fff",
                      }}
                      disabled={
                        processingId !== null ||
                        preflightProcessingId !== null
                      }
                      onClick={() =>
                        handleDecision(item, "reject")
                      }
                    >
                      Rejeter
                    </button>
                  </>
                )}

                {item.status === "approved" &&
                  item.execution === "awaiting_engine" && (
                    <button
                      style={{
                        ...styles.button,
                        background: "#167b59",
                        color: "#fff",
                        opacity:
                          processingId === key ? 0.6 : 1,
                      }}
                      disabled={
                        processingId !== null ||
                        preflightProcessingId !== null
                      }
                      onClick={() => handleExecute(item)}
                    >
                      {processingId === key
                        ? "Exécution..."
                        : "Exécuter le retrait"}
                    </button>
                  )}

                {item.status === "approved" &&
                  item.execution !== "awaiting_engine" && (
                    <span style={styles.muted}>
                      {item.execution === "submitting"
                        ? "TRAITEMENT EN COURS"
                        : "EN ATTENTE DE TRAITEMENT"}
                    </span>
                  )}
              </div>

              {check && (
                <div
                  style={{
                    marginTop: 16,
                    ...styles.card,
                  }}
                >
                  {check.loading ? (
                    <p style={styles.muted}>
                      Vérification en cours...
                    </p>
                  ) : check.error ? (
                    <>
                      <strong style={{ color: "#ff8585" }}>
                        Préparation non validée
                      </strong>
                      <p style={styles.muted}>{check.error}</p>
                    </>
                  ) : (
                    <>
                      <strong style={{ color: "#55d6a5" }}>
                        CONTRÔLE PRÉALABLE VALIDÉ
                      </strong>

                      <p style={styles.muted}>
                        Statut : {check.data.status}
                      </p>

                      <p style={styles.muted}>
                        Réseau : BNB Smart Chain · Chain ID{" "}
                        {check.data.chainId}
                      </p>

                      <div
                        style={{
                          display: "grid",
                          gap: 12,
                          marginTop: 16,
                        }}
                      >
                        <div>
                          <div style={styles.muted}>Actif</div>
                          <div style={styles.value}>
                            {check.data.asset}
                          </div>
                        </div>

                        <div>
                          <div style={styles.muted}>
                            Solde disponible du portefeuille source
                          </div>
                          <div style={styles.value}>
                            {formatTokenUnits(
                              check.data.tokenBalanceUnits
                            )}{" "}
                            {check.data.asset}
                          </div>
                        </div>
                                                  <div>
                          <div style={styles.muted}>Montant brut</div>
                          <div style={styles.value}>
                            {formatTokenUnits(
                              check.data.amountUnits
                            )}{" "}
                            {check.data.asset}
                          </div>
                        </div>

                        <div>
                          <div style={styles.muted}>
                            Montant net à envoyer
                          </div>
                          <div style={styles.value}>
                            {formatTokenUnits(
                              check.data.netAmountUnits
                            )}{" "}
                            {check.data.asset}
                          </div>
                        </div>

                        <div>
                          <div style={styles.muted}>Commission</div>
                          <div style={styles.value}>
                            {formatTokenUnits(
                              check.data.commissionUnits
                            )}{" "}
                            {check.data.asset}
                          </div>
                        </div>

                        <div>
                          <div style={styles.muted}>
                            Estimation gas transfert net
                          </div>
                          <div style={styles.value}>
                            {check.data.estimatedGas.netTransfer}
                          </div>
                        </div>

                        <div>
                          <div style={styles.muted}>
                            Estimation gas commission
                          </div>
                          <div style={styles.value}>
                            {
                              check.data.estimatedGas
                                .commissionTransfer
                            }
                          </div>
                        </div>

                        <div>
                          <div style={styles.muted}>
                            Prix du gas (Wei)
                          </div>
                          <div style={styles.value}>
                            {check.data.estimatedGas.gasPriceWei}
                          </div>
                        </div>

                        <div>
                          <div style={styles.muted}>
                            Financement BNB estimé
                          </div>
                          <div style={styles.value}>
                            {
                              check.data.estimatedGas
                                .treasuryFundingBNB
                            }{" "}
                            BNB
                          </div>
                        </div>

                        <div>
                          <div style={styles.muted}>
                            BNB requis dans la trésorerie
                          </div>
                          <div style={styles.value}>
                            {
                              check.data.estimatedGas
                                .treasuryRequiredBNB
                            }{" "}
                            BNB
                          </div>
                        </div>

                        <div>
                          <div style={styles.muted}>
                            BNB disponibles dans la trésorerie
                          </div>
                          <div style={styles.value}>
                            {
                              check.data.estimatedGas
                                .treasuryAvailableBNB
                            }{" "}
                            BNB
                          </div>
                        </div>

                        <div>
                          <div style={styles.muted}>
                            Adresse de destination
                          </div>
                          <div
                            style={{
                              ...styles.value,
                              fontSize: 11,
                            }}
                          >
                            {check.data.destinationAddress}
                          </div>
                        </div>
                      </div>

                      <p
                        style={{
                          color: "#55d6a5",
                          fontSize: 12,
                          marginTop: 16,
                        }}
                      >
                        Lecture seule confirmée. Aucune transaction
                        envoyée.
                      </p>
                    </>
                  )}
                </div>
              )}
            </article>
          );
        })
      )}
    </section>
  );
}
