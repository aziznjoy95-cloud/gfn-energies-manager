import React, { useEffect, useState } from 'react';
import { KeyRound, ShieldCheck, Smartphone } from 'lucide-react';
import type {
  AuthenticatedSessionUser,
  LoginHistoryEntry,
  UserSessionInfo,
} from '../shared/types';
import { formatDoualaDateTime } from '../shared/types';
import { apiClient, ApiError } from '../lib/api';

interface PersonalSecurityViewProps {
  user: AuthenticatedSessionUser;
  onRefreshMe: () => Promise<void>;
}

export function PersonalSecurityView({ user, onRefreshMe }: PersonalSecurityViewProps) {
  const [loginHistory, setLoginHistory] = useState<LoginHistoryEntry[]>([]);
  const [sessions, setSessions] = useState<UserSessionInfo[]>([]);
  const [currentPwd, setCurrentPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');

  const [mfaSetupSecret, setMfaSetupSecret] = useState<string | null>(null);
  const [mfaSetupUri, setMfaSetupUri] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [disablePwd, setDisablePwd] = useState('');

  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const loadSecurity = async () => {
    try {
      const res = await apiClient.getMySecurity();
      setLoginHistory(res.login_history);
      setSessions(res.sessions);
    } catch {
      // handled gracefully
    }
  };

  useEffect(() => {
    void loadSecurity();
  }, []);

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    if (newPwd !== confirmPwd) {
      setError('Les deux nouveaux mots de passe ne correspondent pas.');
      return;
    }
    try {
      await apiClient.changeMyPassword({ current_password: currentPwd, new_password: newPwd });
      setCurrentPwd('');
      setNewPwd('');
      setConfirmPwd('');
      setSuccess('Votre mot de passe a été mis à jour.');
      await onRefreshMe();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Erreur lors du changement de mot de passe.');
    }
  };

  const handleStartMfa = async () => {
    setError(null);
    setSuccess(null);
    try {
      const res = await apiClient.setupMfa();
      setMfaSetupSecret(res.secret);
      setMfaSetupUri(res.otpauth_url);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Impossible d\'initialiser la MFA.');
    }
  };

  const handleVerifyMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      await apiClient.enableMfa(totpCode);
      setMfaSetupSecret(null);
      setMfaSetupUri(null);
      setTotpCode('');
      setSuccess('Authentification multifacteur (MFA) activée sur votre compte.');
      await onRefreshMe();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Code TOTP invalide.');
    }
  };

  const handleDisableMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      await apiClient.disableMfa(disablePwd);
      setDisablePwd('');
      setSuccess('MFA désactivée.');
      await onRefreshMe();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Désactivation impossible.');
    }
  };

  const handleRevokeSession = async (sessionId: string) => {
    setError(null);
    try {
      await apiClient.revokeMySession(sessionId);
      setSuccess('Session révoquée.');
      await loadSecurity();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Échec révocation.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="pb-5 border-b border-slate-200">
        <h1 className="font-display text-2xl font-bold text-slate-900">
          Mon espace sécurité personnelle
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Gérez votre mot de passe, l'authentification multifacteur (MFA), vos sessions actives et
          votre historique de connexion.
        </p>
      </div>

      {error && (
        <div role="alert" className="p-3.5 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800">
          {error}
        </div>
      )}
      {success && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-800">
          {success}
        </div>
      )}

      <div className="grid lg:grid-cols-2 gap-6">
        {/* Change Password */}
        <form onSubmit={handleChangePassword} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-amber-600" />
            <h2 className="font-display text-base font-bold text-slate-900">
              Changer mon mot de passe
            </h2>
          </div>
          <div>
            <label htmlFor="sp-curr" className="block text-xs font-medium text-slate-700 mb-1">
              Mot de passe actuel
            </label>
            <input
              id="sp-curr"
              type="password"
              required
              value={currentPwd}
              onChange={(e) => setCurrentPwd(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="sp-new" className="block text-xs font-medium text-slate-700 mb-1">
                Nouveau mot de passe
              </label>
              <input
                id="sp-new"
                type="password"
                required
                minLength={8}
                value={newPwd}
                onChange={(e) => setNewPwd(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="sp-conf" className="block text-xs font-medium text-slate-700 mb-1">
                Confirmer
              </label>
              <input
                id="sp-conf"
                type="password"
                required
                minLength={8}
                value={confirmPwd}
                onChange={(e) => setConfirmPwd(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          <button
            type="submit"
            className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold rounded-lg"
          >
            Mettre à jour le mot de passe
          </button>
        </form>

        {/* MFA Setup */}
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Smartphone className="h-4 w-4 text-amber-600" />
              <h2 className="font-display text-base font-bold text-slate-900">
                Authentification multifacteur (MFA TOTP)
              </h2>
            </div>
            <span className={`text-xs font-semibold ${user.mfa_enabled ? 'text-emerald-700' : 'text-slate-500'}`}>
              {user.mfa_enabled ? 'Activée' : 'Désactivée'}
            </span>
          </div>

          {!user.mfa_enabled ? (
            !mfaSetupSecret ? (
              <div className="space-y-3">
                <p className="text-sm text-slate-600">
                  Protégez votre compte avec une vérification TOTP à 6 chiffres (compatible Google
                  Authenticator, Authy ou FreeOTP).
                </p>
                <button
                  type="button"
                  onClick={handleStartMfa}
                  className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold rounded-lg inline-flex items-center gap-2"
                >
                  <ShieldCheck className="h-4 w-4" />
                  <span>Configurer la MFA</span>
                </button>
              </div>
            ) : (
              <form onSubmit={handleVerifyMfa} className="space-y-3">
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs">
                  <p className="font-semibold text-slate-800">Clé secrète Base32 à enregistrer :</p>
                  <p className="mt-1 font-mono text-sm text-slate-900 select-all">{mfaSetupSecret}</p>
                  {mfaSetupUri && (
                    <p className="mt-1 font-mono text-[11px] text-slate-500 break-all">{mfaSetupUri}</p>
                  )}
                </div>
                <div>
                  <label htmlFor="mfa-code" className="block text-xs font-medium text-slate-700 mb-1">
                    Saisissez le code à 6 chiffres généré pour confirmer
                  </label>
                  <input
                    id="mfa-code"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                    placeholder="123456"
                    className="w-full px-3 py-2 font-mono text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <button
                  type="submit"
                  className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold rounded-lg"
                >
                  Vérifier et activer
                </button>
              </form>
            )
          ) : (
            <form onSubmit={handleDisableMfa} className="space-y-3">
              <p className="text-sm text-slate-600">
                La protection TOTP est active sur votre compte.
              </p>
              <div className="flex gap-2">
                <input
                  type="password"
                  required
                  aria-label="Mot de passe actuel pour désactiver MFA"
                  value={disablePwd}
                  onChange={(e) => setDisablePwd(e.target.value)}
                  placeholder="Mot de passe actuel"
                  className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
                <button
                  type="submit"
                  className="px-4 py-2 border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 text-xs font-semibold rounded-lg"
                >
                  Désactiver
                </button>
              </div>
            </form>
          )}
        </div>
      </div>

      {/* Active Sessions */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h2 className="font-display text-base font-bold text-slate-900">Mes sessions</h2>
        </div>
        <div className="divide-y divide-slate-100">
          {sessions.map((s) => (
            <div key={s.id} className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
              <div>
                <p className="font-semibold text-slate-900">
                  {s.is_current ? 'Session actuelle' : 'Session appareil'} · {s.ip_address}
                </p>
                <p className="text-slate-500 mt-0.5">
                  Dernière activité : {formatDoualaDateTime(s.last_seen_at)} · {s.user_agent.slice(0, 70)}
                </p>
              </div>
              <div className="shrink-0">
                {s.is_revoked ? (
                  <span className="text-slate-400">Révoquée ({s.revoked_reason || 'Terminée'})</span>
                ) : s.is_current ? (
                  <span className="text-emerald-700 font-semibold">Active (en cours)</span>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleRevokeSession(s.id)}
                    className="px-3 py-1.5 border border-slate-300 rounded-md text-slate-700 hover:bg-slate-50 font-semibold"
                  >
                    Révoquer
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Own Login History */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h2 className="font-display text-base font-bold text-slate-900">
            Mon historique de connexion
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <th className="py-2.5 px-4">Date & heure</th>
                <th className="py-2.5 px-4">Résultat</th>
                <th className="py-2.5 px-4">Détail</th>
                <th className="py-2.5 px-4">Adresse IP</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {loginHistory.map((h) => (
                <tr key={h.id}>
                  <td className="py-2.5 px-4 font-mono text-slate-600 tabular-nums whitespace-nowrap">
                    {formatDoualaDateTime(h.created_at)}
                  </td>
                  <td className="py-2.5 px-4 font-medium">
                    {h.outcome === 'SUCCESS' ? (
                      <span className="text-emerald-700">Connexion réussie</span>
                    ) : (
                      <span className="text-red-700">{h.outcome}</span>
                    )}
                  </td>
                  <td className="py-2.5 px-4 text-slate-600">{h.reason ?? '—'}</td>
                  <td className="py-2.5 px-4 font-mono text-slate-500">{h.ip_address}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
