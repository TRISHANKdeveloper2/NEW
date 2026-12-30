import React, { useState } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { api, ApiError } from '../api';
import { AuthUser, useAuth } from '../auth';

const loginSchema = z.object({
  identifier: z.string().min(1, 'Username or email is required'),
  password: z.string().min(1, 'Password is required'),
  mfaCode: z.string().optional(),
  recoveryCode: z.string().optional(),
});
type LoginForm = z.infer<typeof loginSchema>;

export const LoginPage: React.FC = () => {
  const { setSessionUser } = useAuth();
  const navigate = useNavigate();
  const [mfaRequired, setMfaRequired] = useState(false);
  const [useRecovery, setUseRecovery] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const { register, handleSubmit, formState: { errors } } = useForm<LoginForm>({
    resolver: zodResolver(loginSchema),
  });

  const onSubmit = async (data: LoginForm) => {
    setError(null);
    setSubmitting(true);
    try {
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
    <div className="auth-page">
      <div className="auth-card">
        <div className="d-flex align-items-center gap-2 mb-3">
          <div className="brand-mark">
            <i className="bi bi-cpu" />
          </div>
          <div>
            <h1 className="h5 mb-0 fw-bold">IoTDeviceManager</h1>
            <small className="text-muted">Secure MQTT Device &amp; Telemetry Operations</small>
          </div>
        </div>

        <p className="text-muted small mb-3">
          Sign in with your assigned account. Public registration is disabled.
        </p>

        {error && (
          <div className="alert alert-danger py-2 small" role="alert">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit(onSubmit)} noValidate>
          <div className="mb-3">
            <label htmlFor="login-identifier" className="form-label small fw-semibold">
              Username or Email
            </label>
            <input
              id="login-identifier"
              type="text"
              autoComplete="username"
              className={`form-control ${errors.identifier ? 'is-invalid' : ''}`}
              placeholder="operator@example.com"
              {...register('identifier')}
            />
            {errors.identifier && <div className="invalid-feedback">{errors.identifier.message}</div>}
          </div>

          <div className="mb-3">
            <label htmlFor="login-password" className="form-label small fw-semibold">
              Password
            </label>
            <input
              id="login-password"
              type="password"
              autoComplete="current-password"
              className={`form-control ${errors.password ? 'is-invalid' : ''}`}
              {...register('password')}
            />
            {errors.password && <div className="invalid-feedback">{errors.password.message}</div>}
          </div>

          {mfaRequired && (
            <div className="mb-3 p-3 rounded border bg-light">
              <div className="d-flex justify-content-between align-items-center mb-2">
                <label className="form-label small fw-semibold mb-0">
                  {useRecovery ? 'One-Time Recovery Code' : 'Authenticator Code (6 digits)'}
                </label>
                <button
                  type="button"
                  className="btn btn-link btn-sm p-0"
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

          <button id="login-submit" type="submit" className="btn btn-accent w-100 py-2" disabled={submitting}>
            {submitting ? 'Signing in...' : 'Sign In'}
          </button>
        </form>

        <div className="d-flex justify-content-between mt-3 small">
          <Link to="/forgot-password" className="text-decoration-none">
            Forgot password?
          </Link>
          <span className="text-muted">HttpOnly session</span>
        </div>
      </div>
    </div>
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
    <div className="auth-page">
      <div className="auth-card">
        <h1 className="h5 fw-bold mb-2">Password Reset</h1>
        <p className="text-muted small">
          Enter your username or email. If SMTP is disabled on this server, your administrator can issue a one-time reset link from User Master.
        </p>
        {result && <div className="alert alert-info small">{result}</div>}
        <form onSubmit={submit}>
          <div className="mb-3">
            <label htmlFor="forgot-id" className="form-label small fw-semibold">Username or Email</label>
            <input id="forgot-id" className="form-control" value={identifier} onChange={(e) => setIdentifier(e.target.value)} required />
          </div>
          <button type="submit" className="btn btn-accent w-100" disabled={loading}>
            {loading ? 'Submitting...' : 'Request Reset Instructions'}
          </button>
        </form>
        <div className="mt-3 text-center small">
          <Link to="/login">Back to Sign In</Link>
        </div>
      </div>
    </div>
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
    <div className="auth-page">
      <div className="auth-card">
        <h1 className="h5 fw-bold mb-2">Set New Password</h1>
        <p className="text-muted small">
          Minimum 10 characters with uppercase, lowercase, number, and special character.
        </p>
        {msg && <div className={`alert alert-${msg.type} small`}>{msg.text}</div>}
        <form onSubmit={submit}>
          <div className="mb-3">
            <label htmlFor="reset-token" className="form-label small fw-semibold">One-Time Token</label>
            <input id="reset-token" className="form-control mono" value={token} onChange={(e) => setToken(e.target.value)} required />
          </div>
          <div className="mb-3">
            <label htmlFor="reset-new" className="form-label small fw-semibold">New Password</label>
            <input id="reset-new" type="password" className="form-control" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required />
          </div>
          <div className="mb-3">
            <label htmlFor="reset-confirm" className="form-label small fw-semibold">Confirm Password</label>
            <input id="reset-confirm" type="password" className="form-control" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
          </div>
          <button type="submit" className="btn btn-accent w-100" disabled={loading}>
            {loading ? 'Updating...' : 'Reset Password'}
          </button>
        </form>
        <div className="mt-3 text-center small">
          <Link to="/login">Go to Sign In</Link>
        </div>
      </div>
    </div>
  );
};
