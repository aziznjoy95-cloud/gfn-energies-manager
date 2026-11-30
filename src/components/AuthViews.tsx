import React, { useState } from 'react';
import { KeyRound, Lock, ShieldCheck, SunMedium, UserCheck } from 'lucide-react';
import { apiClient, ApiError, setAuthToken } from '../lib/api';
import type { AuthenticatedSessionUser } from '../shared/types';

const HERO_IMAGE = '/src/assets/images/hero_solar_plant_1796027641217.jpg';

interface BootstrapViewProps {
  minPasswordLength: number;
  onAuthenticated: (user: AuthenticatedSessionUser, mfaSecret?: string | null) => void;
}

export function BootstrapView({ minPasswordLength, onAuthenticated }: BootstrapViewProps) {
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('admin@gfn-energies.cm');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [enableMfa, setEnableMfa] = useState(false);
  const [seedDemoTeam, setSeedDemoTeam] = useState(true);
  const [demoTeamPassword, setDemoTeamPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password !== confirmPassword) {
      setError('Les deux mots de passe du Super Administrateur ne correspondent pas.');
      return;
    }
    if (password.length < minPasswordLength) {
      setError(`Le mot de passe doit contenir au moins ${minPasswordLength} caractères.`);
      return;
    }
    if (seedDemoTeam && demoTeamPassword.length < minPasswordLength) {
      setError(
        `Veuillez définir un mot de passe initial (au moins ${minPasswordLength} caractères) pour les comptes de l'équipe métier.`,
      );
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiClient.bootstrap({
        full_name: fullName,
        email,
        password,
        enable_mfa: enableMfa,
        seed_demo_team: seedDemoTeam,
        demo_team_password: seedDemoTeam ? demoTeamPassword : undefined,
      });
      setAuthToken(res.token);
      onAuthenticated(res.user, res.mfa_secret);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Échec du Bootstrap initial.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div data-testid="bootstrap-screen" className="min-h-screen grid lg:grid-cols-12 bg-slate-50">
      <div className="lg:col-span-5 relative bg-slate-900 text-white flex flex-col justify-between p-8 lg:p-12 overflow-hidden">
        <img
          src={HERO_IMAGE}
          alt="Centrale solaire GFN ENERGIES SARL à Douala"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-35"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-900/80 to-slate-900/60" />

        <div className="relative z-10">
          <div className="flex items-center gap-2.5 text-amber-400">
            <SunMedium className="h-6 w-6" />
            <span className="font-display text-sm font-semibold tracking-wide">
              GFN ENERGIES SARL
            </span>
          </div>
          <h1 className="mt-8 font-display text-3xl lg:text-4xl font-bold tracking-tight text-balance">
            Initialisation sécurisée de GFN ENERGIES MANAGER
          </h1>
          <p className="mt-4 text-sm text-slate-300 leading-relaxed max-w-md">
            Procédure unique de création du compte Super Administrateur. Une fois validée, cette
            interface de Bootstrap est verrouillée définitivement et journalisée dans l'audit.
          </p>
        </div>

        <div className="relative z-10 mt-10 pt-6 border-t border-slate-700/70 space-y-2 text-xs text-slate-300">
          <p className="font-medium text-white">Gouvernance validée · Version 1.1</p>
          <p>Séparation stricte : Super Administrateur (Système) / Directeur Général (Entreprise)</p>
          <p>Fuseau horaire Africa/Douala · Devise XAF · Mode terrain hors connexion</p>
        </div>
      </div>

      <div className="lg:col-span-7 flex items-center justify-center p-6 lg:p-12">
        <div className="w-full max-w-xl bg-white border border-slate-200 rounded-xl p-8">
          <div className="mb-6">
            <p className="text-xs font-medium text-amber-700">Étape unique d'installation</p>
            <h2 className="mt-1 font-display text-2xl font-bold text-slate-900">
              Créer le Super Administrateur fondateur
            </h2>
          </div>

          {error && (
            <div
              role="alert"
              className="mb-5 p-3.5 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800"
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="boot-fullname" className="block text-sm font-medium text-slate-700 mb-1">
                  Nom complet
                </label>
                <input
                  id="boot-fullname"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Ex. Aziz Njoya"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-600"
                />
              </div>
              <div>
                <label htmlFor="boot-email" className="block text-sm font-medium text-slate-700 mb-1">
                  E-mail professionnel
                </label>
                <input
                  id="boot-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-600"
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="boot-password" className="block text-sm font-medium text-slate-700 mb-1">
                  Mot de passe personnel
                </label>
                <input
                  id="boot-password"
                  type="password"
                  required
                  minLength={minPasswordLength}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={`Min. ${minPasswordLength} caractères`}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-600"
                />
              </div>
              <div>
                <label htmlFor="boot-confirm" className="block text-sm font-medium text-slate-700 mb-1">
                  Confirmer le mot de passe
                </label>
                <input
                  id="boot-confirm"
                  type="password"
                  required
                  minLength={minPasswordLength}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-600"
                />
              </div>
            </div>

            <div className="pt-2 border-t border-slate-200 space-y-3">
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={enableMfa}
                  onChange={(e) => setEnableMfa(e.target.checked)}
                  className="mt-1 h-4 w-4 accent-amber-600"
                />
                <span className="text-sm text-slate-700">
                  Activer immédiatement l'authentification multifacteur (MFA TOTP) sur ce compte
                </span>
              </label>

              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={seedDemoTeam}
                  onChange={(e) => setSeedDemoTeam(e.target.checked)}
                  className="mt-1 h-4 w-4 accent-amber-600"
                />
                <span className="text-sm text-slate-700">
                  Créer les profils métiers initiaux (Directeur Général, Ingénieur, Chef de chantier,
                  Technicien, Comptable) et les données opérationnelles de référence
                </span>
              </label>

              {seedDemoTeam && (
                <div className="pl-7">
                  <label htmlFor="boot-team-pwd" className="block text-xs font-medium text-slate-700 mb-1">
                    Mot de passe initial attribué aux comptes de l'équipe métier
                  </label>
                  <input
                    id="boot-team-pwd"
                    type="password"
                    required={seedDemoTeam}
                    minLength={minPasswordLength}
                    value={demoTeamPassword}
                    onChange={(e) => setDemoTeamPassword(e.target.value)}
                    placeholder={`Définir un mot de passe initial (min. ${minPasswordLength} car.)`}
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-600"
                  />
                  <p className="mt-1 text-xs text-slate-500">
                    Comptes créés : dg@gfn-energies.cm, ingenieur@gfn-energies.cm, technicien@gfn-energies.cm,
                    chef@gfn-energies.cm, comptable@gfn-energies.cm
                  </p>
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2"
            >
              <ShieldCheck className="h-4 w-4" />
              <span>{submitting ? 'Initialisation en cours...' : 'Exécuter le Bootstrap et verrouiller'}</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

interface LoginViewProps {
  onAuthenticated: (user: AuthenticatedSessionUser) => void;
}

export function LoginView({ onAuthenticated }: LoginViewProps) {
  const [tab, setTab] = useState<'login' | 'activate'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mfaRequired, setMfaRequired] = useState(false);
  const [totpCode, setTotpCode] = useState('');

  const [inviteToken, setInviteToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [activationMessage, setActivationMessage] = useState<string | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiClient.login({
        email,
        password,
        totp_code: mfaRequired ? totpCode : undefined,
      });
      if (res.mfa_required) {
        setMfaRequired(true);
        setSubmitting(false);
        return;
      }
      if (res.token && res.user) {
        setAuthToken(res.token);
        onAuthenticated(res.user);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Échec de connexion.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setActivationMessage(null);
    setSubmitting(true);
    try {
      const res = await apiClient.activateAccount({
        token: inviteToken,
        new_password: newPassword,
      });
      setActivationMessage(
        `Mot de passe défini pour ${res.email}. Vous pouvez maintenant vous connecter.`,
      );
      setEmail(res.email);
      setInviteToken('');
      setNewPassword('');
      setTab('login');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Impossible d\'activer ce lien.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div data-testid="login-screen" className="min-h-screen grid lg:grid-cols-12 bg-slate-50">
      <div className="lg:col-span-6 relative bg-slate-900 text-white flex flex-col justify-between p-8 lg:p-14 overflow-hidden">
        <img
          src={HERO_IMAGE}
          alt="Installation photovoltaïque industrielle GFN ENERGIES"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-40"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-900/75 to-slate-900/50" />

        <div className="relative z-10">
          <div className="flex items-center gap-2.5 text-amber-400">
            <SunMedium className="h-6 w-6" />
            <span className="font-display text-sm font-semibold tracking-wide">
              GFN ENERGIES SARL
            </span>
          </div>
          <h1 className="mt-10 font-display text-3xl lg:text-4xl font-bold tracking-tight text-balance max-w-lg">
            GFN ENERGIES MANAGER
          </h1>
          <p className="mt-4 text-base text-slate-300 leading-relaxed max-w-md">
            Plateforme intégrée de pilotage des chantiers solaires, rapports terrain hors ligne,
            stocks, comptabilité XAF et contrôle d'accès granulaire.
          </p>
        </div>

        <div className="relative z-10 mt-10 pt-6 border-t border-slate-700/70 grid grid-cols-2 gap-6 text-xs text-slate-300">
          <div>
            <p className="font-semibold text-white">Contrôle à 3 niveaux</p>
            <p className="mt-1">Authentification · Permissions · Périmètre chantiers</p>
          </div>
          <div>
            <p className="font-semibold text-white">Traçabilité continue</p>
            <p className="mt-1">Fuseau Africa/Douala · Audit immuable</p>
          </div>
        </div>
      </div>

      <div className="lg:col-span-6 flex items-center justify-center p-6 lg:p-14">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-8">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg mb-6">
            <button
              type="button"
              onClick={() => {
                setTab('login');
                setError(null);
              }}
              className={`flex-1 py-2 px-3 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                tab === 'login' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Connexion sécurisée
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('activate');
                setError(null);
              }}
              className={`flex-1 py-2 px-3 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                tab === 'activate' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Activer / Réinitialiser
            </button>
          </div>

          {activationMessage && (
            <div className="mb-4 p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-800">
              {activationMessage}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800"
            >
              {error}
            </div>
          )}

          {tab === 'login' ? (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <h2 className="font-display text-xl font-bold text-slate-900">Accès collaborateur</h2>
                <p className="mt-1 text-xs text-slate-500">
                  Aucune inscription publique autorisée. Les comptes sont créés exclusivement par le
                  Super Administrateur.
                </p>
              </div>

              <div>
                <label htmlFor="login-email" className="block text-sm font-medium text-slate-700 mb-1">
                  Adresse e-mail professionnelle
                </label>
                <input
                  id="login-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="nom@gfn-energies.cm"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-600"
                />
              </div>

              <div>
                <label htmlFor="login-password" className="block text-sm font-medium text-slate-700 mb-1">
                  Mot de passe
                </label>
                <input
                  id="login-password"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-600"
                />
              </div>

              {mfaRequired && (
                <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-lg">
                  <label htmlFor="login-totp" className="block text-xs font-semibold text-amber-900 mb-1">
                    Code MFA à 6 chiffres (TOTP)
                  </label>
                  <input
                    id="login-totp"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                    placeholder="123456"
                    className="w-full px-3 py-2 font-mono text-sm border border-amber-300 bg-white rounded-md focus:outline-none focus:ring-2 focus:ring-amber-600"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2"
              >
                <Lock className="h-4 w-4" />
                <span>{submitting ? 'Vérification...' : mfaRequired ? 'Valider le code MFA' : 'Se connecter'}</span>
              </button>
            </form>
          ) : (
            <form onSubmit={handleActivate} className="space-y-4">
              <div>
                <h2 className="font-display text-xl font-bold text-slate-900">
                  Activation ou réinitialisation
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  Saisissez le jeton sécurisé transmis par votre Super Administrateur pour définir
                  votre mot de passe personnel.
                </p>
              </div>

              <div>
                <label htmlFor="act-token" className="block text-sm font-medium text-slate-700 mb-1">
                  Jeton d'activation / réinitialisation
                </label>
                <input
                  id="act-token"
                  type="text"
                  required
                  value={inviteToken}
                  onChange={(e) => setInviteToken(e.target.value)}
                  placeholder="Coller le jeton sécurisé"
                  className="w-full px-3.5 py-2.5 font-mono text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-600"
                />
              </div>

              <div>
                <label htmlFor="act-pwd" className="block text-sm font-medium text-slate-700 mb-1">
                  Nouveau mot de passe personnel
                </label>
                <input
                  id="act-pwd"
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Min. 8 caractères"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-600"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2"
              >
                <KeyRound className="h-4 w-4" />
                <span>{submitting ? 'Validation...' : 'Activer et enregistrer le mot de passe'}</span>
              </button>
            </form>
          )}

          <div className="mt-6 pt-4 border-t border-slate-100 flex items-center gap-2 text-xs text-slate-500">
            <UserCheck className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <span>Les sessions expirées ou comptes suspendus sont bloqués côté serveur.</span>
          </div>
        </div>
      </div>
    </div>
  );
}
