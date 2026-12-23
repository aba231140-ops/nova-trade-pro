
"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  loginUser,
  registerUser,
  resetUserPassword,
} from "@/lib/auth";
import { Activity, ArrowRight, Eye, EyeOff, LockKeyhole, Mail, UserRound } from "lucide-react";

export default function ConnexionPage() {
  const router = useRouter();
  const [mode, setMode] = useState("login");
    useEffect(() => {
    const requestedMode = new URLSearchParams(window.location.search).get("mode");

    if (requestedMode === "register") {
      setMode("register");
    }
  }, []);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [resetMode, setResetMode] = useState(false);
const [resetEmail, setResetEmail] = useState("");
const [resetLoading, setResetLoading] = useState(false);
const [resetMessage, setResetMessage] = useState("");
    async function handlePasswordReset(event) {
    event.preventDefault();
    setResetLoading(true);
    setResetMessage("");

    try {
      await resetUserPassword(resetEmail);
      setResetMessage(
        "Un lien de réinitialisation a été envoyé à votre adresse e-mail."
      );
    } catch (err) {
      setResetMessage(
        err.code === "auth/invalid-email"
          ? "Adresse e-mail invalide."
          : "Impossible d'envoyer le lien. Vérifiez votre adresse e-mail."
      );
    } finally {
      setResetLoading(false);
    }
    }

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setLoading(true);

    try {
      if (mode === "register") {
        if (name.trim().length < 2) {
          throw new Error("Entre un nom d'au moins 2 caractères.");
        }
        if (password.length < 6) {
          throw new Error("Le mot de passe doit contenir au moins 6 caractères.");
        }
        await registerUser(name, email, password);
      } else {
        await loginUser(email, password);
      }

      router.push("/");
    } catch (err) {
      const messages = {
        "auth/email-already-in-use": "Cette adresse e-mail possède déjà un compte.",
        "auth/invalid-email": "L'adresse e-mail n'est pas valide.",
        "auth/invalid-credential": "Adresse e-mail ou mot de passe incorrect.",
        "auth/user-not-found": "Aucun compte ne correspond à cette adresse.",
        "auth/weak-password": "Le mot de passe est trop faible.",
        "auth/too-many-requests": "Trop de tentatives. Réessaie plus tard.",
      };

      setError(messages[err.code] || err.message || "Une erreur est survenue.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="auth-page">
      <div className="auth-glow auth-glow-one" />
      <div className="auth-glow auth-glow-two" />

      <a href="/" className="auth-brand">
        <span className="auth-brand-icon"><Activity size={24} /></span>
        <span>NOVA<span className="auth-brand-accent">TRADE</span><small>PRO TERMINAL</small></span>
      </a>

      <section className="auth-card">
        <div className="auth-symbol"><LockKeyhole size={23} /></div>
        <div className="auth-eyebrow">YOUR NEXT FINANCIAL ERA</div>
        <h1>{mode === "login" ? "Bienvenue." : "Rejoignez NOVA."}</h1>
        <p className="auth-description">
          {mode === "login"
            ? "Connectez-vous à votre espace de trading."
            : "Créez votre compte pour découvrir NOVA TRADE PRO."}
        </p>
    {!resetMode && (
  <>

        <div className="auth-tabs">
          <button
            type="button"
            className={mode === "login" ? "selected" : ""}
            onClick={() => { setMode("login"); setError(""); }}
          >
            Connexion
          </button>
          <button
            type="button"
            className={mode === "register" ? "selected" : ""}
            onClick={() => { setMode("register"); setError(""); }}
          >
            Inscription
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          {mode === "register" && (
            <label className="auth-field">
              <span>Nom complet</span>
              <div className="auth-input-wrap">
                <UserRound size={18} />
                <input
                  type="text"
                  placeholder="Votre nom"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoComplete="name"
                  required
                />
              </div>
            </label>
          )}

          <label className="auth-field">
            <span>Adresse e-mail</span>
            <div className="auth-input-wrap">
              <Mail size={18} />
              <input
                type="email"
                placeholder="nom@exemple.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                required
              />
            </div>
          </label>

          <label className="auth-field">
            <span>Mot de passe</span>
            <div className="auth-input-wrap">
              <LockKeyhole size={18} />
              <input
                type={showPassword ? "text" : "password"}
                placeholder="6 caractères minimum"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={mode === "login" ? "current-password" : "new-password"}
                required
                minLength={6}
              />
              <button
                type="button"
                className="password-toggle"
                onClick={() => setShowPassword(!showPassword)}
                aria-label="Afficher ou masquer le mot de passe"
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </label>
{mode === "login" && (
  <button
    type="button"
    className="forgot-password-link"
    onClick={() => {
      setResetEmail(email);
      setResetMessage("");
      setResetMode(true);
    }}
  >
    Mot de passe oublié ?
  </button>
)}

          {error && <div className="auth-error" role="alert">{error}</div>}

          <button className="auth-submit" type="submit" disabled={loading}>
            {loading ? "Veuillez patienter..." : mode === "login" ? "Accéder à mon espace" : "Créer mon compte"}
            {!loading && <ArrowRight size={18} />}
          </button>
        </form>
             )}
              {resetMode && (
  <form onSubmit={handlePasswordReset}>
    <label className="auth-field">
      <span>Adresse e-mail de récupération</span>
      <div className="auth-input-wrap">
        <Mail size={18} />
        <input
          type="email"
          value={resetEmail}
          onChange={(e) => setResetEmail(e.target.value)}
          placeholder="nom@exemple.com"
          required
        />
      </div>
    </label>

    {resetMessage && (
      <div className="auth-error" role="status">
        {resetMessage}
      </div>
    )}

    <button
      className="auth-submit"
      type="submit"
      disabled={resetLoading}
    >
      {resetLoading ? "Envoi en cours..." : "Envoyer le lien de réinitialisation"}
    </button>

    <button
      type="button"
      className="forgot-password-link"
      onClick={() => {
        setResetMode(false);
        setResetMessage("");
      }}
    >
      Retour à la connexion
    </button>
  </form>
)}

        <div className="auth-security">
          <LockKeyhole size={14} />
          Authentification sécurisée par Firebase
        </div>
      </section>

      <footer className="auth-footer">
        © 2026 NOVA TRADE PRO · ENVIRONNEMENT DÉMO
      </footer>
    </main>
  );
}
