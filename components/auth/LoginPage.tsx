import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, Eye, EyeOff } from 'lucide-react';
import { LiveMemoArt } from '../public/LiveMemoArt';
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
  mode?: 'login' | 'register';
  themeSettings?: ReturnType<typeof useThemeSettings>;
}

type ErrorTarget = 'username' | 'password' | 'confirm' | null;

export default function LoginPage({ themeSettings, mode = 'login' }: LoginPageProps) {
  const { loading, authenticated, setupRequired, allowRegistration, oauthProviders, oauthSignupAllowed, demoEditorEnabled, login, setup, register } = useAuth();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const destination = useMemo(() => {
    const raw = searchParams.get('returnTo');
    return safeReturnPath(raw) || '/notes';
  }, [searchParams]);

  const oauthErrorParam = searchParams.get('oauthError');

  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(oauthErrorParam);
  const [errorTarget, setErrorTarget] = useState<ErrorTarget>(null);

  useEffect(() => {
    if (oauthErrorParam) setError(oauthErrorParam);
  }, [oauthErrorParam]);

  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmPasswordRef = useRef<HTMLInputElement>(null);

  const isSetup = setupRequired;
  const isRegister = !isSetup && mode === 'register';
  const showPasswordForm = !isRegister || allowRegistration;
  const showProviders = !isSetup && !demoEditorEnabled && oauthProviders.length > 0 && (!isRegister || oauthSignupAllowed);
  const registrationClosed = !showPasswordForm && !showProviders;
  const switchPath = isRegister ? '/login' : '/register';
  const switchHref = destination === '/notes' ? switchPath : `${switchPath}?returnTo=${encodeURIComponent(destination)}`;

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
    if (!showPasswordForm || submitting) return;
    setError(null);
    setErrorTarget(null);

    const cleanUsername = username.trim();
    const creatingAccount = isSetup || isRegister;
    if (cleanUsername.length < (creatingAccount ? 2 : 1)) {
      setError(creatingAccount ? 'Username must be at least 2 characters.' : 'Enter your username.');
      setErrorTarget('username');
      focusErrorField('username');
      return;
    }
    if (password.length < (creatingAccount ? 8 : 1)) {
      setError(creatingAccount ? 'Password must be at least 8 characters.' : 'Enter your password.');
      setErrorTarget('password');
      focusErrorField('password');
      return;
    }
    if (creatingAccount && password !== confirmPassword) {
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
    <PublicShell themeSettings={themeSettings} mainClassName="flex items-center overflow-x-clip">
      <div className="w-full max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-12 lg:py-16">
        <div className="grid lg:grid-cols-2 gap-8 items-center">
          <div className="hidden lg:block">
            <LiveMemoArt />
          </div>
          <div className="w-full max-w-[27rem] mx-auto">
            <div className="card bg-base-200/45 border border-base-300">
              <div className="card-body p-5 sm:p-8 gap-5">
                <div>
                  <h1 className="text-3xl font-bold tracking-tight">
                    {isSetup ? 'Create admin account' : isRegister ? 'Register' : 'Login'}
                  </h1>
                  <p className="text-sm text-base-content/75 mt-2 leading-relaxed">
                    {isSetup ? 'Set up the first account for this workspace.'
                      : registrationClosed ? demoEditorEnabled
                        ? 'Registration is closed on this demo. You can try the editor without an account.'
                        : 'Registration is closed for this workspace. Contact the workspace administrator to request access.'
                      : isRegister ? 'Create your Memolab account.'
                      : 'Sign in to your Memolab workspace.'}
                  </p>
                </div>

                {registrationClosed && (
                  <Link to={demoEditorEnabled ? '/demo' : '/docs'} className="btn btn-primary w-full">
                    {demoEditorEnabled ? 'Try the editor' : 'Set up your own workspace'}
                    <ArrowRight size={16} aria-hidden="true" />
                  </Link>
                )}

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

                {showProviders && (
                  <div className="space-y-2.5">
                    <div className="flex flex-col gap-2">
                      {oauthProviders.includes('github') && (
                        <a
                          href={`/api/auth/oauth/github?returnTo=${encodeURIComponent(destination)}`}
                          className="btn btn-outline border-base-300 w-full gap-2 text-xs font-medium"
                        >
                          <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                            <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.57.1.78-.25.78-.55v-2.02c-3.2.7-3.87-1.36-3.87-1.36-.52-1.33-1.28-1.68-1.28-1.68-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.71 1.26 3.37.96.1-.75.4-1.26.73-1.55-2.55-.29-5.23-1.28-5.23-5.68 0-1.25.45-2.28 1.18-3.08-.12-.29-.51-1.46.11-3.04 0 0 .97-.31 3.17 1.18a10.9 10.9 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.62 1.58.23 2.75.11 3.04.74.8 1.18 1.83 1.18 3.08 0 4.41-2.69 5.39-5.25 5.67.41.36.78 1.07.78 2.15v3.19c0 .31.21.66.79.55A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
                          </svg>
                          <span>Continue with GitHub</span>
                        </a>
                      )}
                      {oauthProviders.includes('google') && (
                        <a
                          href={`/api/auth/oauth/google?returnTo=${encodeURIComponent(destination)}`}
                          className="btn btn-outline border-base-300 w-full gap-2 text-xs font-medium"
                        >
                          <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
                            <path fill="#EA4335" d="M12 10.2v3.9h5.5c-.2 1.3-1.5 3.8-5.5 3.8-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.8 3.4 14.6 2.5 12 2.5 6.8 2.5 2.5 6.8 2.5 12S6.8 21.5 12 21.5c6.9 0 9.1-4.9 9.1-7.4 0-.5-.1-.9-.1-1.3H12z" />
                            <path fill="#34A853" d="M3.6 7.5 6.8 9.8C7.7 7.6 9.7 6 12 6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.8 3.4 14.6 2.5 12 2.5 8.3 2.5 5.1 4.6 3.6 7.5z" />
                            <path fill="#FBBC05" d="M12 21.5c3.5 0 6.5-1.2 8.6-3.2l-3.9-3c-1.1.8-2.6 1.3-4.7 1.3-3.5 0-6.5-2.4-7.5-5.6l-3.3 2.5c1.6 4.7 6 8 10.8 8z" />
                            <path fill="#4285F4" d="M21.1 14.1c.1-.4.1-.8.1-1.3 0-.6-.1-1.2-.2-1.8H12v3.9h5.5c-.3 1.4-1.1 2.5-2.3 3.3l3.9 3c2.2-2 3.5-5 2-7.1z" />
                          </svg>
                          <span>Continue with Google</span>
                        </a>
                      )}
                    </div>
                    {showPasswordForm && (
                      <div className="divider text-xs text-base-content/65 my-1">
                        or use a password
                      </div>
                    )}
                  </div>
                )}

                {showPasswordForm && (
                  <form onSubmit={handleSubmit} className="flex flex-col gap-3.5" noValidate>
                    <Fieldset className="gap-1.5">
                      <label htmlFor="login-username" className="label text-sm font-medium text-base-content/90">
                        Username
                      </label>
                      <Input
                        ref={usernameRef}
                        id="login-username"
                        type="text"
                        autoComplete="username"
                        required
                        disabled={submitting}
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        aria-invalid={errorTarget === 'username' ? true : undefined}
                        aria-describedby={error && errorTarget === 'username' ? errorAlertId : undefined}
                        placeholder="Enter your username"
                      />
                    </Fieldset>

                    {(isSetup || isRegister) && (
                      <Fieldset className="gap-1.5">
                        <label htmlFor="login-display-name" className="label text-sm font-medium text-base-content/90">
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
                      <label htmlFor="login-password" className="label text-sm font-medium text-base-content/90">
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
                          placeholder={isSetup || isRegister ? 'Minimum 8 characters' : 'Enter your password'}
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
                        <label htmlFor="login-password-confirm" className="label text-sm font-medium text-base-content/90">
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
                )}

                <div className="pt-4 border-t border-base-300 text-sm text-center text-base-content/75">
                  {isSetup ? (
                    <Link to="/" className="link link-hover">Back to home</Link>
                  ) : (
                    <>
                      {isRegister ? 'Already have an account?' : 'New to Memolab?'}{' '}
                      <Link to={switchHref} className="link link-hover text-primary font-semibold">
                        {isRegister ? 'Login' : 'Register'}
                      </Link>
                    </>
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
