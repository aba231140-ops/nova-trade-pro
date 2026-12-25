
"use client";

import { useEffect, useState } from "react";
import { getLiveAccountState } from "@/lib/live-account";

export default function LiveAccountPanel({ user }) {
  const [account, setAccount] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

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

  const permissions = account?.permissions || {};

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
          <p style={{ color: "#8d9bb5", fontSize: "12px", letterSpacing: "2px" }}>
            ENVIRONNEMENT DE TRADING
          </p>
          <h1 style={{ fontSize: "28px", margin: "8px 0" }}>
            Live Account
          </h1>
          <p style={{ color: "#9aa8bf" }}>
            Espace indépendant du compte Demo.
          </p>
        </div>

        <span style={{
          border: "1px solid #b7791f",
          color: "#f6c76b",
          padding: "8px 14px",
          borderRadius: "20px",
          fontSize: "12px"
        }}>
          CONFIGURATION EN COURS
        </span>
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
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
            gap: "16px",
            marginBottom: "24px"
          }}>
            <div style={cardStyle}>
              <p style={mutedStyle}>STATUT DU COMPTE</p>
              <h2>{account.status === "setup" ? "Configuration" : account.status}</h2>
            </div>

            <div style={cardStyle}>
              <p style={mutedStyle}>ENVIRONNEMENT</p>
              <h2>{account.environment.toUpperCase()}</h2>
            </div>

            <div style={cardStyle}>
              <p style={mutedStyle}>DEVISE DE BASE</p>
              <h2>{account.baseCurrency}</h2>
            </div>

            <div style={cardStyle}>
              <p style={mutedStyle}>PRESTATAIRE</p>
              <h2>{account.provider || "Non configuré"}</h2>
            </div>
          </div>

          <div style={cardStyle}>
            <h2 style={{ marginTop: 0 }}>Autorisations du compte</h2>
            <p style={mutedStyle}>
              Ces fonctions resteront désactivées jusqu'à la configuration
              et la validation de l'infrastructure Live.
            </p>

            {[
              ["Trading réel", permissions.trading],
              ["Dépôts", permissions.deposits],
              ["Retraits", permissions.withdrawals]
            ].map(([label, enabled]) => (
              <div key={label} style={{
                display: "flex",
                justifyContent: "space-between",
                gap: "12px",
                padding: "14px 0",
                borderTop: "1px solid #263247"
              }}>
                <span>{label}</span>
                <span style={{
                  color: enabled ? "#69d6a4" : "#f0b65e",
                  fontWeight: 600
                }}>
                  {enabled ? "Activé" : "Désactivé"}
                </span>
              </div>
            ))}
          </div>

          <div style={{
            ...cardStyle,
            marginTop: "16px",
            borderColor: "#66502c"
          }}>
            <h3 style={{ marginTop: 0 }}>Protection des fonds</h3>
            <p style={{ color: "#aebbd0", lineHeight: 1.7 }}>
              Aucun dépôt, retrait ou ordre réel n'est autorisé à ce stade.
              Le compte Live est séparé du Demo Account. Aucun solde réel
              ou fictif n'est affiché ici.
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
