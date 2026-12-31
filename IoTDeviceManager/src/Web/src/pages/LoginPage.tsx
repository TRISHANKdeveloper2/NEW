import React, { useState } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { api, ApiError } from '../api';
import { AuthUser, useAuth } from '../auth';
import { BrandLogo } from '../components/UiPrimitives';

const REMEMBER_USER_KEY = 'navionix_remember_identifier';

const loginSchema = z.object({
  identifier: z.string().min(1, 'Username or email is required'),
  password: z.string().min(1, 'Password is required'),
  mfaCode: z.string().optional(),
  recoveryCode: z.string().optional(),
});
type LoginForm = z.infer<typeof loginSchema>;

const AuthShell: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="auth-split">
    <aside className="auth-showcase" aria-label="Navionix platform overview">
      <div className="auth-showcase-brand">
        <div className="auth-brand-badge">
          <img src="/brand/navionix-mark.png" alt="Navionix emblem" />
        </div>
        <span className="auth-brand-wordmark">Navionix</span>
      </div>

      <div className="auth-showcase-copy">
        <div className="auth-eyebrow">Navionix IIoT Operations</div>
        <h2 className="auth-hero-title">Everything your IoT fleet needs.</h2>
        <p className="auth-hero-sub">
          Monitor live sensors, MQTT brokers, pumps and field telemetry from one secure console.
        </p>
      </div>

      <div className="auth-showcase-media" aria-hidden="true" />

      <div className="auth-feature-strip">
        <span className="auth-feature-item">
          <i className="bi bi-activity" /> Live telemetry
        </span>
        <span className="auth-feature-divider" aria-hidden="true" />
        <span className="auth-feature-item">
          <i className="bi bi-lock" /> Secure TLS access
        </span>
        <span className="auth-feature-divider" aria-hidden="true" />
        <span className="auth-feature-item">
          <i className="bi bi-bar-chart-line" /> Real-time alerts
        </span>
      </div>
    </aside>

    <main className="auth-panel">
      <div className="auth-form-container">
        <div className="d-lg-none mb-4">
          <BrandLogo variant="login" />
        </div>
        {children}
      </div>
      <footer className="auth-footer">© 2026 Navionix Technological Solutions</footer>
    </main>
  </div>
);

export const LoginPage: React.FC = () => {
  const { setSessionUser } = useAuth();
  const navigate = useNavigate();
  const [mfaRequired, setMfaRequired] = useState(false);
  const [useRecovery, setUseRecovery] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [rememberUsername, setRememberUsername] = useState(() => {
    try {
      return Boolean(localStorage.getItem(REMEMBER_USER_KEY));
    } catch {
      return true;
    }
  });
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const savedIdentifier = (() => {
    try {
      return localStorage.getItem(REMEMBER_USER_KEY) ?? '';
    } catch {
      return '';
    }
  })();

  const { register, handleSubmit, formState: { errors } } = useForm<LoginForm>({
    resolver: zodResolver(loginSchema),
    defaultValues: { identifier: savedIdentifier, password: '' },
  });

  const onSubmit = async (data: LoginForm) => {
    setError(null);
    setSubmitting(true);
    try {
      try {
        if (rememberUsername) {
          localStorage.setItem(REMEMBER_USER_KEY, data.identifier.trim());
        } else {
          localStorage.removeItem(REMEMBER_USER_KEY);
        }
      } catch {
        // ignore storage errors
      }

      const res = await fetch('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(data),
      });
      let json: Record<string, unknown> = {};
      try {
        json = (await res.json()) as Record<string, unknown>;
      } catch {
        // non-JSON response
      }
      if (!res.ok) {
        if (json.mfaRequired) {
          setMfaRequired(true);
          setError(String(json.message ?? 'MFA code required.'));
          return;
        }
        setError(String(json.detail ?? json.title ?? `Sign-in failed (HTTP ${res.status}).`));
        return;
      }
      setSessionUser(json as unknown as AuthUser);
      navigate('/', { replace: true });
    } catch {
      setError('Unable to reach server. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell>
      <div className="auth-eyebrow mb-2" style={{ color: 'var(--iot-accent)' }}>
        Operations Portal
      </div>
      <h1 className="auth-panel-title">Welcome back</h1>
      <p className="text-muted mb-4" style={{ fontSize: '0.96rem' }}>
        Sign in to manage Navionix IoT operations.
      </p>

      {error && (
        <div className="alert alert-danger py-2 small rounded-3" role="alert">
          <i className="bi bi-exclamation-circle me-2" />
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        <div className="mb-3">
          <label htmlFor="login-identifier" className="form-label small fw-medium">
            Username or Email
          </label>
          <div className="auth-input-wrap">
            <i className="bi bi-envelope auth-input-icon" aria-hidden="true" />
            <input
              id="login-identifier"
              type="text"
              autoFocus
              autoComplete="username"
              className={`form-control auth-input ${errors.identifier ? 'is-invalid' : ''}`}
              placeholder="admin@navionixtech.co.in"
              {...register('identifier')}
            />
          </div>
          {errors.identifier && (
            <div className="text-danger small mt-1">{errors.identifier.message}</div>
          )}
        </div>

        <div className="mb-3">
          <label htmlFor="login-password" className="form-label small fw-medium">
            Password
          </label>
          <div className="auth-input-wrap">
            <i className="bi bi-lock auth-input-icon" aria-hidden="true" />
            <input
              id="login-password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              className={`form-control auth-input has-toggle ${errors.password ? 'is-invalid' : ''}`}
              placeholder="Enter your password"
              {...register('password')}
            />
            <button
              type="button"
              className="auth-eye-btn"
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              onClick={() => setShowPassword((v) => !v)}
            >
              <i className={`bi ${showPassword ? 'bi-eye-slash' : 'bi-eye'}`} />
            </button>
          </div>
          {errors.password && (
            <div className="text-danger small mt-1">{errors.password.message}</div>
          )}
        </div>

        <div className="d-flex justify-content-between align-items-center mb-4">
          <div className="form-check mb-0">
            <input
              id="login-remember"
              type="checkbox"
              className="form-check-input auth-checkbox"
              checked={rememberUsername}
              onChange={(e) => setRememberUsername(e.target.checked)}
            />
            <label htmlFor="login-remember" className="form-check-label small text-muted">
              Remember username
            </label>
          </div>
          <Link to="/forgot-password" className="small auth-link">
            Forgot password?
          </Link>
        </div>

        {mfaRequired && (
          <div className="mb-4 p-3 rounded-3 border bg-light">
            <div className="d-flex justify-content-between align-items-center mb-2">
              <label className="form-label small fw-semibold mb-0">
                {useRecovery ? 'One-Time Recovery Code' : 'Authenticator Code (6 digits)'}
              </label>
              <button
                type="button"
                className="btn btn-link btn-sm p-0 auth-link"
                onClick={() => setUseRecovery((v) => !v)}
              >
                {useRecovery ? 'Use authenticator app' : 'Use recovery code'}
              </button>
            </div>
            {useRecovery ? (
              <input
                id="login-recovery"
                type="text"
                className="form-control mono"
                placeholder="ABCD-1234"
                {...register('recoveryCode')}
              />
            ) : (
              <input
                id="login-mfa"
                type="text"
                inputMode="numeric"
                className="form-control mono"
                placeholder="123456"
                maxLength={6}
                {...register('mfaCode')}
              />
            )}
          </div>
        )}

        <button
          id="login-submit"
          type="submit"
          className="btn btn-accent w-100 auth-submit-btn d-flex align-items-center justify-content-center gap-2"
          disabled={submitting}
        >
          {submitting && <span className="spinner-border spinner-border-sm" role="status" />}
          {submitting ? 'Signing in...' : 'Sign in'}
        </button>
      </form>

      <div className="text-center text-muted small mt-3 d-flex align-items-center justify-content-center gap-2">
        <i className="bi bi-shield-check" />
        <span>Protected admin access · HttpOnly session</span>
      </div>

      <div className="text-center small mt-4 d-flex flex-column gap-2">
        <div className="text-muted">
          Locked out or need access?{' '}
          <Link to="/forgot-password" className="auth-link">
            Request password reset
          </Link>
        </div>
        <div className="text-muted">
          Learn more about our platform?{' '}
          <a
            href="https://www.navionixtech.co.in/"
            target="_blank"
            rel="noreferrer"
            className="auth-link"
          >
            Visit Navionix Technological Solutions
          </a>
        </div>
      </div>
    </AuthShell>
  );
};

export const ForgotPasswordPage: React.FC = () => {
  const [identifier, setIdentifier] = useState('');
  const [result, setResult] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await api.post<{ message: string }>('/api/v1/auth/forgot-password', { identifier });
      setResult(res.message);
    } catch (err) {
      setResult((err as ApiError).detail);
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell>
      <div className="auth-eyebrow mb-2" style={{ color: 'var(--iot-accent)' }}>
        Account Recovery
      </div>
      <h1 className="auth-panel-title">Password Reset</h1>
      <p className="text-muted mb-4" style={{ fontSize: '0.94rem' }}>
        Enter your username or email. If SMTP is disabled on this server, your administrator can issue a one-time reset link from User Master.
      </p>
      {result && <div className="alert alert-info small rounded-3">{result}</div>}
      <form onSubmit={submit}>
        <div className="mb-3">
          <label htmlFor="forgot-id" className="form-label small fw-medium">Username or Email</label>
          <div className="auth-input-wrap">
            <i className="bi bi-envelope auth-input-icon" aria-hidden="true" />
            <input
              id="forgot-id"
              className="form-control auth-input"
              placeholder="admin@navionixtech.co.in"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              required
            />
          </div>
        </div>
        <button type="submit" className="btn btn-accent w-100 auth-submit-btn" disabled={loading}>
          {loading ? 'Submitting...' : 'Request Reset Instructions'}
        </button>
      </form>
      <div className="mt-4 text-center small">
        <Link to="/login" className="auth-link">
          <i className="bi bi-arrow-left me-1" /> Back to Sign in
        </Link>
      </div>
    </AuthShell>
  );
};

export const ResetPasswordPage: React.FC = () => {
  const [params] = useSearchParams();
  const [token, setToken] = useState(params.get('token') ?? '');
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [msg, setMsg] = useState<{ type: 'success' | 'danger'; text: string } | null>(null);
  const [loading, setLoading] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirm) {
      setMsg({ type: 'danger', text: 'Passwords do not match.' });
      return;
    }
    setLoading(true);
    setMsg(null);
    try {
      const res = await api.post<{ message: string }>('/api/v1/auth/reset-password', { token, newPassword });
      setMsg({ type: 'success', text: res.message });
    } catch (err) {
      setMsg({ type: 'danger', text: (err as ApiError).detail });
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell>
      <div className="auth-eyebrow mb-2" style={{ color: 'var(--iot-accent)' }}>
        Security
      </div>
      <h1 className="auth-panel-title">Set New Password</h1>
      <p className="text-muted mb-4" style={{ fontSize: '0.94rem' }}>
        Minimum 10 characters with uppercase, lowercase, number, and special character.
      </p>
      {msg && <div className={`alert alert-${msg.type} small rounded-3`}>{msg.text}</div>}
      <form onSubmit={submit}>
        <div className="mb-3">
          <label htmlFor="reset-token" className="form-label small fw-medium">One-Time Token</label>
          <div className="auth-input-wrap">
            <i className="bi bi-key auth-input-icon" aria-hidden="true" />
            <input
              id="reset-token"
              className="form-control auth-input mono"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              required
            />
          </div>
        </div>
        <div className="mb-3">
          <label htmlFor="reset-new" className="form-label small fw-medium">New Password</label>
          <div className="auth-input-wrap">
            <i className="bi bi-lock auth-input-icon" aria-hidden="true" />
            <input
              id="reset-new"
              type="password"
              className="form-control auth-input"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              required
            />
          </div>
        </div>
        <div className="mb-4">
          <label htmlFor="reset-confirm" className="form-label small fw-medium">Confirm Password</label>
          <div className="auth-input-wrap">
            <i className="bi bi-lock-fill auth-input-icon" aria-hidden="true" />
            <input
              id="reset-confirm"
              type="password"
              className="form-control auth-input"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              required
            />
          </div>
        </div>
        <button type="submit" className="btn btn-accent w-100 auth-submit-btn" disabled={loading}>
          {loading ? 'Updating...' : 'Reset Password'}
        </button>
      </form>
      <div className="mt-4 text-center small">
        <Link to="/login" className="auth-link">
          <i className="bi bi-arrow-left me-1" /> Go to Sign in
        </Link>
      </div>
    </AuthShell>
  );
};
