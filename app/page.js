
"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import {
  Activity,
  Bell,
  ChartNoAxesCombined,
  ChevronDown,
  Globe2,
  LayoutDashboard,
  Menu,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
    Wallet,
  UserRound,
  X,
} from "lucide-react";

import {
  observeAuth,
  logoutUser,
  updateUserName,
  updateUserEmail,
} from "@/lib/auth";

import TradingPanel from "./trading-panel";
import PortfolioPanel from "./portfolio-panel";
import ActivityPanel from "./activity-panel";
import LiveAccountPanel from "./live-account-panel";
import AdminPanel from "./admin-panel";
import { subscribeToMarketPrices } from "@/lib/trading";
import MarketsPanel from "./markets-panel";


const markets = [
  { name: "Bitcoin", symbol: "BTC/USDT", asset: "BTC", color: "#F7931A", icon: "₿" },
  { name: "Ethereum", symbol: "ETH/USDT", asset: "ETH", color: "#8295F7", icon: "Ξ" },
  { name: "Solana", symbol: "SOL/USDT", asset: "SOL", color: "#9B8CFF", icon: "◎" },
  { name: "BNB", symbol: "BNB/USDT", asset: "BNB", color: "#F3BA2F", icon: "◆" },
];

function formatMarketPrice(value) {
  if (!Number.isFinite(value) || value <= 0) return "--";

  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 8,
  }).format(value);
}


function SectionTitle({ children, action }) {
  return (
    <div className="section-title">
      <h2>{children}</h2>
      {action && (
        <button className="text-action">
          {action} <span>↗</span>
        </button>
      )}
    </div>
  );
}

export default function Home() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [activePage, setActivePage] = useState("dashboard");
  const [selectedMarket, setSelectedMarket] = useState("BTC");
  const [user, setUser] = useState(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [authLoading, setAuthLoading] = useState(true);
  const [logoutLoading, setLogoutLoading] = useState(false);
  const [profileName, setProfileName] = useState("");
const [nameSaving, setNameSaving] = useState(false);
const [nameMessage, setNameMessage] = useState("");
  const [newEmail, setNewEmail] = useState("");
const [emailPassword, setEmailPassword] = useState("");
const [emailSaving, setEmailSaving] = useState(false);
const [emailMessage, setEmailMessage] = useState("");
  const [nameMessageType, setNameMessageType] = useState("");
  const [marketPrices, setMarketPrices] = useState({});
const [marketFresh, setMarketFresh] = useState(false);
const [marketUpdatedAt, setMarketUpdatedAt] = useState(null);
const [marketSources, setMarketSources] = useState({});

    
  // Surveillance de la session utilisateur
  useEffect(() => {
    const unsubscribe = observeAuth((currentUser) => {
      setUser(currentUser);
      setProfileName(currentUser?.displayName || "");
      setAuthLoading(false);
    });

    return () => unsubscribe();
  }, []);
    // Vérification du rôle administrateur
  useEffect(() => {
    let active = true;

    async function checkAdmin() {
      if (!user) {
        if (active) setIsAdmin(false);
        return;
      }

      try {
        const tokenResult = await user.getIdTokenResult(true);

        if (active) {
          setIsAdmin(tokenResult.claims.admin === true);
        }
      } catch (error) {
        console.error("Erreur de vérification administrateur :", error);

        if (active) {
          setIsAdmin(false);
        }
      }
    }

    checkAdmin();

    return () => {
      active = false;
    };
  }, [user]);

  // Abonnement unique aux cours publics Firestore
  useEffect(() => {
    const unsubscribe = subscribeToMarketPrices({
      onPrices: (market) => {
        setMarketPrices(market.prices || {});
        setMarketFresh(market.isFresh);
        setMarketUpdatedAt(market.updatedAt);
        setMarketSources(market.sources || {});
      },
      onError: (error) => {
        console.error("Erreur du flux de marché :", error);
        setMarketFresh(false);
      },
    });

    return () => unsubscribe();
  }, []);


  async function handleLogout() {
  if (logoutLoading) return;

  const confirmed = window.confirm(
    "Voulez-vous vraiment vous déconnecter de NOVA TRADE PRO ?"
  );

  if (!confirmed) return;

  setLogoutLoading(true);

  try {
    await logoutUser();
  } catch (error) {
    console.error("Erreur de déconnexion :", error);
    alert("La déconnexion a échoué. Veuillez réessayer.");
  } finally {
    setLogoutLoading(false);
  }
  }
  async function handleNameUpdate(event) {
  event.preventDefault();

  if (nameSaving) return;

  setNameSaving(true);
  setNameMessage("");

  try {
  const updatedUser = await updateUserName(profileName);
  setUser(updatedUser);
  setNameMessageType("success");
  setNameMessage("Votre nom a été mis à jour.");
} catch (error) {
  setNameMessageType("error");
  setNameMessage(error.message || "Impossible de modifier le nom.");
} finally {
  setNameSaving(false);
}
}

async function handleEmailUpdate(event) {
  event.preventDefault();

  if (emailSaving) return;

  setEmailSaving(true);
  setEmailMessage("");

  try {
    await updateUserEmail(newEmail, emailPassword);

    setEmailMessage(
      "Un e-mail de vérification a été envoyé à votre nouvelle adresse."
    );

    setEmailPassword("");
  } catch (error) {
    setEmailMessage(
      error.code === "auth/wrong-password" ||
      error.code === "auth/invalid-credential"
        ? "Mot de passe incorrect."
        : error.code === "auth/email-already-in-use"
          ? "Cette adresse e-mail est déjà utilisée."
          : error.message || "Impossible de modifier l'adresse e-mail."
    );
  } finally {
    setEmailSaving(false);
  }
  }

  const displayName = user
    ? user.displayName || user.email || "Utilisateur NOVA"
    : "Visiteur";

  return (
    <main className="nova-app">
      <aside className={`sidebar ${menuOpen ? "sidebar-open" : ""}`}>
        <div className="brand">
          <div className="brand-mark">
            <Activity size={23} />
          </div>
          <div>
            <strong>NOVA<span>TRADE</span></strong>
            <small>PRO TERMINAL</small>
          </div>
          <button
            className="mobile-close"
            onClick={() => setMenuOpen(false)}
            aria-label="Fermer le menu"
          >
            <X />
          </button>
        </div>

        <div className="workspace-label">WORKSPACE</div>

        <nav className="navigation">
  <button
    className={`nav-link ${activePage === "dashboard" ? "active" : ""}`}
    onClick={() => {
      setActivePage("dashboard");
      setMenuOpen(false);
    }}
  >
    <LayoutDashboard size={19} /> Tableau de bord
  </button>

  <button
    className={`nav-link ${activePage === "markets" ? "active" : ""}`}
    onClick={() => {
      setActivePage("markets");
      setMenuOpen(false);
    }}
  >
    <ChartNoAxesCombined size={19} /> Marchés
  </button>

  <button
    className={`nav-link ${activePage === "portfolio" ? "active" : ""}`}
    onClick={() => {
      setActivePage("portfolio");
      setMenuOpen(false);
    }}
  >
    <Wallet size={19} /> Portefeuille
  </button>

  
  <button
    className={`nav-link ${activePage === "activity" ? "active" : ""}`}
    onClick={() => {
      setActivePage("activity");
      setMenuOpen(false);
    }}
  >
    <Activity size={19} /> Activité
  </button>

  <button
    className={`nav-link ${activePage === "live" ? "active" : ""}`}
    onClick={() => {
      setActivePage("live");
      setMenuOpen(false);
    }}
  >
    <Wallet size={19} /> Live Account
  </button>
      {isAdmin && (
    <button
      className={`nav-link ${activePage === "admin" ? "active" : ""}`}
      onClick={() => {
        setActivePage("admin");
        setMenuOpen(false);
      }}
    >
      <ShieldCheck size={19} /> Administration
    </button>
  )}
</nav>
    

        <div className="workspace-label tools-label">PLATEFORME</div>

        <nav className="navigation">
          <a className="nav-link" href="#markets">
            <Globe2 size={19} /> Multi-marchés
          </a>
          <a className="nav-link" href="#ai">
            <Sparkles size={19} /> NOVA Intelligence
            <span className="new-tag">AI</span>
          </a>
          <a className="nav-link" href="#security">
            <ShieldCheck size={19} /> Sécurité
          </a>
          <a className="nav-link" href="#settings">
            <Settings size={19} /> Paramètres
          </a>
                        <a className="nav-link" href="#profile">
            <UserRound size={19} /> Profil
          </a>
        </nav>

        <div className="sidebar-bottom">
          <div className="upgrade-card">
            <div className="upgrade-icon">
              <Sparkles size={18} />
            </div>
            <strong>Explorez NOVA PRO</strong>
            <p>Découvrez les outils avancés de trading.</p>
            <button onClick={() => alert("Les fonctionnalités avancées seront bientôt disponibles.")}>
              Découvrir <span>→</span>
            </button>
          </div>

          <div className="profile-mini">
            <div className="avatar">
              {user ? (displayName.charAt(0).toUpperCase()) : "N"}
            </div>
            <div>
              <strong>{authLoading ? "Chargement..." : displayName}</strong>
              <small>
                {authLoading
                  ? "Vérification du compte"
                  : user
                    ? "Compte connecté"
                    : "Mode démonstration"}
              </small>
            </div>
            <ChevronDown size={16} />
          </div>
        </div>
      </aside>

      {menuOpen && (
        <button
          className="mobile-overlay"
          onClick={() => setMenuOpen(false)}
          aria-label="Fermer le menu"
        />
      )}

      <section className="main-content">
        <header className="topbar">
          <div className="topbar-left">
            <button
              className="menu-toggle"
              onClick={() => setMenuOpen(true)}
              aria-label="Ouvrir le menu"
            >
              <Menu />
            </button>
            <div className="breadcrumb">
              Workspace <span>/</span> <strong>Vue générale</strong>
            </div>
          </div>

          <div className="topbar-actions">
            <div className="market-status">
              <span /> Marchés en observation
            </div>

            <button className="icon-button" aria-label="Rechercher">
              <Search size={19} />
            </button>

            <button className="icon-button notification-button" aria-label="Notifications">
              <Bell size={19} />
              <i />
            </button>
                

            <a
  className="top-avatar"
  href="#profile"
  aria-label="Ouvrir mon profil"
  title="Mon profil"
>
  {user ? displayName.charAt(0).toUpperCase() : "N"}
</a>
          </div>
        </header>

        
{activePage !== "portfolio" &&
 activePage !== "activity" &&
 activePage !== "live" &&
 activePage !== "admin" && (
   
  <div className="dashboard">
          <div className="welcome-row">
  {activePage !== "markets" && (
    <>
      <div>
        <div className="eyebrow">
          <span className="eyebrow-line" />
          NEXT GENERATION FINANCE
        </div>

        <h1>
          Votre univers <span className="gradient-text">financier.</span>
        </h1>

        <p>
          Analysez les marchés. Explorez les opportunités. Gardez le contrôle.
        </p>
      </div>

      <div className="demo-indicator">
        <span /> ENVIRONNEMENT DÉMO
      </div>
    </>
  )}
</div>


                      {activePage !== "markets" && (
  <TradingPanel
  user={user}
  initialSymbol={selectedMarket}
/>
)}

          <section className="markets-section" id="markets">
            <SectionTitle action="Tous les marchés">
              Marchés surveillés
            </SectionTitle>

            <div className="market-grid">
              {markets.map((market) => {
  const price = marketPrices[market.asset];

  return (
    <article className="market-card" key={market.symbol}>
      <div className="market-card-top">
        <div
          className="coin-icon"
          style={{
            color: market.color,
            borderColor: `${market.color}35`,
          }}
        >
          {market.icon}
        </div>

        <span className={`change ${marketFresh ? "positive" : "negative"}`}>
          {marketFresh ? "● LIVE" : "INDISPONIBLE"}
        </span>
      </div>

      <strong>{market.name}</strong>
      <small>{market.symbol}</small>

      <div className="market-price">
        {price > 0 ? `$${formatMarketPrice(price)}` : "--"}
      </div>

      <small>
        {marketSources[market.asset] === "okx-public-spot"
          ? "Source : OKX Public Spot"
          : marketSources[market.asset] === "binance-public-spot"
            ? "Source : Binance Public Spot"
            : "Flux de marché public"}
      </small>
    </article>
  );
})}
            </div>

            <p className="data-note">
  {marketFresh
    ? `Flux public actif · Dernière mise à jour : ${
        marketUpdatedAt
          ? marketUpdatedAt.toLocaleTimeString("fr-FR")
          : "Synchronisation..."
      }`
    : "Flux de marché indisponible ou données trop anciennes. Les cours ne sont pas considérés comme actuels."}
</p>
          </section>

          {activePage !== "markets" && (
  <>

            <section className="ai-section" id="ai">
              <div className="ai-card">
                <div className="ai-orb">
                  <Sparkles size={25} />
                </div>

                <div className="ai-label">NOVA INTELLIGENCE</div>

                <h2>
                  Le marché évolue.<br />
                  <span>Restez éclairé.</span>
                </h2>

                <p>
                  Un espace d'analyse intelligent pour explorer les tendances
                  et mieux comprendre les marchés.
                </p>

                <button onClick={() => alert("NOVA Intelligence sera activé dans une prochaine étape.")}>
                  Explorer l'assistant <span>→</span>
                </button>

                <div className="ai-decoration">N</div>
              </div>
            </section>
                              <section className="profile-section" id="profile">
            <div className="profile-card">
              <div className="profile-heading">
                <div className="profile-heading-icon">
                  <UserRound size={24} />
                </div>
                <div>
                  <h2>Mon profil</h2>
                  <p>Gérez votre accès à NOVA TRADE PRO.</p>
                </div>
              </div>

              <div className="profile-details">
                <div className="profile-avatar-large">
                  {user ? displayName.charAt(0).toUpperCase() : "N"}
                </div>

                <div>
                  <strong>{authLoading ? "Chargement..." : displayName}</strong>
                  <p>
                    {authLoading
                      ? "Vérification du compte..."
                      : user
                        ? user.email
                        : "Vous utilisez actuellement le mode démonstration."}
                  </p>
                  <span className="profile-status">
                    {authLoading
                      ? "Vérification en cours"
                      : user
                        ? "Compte connecté"
                        : "Visiteur"}
                  </span>
                                      {user?.metadata?.creationTime && (
  <p className="profile-created">
    Membre depuis le{" "}
    {new Date(user.metadata.creationTime).toLocaleDateString(
      "fr-FR",
      {
        day: "numeric",
        month: "long",
        year: "numeric",
      }
    )}
  </p>
)}

{user?.metadata?.lastSignInTime && (
  <p className="profile-created">
    Dernière connexion :{" "}
    {new Date(user.metadata.lastSignInTime).toLocaleDateString(
      "fr-FR",
      {
        day: "numeric",
        month: "long",
        year: "numeric",
      }
    )}
   </p>
)}
                </div>
              </div>
                  {user && (
  <form className="profile-name-form" onSubmit={handleNameUpdate}>
    <label htmlFor="profileName">Nom du profil</label>

    <div className="profile-name-controls">
      <input
        id="profileName"
        type="text"
        value={profileName}
        onChange={(event) => {
  setProfileName(event.target.value);
  setNameMessage("");
  setNameMessageType("");
}}
        placeholder="Votre nom"
        minLength={2}
        maxLength={40}
        required
      />

      <button
        type="submit"
        className="profile-save-name"
        disabled={nameSaving || profileName.trim().length < 2}
      >
        {nameSaving ? "Enregistrement..." : "Enregistrer"}
      </button>
    </div>

    {nameMessage && (
  <p className={`profile-name-message ${nameMessageType}`}>
    {nameMessage}
  </p>
)}
  </form>
)}
  {user && (
  <form className="profile-email-form" onSubmit={handleEmailUpdate}>
    <h3>Modifier mon adresse e-mail</h3>

    <label htmlFor="newEmail">Nouvelle adresse e-mail</label>
    <input
      id="newEmail"
      type="email"
      value={newEmail}
      onChange={(event) => {
        setNewEmail(event.target.value);
        setEmailMessage("");
      }}
      placeholder="nouvelle@email.com"
      required
    />

    <label htmlFor="emailPassword">Mot de passe actuel</label>
    <input
      id="emailPassword"
      type="password"
      value={emailPassword}
      onChange={(event) => {
        setEmailPassword(event.target.value);
        setEmailMessage("");
      }}
      placeholder="Votre mot de passe"
      required
    />

    <button
      type="submit"
      className="profile-save-name"
      disabled={emailSaving || !newEmail.trim() || !emailPassword}
    >
      {emailSaving ? "Vérification..." : "Vérifier la nouvelle adresse"}
    </button>

    {emailMessage && (
      <p className="profile-name-message">{emailMessage}</p>
    )}
  </form>
)}

              <div className="profile-actions">
                {!authLoading && (
                  user ? (
                    <button
                      className="profile-logout"
                      onClick={handleLogout}
                      disabled={logoutLoading}
                    >
                      {logoutLoading ? "Déconnexion..." : "Déconnexion"}
                    </button>
                  ) : (
                    <>
                      <Link className="profile-login" href="/connexion">
                        Connexion
                      </Link>
                      <Link className="profile-register" href="/connexion?mode=register">
  Inscription
</Link>
                    </>
                  )
                )}
              </div>
            </div>
          </section>

                    <footer className="footer">
            <span>© 2026 NOVA TRADE PRO</span>
            <span>
              <ShieldCheck size={14} /> Mode démonstration · Aucun fonds réel
            </span>
            <span>Conçu pour la nouvelle génération.</span>
          </footer>
                      </>
)}
        </div>
      )}

      {activePage === "portfolio" && (
        <div className="dashboard">
          <PortfolioPanel user={user} />
        </div>
      )}

      {activePage === "live" && (
        <div className="dashboard">
          <LiveAccountPanel user={user} />
        </div>
      )}
      

      {activePage === "activity" && (
        <div className="dashboard">
          <ActivityPanel user={user} />
        </div>
      )}
      {activePage === "admin" && isAdmin && (
        <div className="dashboard">
          <AdminPanel user={user} />
        </div>
      )}
      </section>
    </main>
  );
}

