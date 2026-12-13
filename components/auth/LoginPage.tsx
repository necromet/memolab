import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  Database,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Lock,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { formatDocumentTitle, safeReturnPath } from '@memolab/config';
import { useAuth } from '../../hooks/useAuth';
import type { useThemeSettings } from '../../hooks/useThemeSettings';
import { MEMOLAB_BRAND_NAME } from '../../lib/brand';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Fieldset } from '../ui/label';
import { MathCurveLoader } from '../ui/math-curve-loader';
import { AppLoadingScreen } from '../shared/AppLoadingScreen';
import { PublicShell } from '../public/PublicShell';

interface LoginPageProps {
  themeSettings?: ReturnType<typeof useThemeSettings>;
}

type ErrorTarget = 'username' | 'password' | 'confirm' | null;

export default function LoginPage({ themeSettings }: LoginPageProps) {
  const { loading, authenticated, setupRequired, allowRegistration, login, setup, register } = useAuth();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const destination = useMemo(() => {
    const raw = searchParams.get('returnTo');
    return safeReturnPath(raw) || '/notes';
  }, [searchParams]);

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorTarget, setErrorTarget] = useState<ErrorTarget>(null);

  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmPasswordRef = useRef<HTMLInputElement>(null);

  const isSetup = setupRequired;
  const isRegister = !isSetup && allowRegistration && mode === 'register';

  useEffect(() => {
    const previous = document.title;
    const label = isSetup ? 'Create admin account' : isRegister ? 'Create account' : 'Sign in';
    document.title = formatDocumentTitle([label], MEMOLAB_BRAND_NAME);
    return () => {
      document.title = previous;
    };
  }, [isSetup, isRegister]);

  const focusErrorField = (target: ErrorTarget) => {
    window.requestAnimationFrame(() => {
      if (target === 'username') {
        usernameRef.current?.focus();
      } else if (target === 'confirm') {
        confirmPasswordRef.current?.focus();
        confirmPasswordRef.current?.select();
      } else if (target === 'password') {
        passwordRef.current?.focus();
        passwordRef.current?.select();
      }
    });
  };

  if (loading) {
    return <AppLoadingScreen />;
  }

  if (authenticated) {
    return <Navigate to={destination} replace />;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setErrorTarget(null);

    const cleanUsername = username.trim();
    if (cleanUsername.length < 3) {
      setError('Username must be at least 3 characters.');
      setErrorTarget('username');
      focusErrorField('username');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      setErrorTarget('password');
      focusErrorField('password');
      return;
    }
    if ((isSetup || isRegister) && password !== confirmPassword) {
      setError('Passwords do not match.');
      setErrorTarget('confirm');
      focusErrorField('confirm');
      return;
    }

    setSubmitting(true);
    try {
      if (isSetup) {
        await setup({
          username: cleanUsername,
          password,
          displayName: displayName.trim() || undefined,
        });
      } else if (isRegister) {
        await register({
          username: cleanUsername,
          password,
          displayName: displayName.trim() || undefined,
        });
      } else {
        await login({ username: cleanUsername, password });
      }
      navigate(destination, { replace: true });
    } catch (err: any) {
      setError(err?.message || 'Authentication failed');
      setErrorTarget('password');
      focusErrorField('password');
    } finally {
      setSubmitting(false);
    }
  };

  const errorAlertId = 'login-error-alert';

  return (
    <PublicShell themeSettings={themeSettings} mainClassName="bg-base-200/60 flex items-center">
      <div className="w-full max-w-5xl mx-auto px-4 sm:px-6 py-10 sm:py-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          {/* Context column */}
          <div className="hidden lg:block lg:col-span-6 space-y-6">
            <div className="space-y-3">
              <span className="badge badge-outline badge-sm border-base-300 bg-base-100 font-mono text-base-content/75">
                Self-Hosted Workspace
              </span>
              <p className="text-3xl font-bold tracking-tight text-balance text-base-content">
                {isSetup
                  ? 'Initialize your Memolab workspace'
                  : 'Access your analytical workspace'}
              </p>
              <p className="text-sm sm:text-base text-base-content/75 leading-relaxed max-w-[46ch]">
                Open your TipTap notebooks, DuckDB-WASM and Pyodide datasets, file storage, and BYOK AI assistant settings.
              </p>
            </div>

            <div className="divide-y divide-base-300 rounded-box border border-base-300 bg-base-100">
              <div className="p-4 flex items-start gap-3">
                <Lock size={16} className="text-primary mt-0.5 shrink-0" aria-hidden="true" />
                <div>
                  <h2 className="text-sm font-semibold text-base-content">Standalone session auth</h2>
                  <p className="text-xs text-base-content/75 mt-0.5">
                    Passwords are hashed with <code className="font-mono">crypto.scrypt</code> and sessions persist in PostgreSQL.
                  </p>
                </div>
              </div>
              <div className="p-4 flex items-start gap-3">
                <Database size={16} className="text-primary mt-0.5 shrink-0" aria-hidden="true" />
                <div>
                  <h2 className="text-sm font-semibold text-base-content">Isolated browser compute</h2>
                  <p className="text-xs text-base-content/75 mt-0.5">
                    SQL and Python execute inside <code className="font-mono">notes-sandbox.html</code> with reactive DAG updates.
                  </p>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs text-base-content/75">
              <Link to="/p" className="link link-hover inline-flex items-center gap-1.5">
                <Globe size={13} aria-hidden="true" />
                <span>Browse Public Memos</span>
              </Link>
              <Link to="/docs" className="link link-hover inline-flex items-center gap-1.5">
                <Terminal size={13} aria-hidden="true" />
                <span>Self-hosting Quick Start</span>
              </Link>
            </div>
          </div>

          {/* Auth form card */}
          <div className="lg:col-span-6 w-full max-w-md mx-auto">
            <div className="ui-card-enter card w-full bg-base-100 border border-base-300 shadow-lg">
              <div className="card-body p-6 gap-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-box flex items-center justify-center border border-base-300 bg-base-200 text-primary shrink-0">
                    {isSetup ? (
                      <ShieldCheck size={19} aria-hidden="true" />
                    ) : (
                      <KeyRound size={19} aria-hidden="true" />
                    )}
                  </div>
                  <div>
                    <h1 className="card-title text-lg leading-tight">
                      {isSetup
                        ? 'Create admin account'
                        : isRegister
                          ? 'Create account'
                          : 'Sign in'}
                    </h1>
                    <p className="text-xs text-base-content/75 mt-0.5">
                      {isSetup
                        ? 'Set up the administrator account.'
                        : isRegister
                          ? 'Create a workspace account.'
                          : 'Use your workspace credentials.'}
                    </p>
                  </div>
                </div>

                {error && (
                  <div
                    id={errorAlertId}
                    role="alert"
                    aria-live="assertive"
                    className="ui-surface-enter alert alert-error alert-soft py-2.5 text-xs"
                  >
                    <span>{error}</span>
                  </div>
                )}

                <form onSubmit={handleSubmit} className="flex flex-col gap-3.5" noValidate>
                  <Fieldset className="gap-1.5">
                    <label htmlFor="login-username" className="label text-xs font-medium text-base-content/85">
                      Username
                    </label>
                    <Input
                      ref={usernameRef}
                      id="login-username"
                      type="text"
                      autoComplete="username"
                      autoFocus
                      required
                      disabled={submitting}
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      aria-invalid={errorTarget === 'username' ? true : undefined}
                      aria-describedby={error && errorTarget === 'username' ? errorAlertId : undefined}
                      placeholder="admin"
                    />
                  </Fieldset>

                  {(isSetup || isRegister) && (
                    <Fieldset className="gap-1.5">
                      <label htmlFor="login-display-name" className="label text-xs font-medium text-base-content/85">
                        Display name <span className="text-base-content/65">(optional)</span>
                      </label>
                      <Input
                        id="login-display-name"
                        type="text"
                        autoComplete="name"
                        disabled={submitting}
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="Workspace Author"
                      />
                    </Fieldset>
                  )}

                  <Fieldset className="gap-1.5">
                    <label htmlFor="login-password" className="label text-xs font-medium text-base-content/85">
                      Password
                    </label>
                    <div className="relative">
                      <Input
                        ref={passwordRef}
                        id="login-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete={isSetup || isRegister ? 'new-password' : 'current-password'}
                        required
                        disabled={submitting}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        aria-invalid={errorTarget === 'password' ? true : undefined}
                        aria-describedby={error && errorTarget === 'password' ? errorAlertId : undefined}
                        placeholder="Minimum 8 characters"
                        className="pr-10"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((visible) => !visible)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        aria-pressed={showPassword}
                        className="btn btn-ghost btn-xs btn-square absolute right-1.5 top-1/2 -translate-y-1/2 text-base-content/70 hover:text-base-content"
                      >
                        {showPassword ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
                      </button>
                    </div>
                  </Fieldset>

                  {(isSetup || isRegister) && (
                    <Fieldset className="gap-1.5">
                      <label htmlFor="login-password-confirm" className="label text-xs font-medium text-base-content/85">
                        Confirm password
                      </label>
                      <Input
                        ref={confirmPasswordRef}
                        id="login-password-confirm"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        required
                        disabled={submitting}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        aria-invalid={errorTarget === 'confirm' ? true : undefined}
                        aria-describedby={error && errorTarget === 'confirm' ? errorAlertId : undefined}
                        placeholder="Re-enter password"
                      />
                    </Fieldset>
                  )}

                  <Button type="submit" disabled={submitting} className="ui-arrow-nudge w-full gap-2 mt-1">
                    {submitting ? (
                      <MathCurveLoader size={16} color="currentColor" />
                    ) : (
                      <>
                        <span>
                          {isSetup
                            ? 'Create admin & continue'
                            : isRegister
                              ? 'Create account'
                              : 'Sign in'}
                        </span>
                        <ArrowRight size={15} className="ui-arrow-icon" aria-hidden="true" />
                      </>
                    )}
                  </Button>
                </form>

                <div className="pt-4 border-t border-base-300 flex flex-wrap items-center justify-between gap-2 text-xs text-base-content/75">
                  <Link
                    to="/p"
                    className="btn btn-ghost btn-xs px-2 gap-1.5 font-normal"
                  >
                    <Globe size={13} aria-hidden="true" />
                    <span>Public Memos</span>
                  </Link>

                  {!isSetup && allowRegistration && (
                    <button
                      type="button"
                      onClick={() => {
                        setMode(mode === 'login' ? 'register' : 'login');
                        setError(null);
                        setErrorTarget(null);
                      }}
                      className="btn btn-ghost btn-xs px-2 font-medium"
                    >
                      {mode === 'login' ? 'Register account' : 'Back to sign in'}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </PublicShell>
  );
}
