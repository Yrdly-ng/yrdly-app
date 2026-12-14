"use client";

import { safeRelativePath, loginDestination } from '@/lib/auth/auth-navigation';

import React, { Suspense, useState, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AuthService } from "@/lib/auth/auth-service";
import { useAuth } from "@/hooks/use-supabase-auth";
import { supabase } from "@/lib/supabase/supabase";
import { User, AtSign, Mail, Lock, Eye, EyeOff, Loader2, AlertCircle } from "lucide-react";
import { ErrorMessageFormatter } from "@/lib/shared/error-messages";

const isPasswordStrong = (pwd: string) =>
  pwd.length >= 8 && /[A-Z]/.test(pwd) && /[0-9]/.test(pwd) && /[^A-Za-z0-9]/.test(pwd);

function PasswordStrengthIndicator({ value }: { value: string }) {
  if (!value) return null;
  const hasMinLen = value.length >= 8;
  const hasUpper = /[A-Z]/.test(value);
  const hasNum = /[0-9]/.test(value);
  const hasSpecial = /[^A-Za-z0-9]/.test(value);

  const checks = [
    { label: "8+ chars", met: hasMinLen },
    { label: "Uppercase", met: hasUpper },
    { label: "Number", met: hasNum },
    { label: "Special char", met: hasSpecial },
  ];

  return (
    <div className="grid grid-cols-2 gap-1.5 pt-1 text-xs">
      {checks.map((c) => (
        <div key={c.label} className="flex items-center gap-1.5">
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              c.met ? "bg-[#82DB7E]" : "bg-white/20"
            }`}
          />
          <span className={c.met ? "text-[#82DB7E]" : "text-white/40"}>
            {c.label}
          </span>
        </div>
      ))}
    </div>
  );
}

function LoginFormPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedNext = searchParams.get("next");
  const nextPath = safeRelativePath(requestedNext, "/home");
  const { user, profile, loading: authLoading, signIn, signUp, signInWithGoogle } = useAuth();

  const [isSignUp, setIsSignUp] = useState(false);
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [lockedUntil, setLockedUntil] = useState<number | null>(null);

  useEffect(() => {
    const destination = loginDestination(user?.id, profile, authLoading, nextPath);
    if (destination) router.replace(destination);
  }, [user, profile, authLoading, router, nextPath]);

  const handleGoogle = async () => {
    setError("");
    const { error: err } = await signInWithGoogle(nextPath);
    if (err) setError(err.message);
  };

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();

    if (lockedUntil && Date.now() < lockedUntil) {
      const secondsLeft = Math.ceil((lockedUntil - Date.now()) / 1000);
      setError(`Too many attempts. You have been rate-limited for security reasons. Please wait ${secondsLeft}s before trying again.`);
      return;
    }

    if (!email || !password || (isSignUp && !name)) {
      setError("Please fill in all required fields");
      return;
    }

    if (isSignUp && !isPasswordStrong(password)) {
      setError("Please create a strong password meeting all 4 requirements below");
      return;
    }

    setError("");
    setLoading(true);

    try {
      if (!isSignUp) {
        const { user: signedUser, error: err } = await signIn(email, password);
        if (err) {
          const newAttempts = failedAttempts + 1;
          setFailedAttempts(newAttempts);

          const errMsg = (err.message || "").toLowerCase();
          const isRateLimited =
            newAttempts >= 5 ||
            errMsg.includes("rate limit") ||
            errMsg.includes("rate_limit") ||
            errMsg.includes("too many") ||
            errMsg.includes("429") ||
            errMsg.includes("security_purposes");

          if (isRateLimited) {
            setLockedUntil(Date.now() + 60000);
            setError("Too many attempts. You have been rate-limited for security reasons. Please wait a few minutes before trying again.");
            return;
          }

          if (
            errMsg.includes("email not confirmed") ||
            errMsg.includes("unconfirmed")
          ) {
            try {
              await supabase.auth.resend({ type: "signup", email });
            } catch {}
            router.push(`/onboarding/verify-email?email=${encodeURIComponent(email)}&next=${encodeURIComponent(nextPath)}`);
            return;
          }
          setError(ErrorMessageFormatter.formatAuthError(err.message || "Sign in failed"));
        } else if (signedUser) {
          setFailedAttempts(0);
          setLockedUntil(null);
          // The profile-aware effect owns navigation after authentication.
        }
      } else {
        const { user: newUser, error: err } = await signUp(email, password, name);
        if (err) {
          const errMsg = (err?.message || "").toLowerCase();
          if (
            errMsg.includes("already registered") ||
            errMsg.includes("already in use") ||
            errMsg.includes("already exists") ||
            errMsg.includes("user_already_exists")
          ) {
            setError("An account with this email address already exists. Please log in instead.");
            return;
          }
          if (
            errMsg.includes("confirmation email") ||
            errMsg.includes("unexpected_failure") ||
            errMsg.includes("error sending")
          ) {
            try {
              await supabase.auth.resend({ type: "signup", email });
            } catch {}
            router.push(`/onboarding/verify-email?email=${encodeURIComponent(email)}&next=${encodeURIComponent(nextPath)}`);
            return;
          }
          setError(err.message || "An error occurred during sign up.");
        } else if (newUser) {
          if (newUser.email_confirmed_at) {
            router.push(`/onboarding/verify-phone?next=${encodeURIComponent(nextPath)}`);
          } else {
            router.push(`/onboarding/verify-email?email=${encodeURIComponent(email)}&next=${encodeURIComponent(nextPath)}`);
          }
        }
      }
    } catch {
      setError("An unexpected error occurred. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[100dvh] w-full bg-[#0b0c0f] text-foreground flex flex-col lg:flex-row overflow-x-hidden font-yrdly-body select-none">
      {/* ── Left Hero Panel (Instagram Style Showcase) ── */}
      <div className="hidden lg:flex flex-1 flex-col justify-between p-12 lg:p-16 bg-[#08090b] relative overflow-hidden border-r border-white/5">
        {/* Top Brand Logo */}
        <div className="flex items-center gap-2 z-10">
          <span className="font-yrdly-display font-black text-3xl tracking-tight text-[#82DB7E]">
            YRDLY
          </span>
        </div>

        {/* Hero Content */}
        <div className="flex flex-col items-center text-center my-auto z-10 max-w-md mx-auto space-y-8">
          <h1 className="text-4xl xl:text-5xl font-extrabold text-white leading-tight font-yrdly-display tracking-tight">
            See everyday moments from your{" "}
            <span className="bg-gradient-to-r from-[#FFD600] via-[#82DB7E] to-[#00D078] bg-clip-text text-transparent">
              neighbourhood.
            </span>
          </h1>

          {/* Instagram-style stacked visual card preview */}
          <div className="relative w-72 h-80 flex items-center justify-center pt-4">
            {/* Card 1 (Back Left) */}
            <div className="absolute top-2 -left-4 w-48 h-64 rounded-3xl bg-card border border-white/10 p-3 shadow-2xl transform -rotate-12 transition-transform hover:-rotate-6">
              <div className="w-full h-32 rounded-2xl bg-gradient-to-br from-purple-500/20 to-pink-500/20 flex items-center justify-center">
                <span className="text-2xl">🎉</span>
              </div>
              <div className="mt-3 space-y-1 text-left">
                <div className="h-3 w-24 bg-white/20 rounded-full" />
                <div className="h-2 w-32 bg-white/10 rounded-full" />
              </div>
            </div>

            {/* Card 2 (Back Right) */}
            <div className="absolute top-4 -right-4 w-48 h-64 rounded-3xl bg-card border border-white/10 p-3 shadow-2xl transform rotate-12 transition-transform hover:rotate-6">
              <div className="w-full h-32 rounded-2xl bg-gradient-to-br from-amber-500/20 to-emerald-500/20 flex items-center justify-center">
                <span className="text-2xl">🛍️</span>
              </div>
              <div className="mt-3 space-y-1 text-left">
                <div className="h-3 w-28 bg-white/20 rounded-full" />
                <div className="h-2 w-20 bg-white/10 rounded-full" />
              </div>
            </div>

            {/* Card 3 (Center Main) */}
            <div className="relative w-56 h-72 rounded-3xl bg-[#14171d] border border-[#82DB7E]/30 p-4 shadow-2xl z-20 flex flex-col justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-full bg-[#82DB7E]/20 border border-[#82DB7E] flex items-center justify-center text-[#82DB7E] font-bold text-xs">
                  Y
                </div>
                <div className="text-left min-w-0 flex-1">
                  <div className="text-xs font-bold text-white truncate font-yrdly-display">
                    Local Neighbourhood
                  </div>
                  <div className="text-[10px] text-white/70 truncate">
                    📍 Lagos, Nigeria
                  </div>
                </div>
              </div>

              <div className="my-2 rounded-2xl overflow-hidden bg-emerald-950/40 border border-[#82DB7E]/20 p-3 text-left">
                <p className="text-xs text-white/90 leading-snug font-yrdly-body">
                  &quot;Fresh organic produce available right around the block! 🌱&quot;
                </p>
              </div>

              <div className="flex items-center justify-between text-xs text-white/70 pt-1 border-t border-white/5">
                <span className="text-[#82DB7E] font-bold">❤️ 24 likes</span>
                <span>Just now</span>
              </div>
            </div>
          </div>
        </div>

        <div className="z-10 text-xs text-white/30 text-center font-mono">
          © {new Date().getFullYear()} YRDLY Inc.
        </div>
      </div>

      {/* ── Right Auth Panel (Instagram Style Form) ── */}
      <div
        className="flex-1 min-h-[100dvh] flex flex-col justify-between p-6 sm:p-10 lg:p-14 relative bg-cover bg-center"
        style={{ backgroundImage: "url('/images/onboarding/signup.jpg')" }}
      >
        <div className="absolute inset-0 bg-black/80 backdrop-blur-sm z-0" />

        <div className="relative z-10 flex-1 flex flex-col justify-between max-w-lg w-full mx-auto">
          {/* Top Header */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <span className="lg:hidden font-yrdly-display font-black text-2xl text-[#82DB7E]">
                YRDLY
              </span>
            </div>

            <button
              type="button"
              onClick={() => {
                setIsSignUp(!isSignUp);
                setError("");
              }}
              className="min-h-11 px-3 text-sm font-bold text-[#82DB7E] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#82DB7E] rounded-lg"
            >
              {isSignUp ? "Log in" : "Sign up"}
            </button>
          </div>

          {/* Form Container */}
          <div className="my-auto py-8 space-y-5 max-w-[360px] w-full mx-auto">
            {/* Form Header */}
            <div className="space-y-1 text-center sm:text-left">
              <h2 className="text-2xl font-bold font-yrdly-display text-white tracking-tight">
                {isSignUp ? "Create an account" : "Log in to Yrdly"}
              </h2>
              <p className="text-sm text-zinc-400">
                {isSignUp
                  ? "Connect with your neighbours and community"
                  : "Welcome back! Enter your details to continue"}
              </p>
            </div>

            {error && (
              <div role="alert" className="flex items-center gap-3 p-3.5 rounded-2xl bg-[#1c1214]/90 border border-red-500/35 text-red-400 text-xs font-semibold leading-snug shadow-[0_8px_25px_rgba(239,68,68,0.15)] backdrop-blur-md animate-in fade-in-0 slide-in-from-top-2 duration-200">
                <div className="w-7 h-7 rounded-xl bg-red-500/15 border border-red-500/30 flex items-center justify-center shrink-0 text-red-400 shadow-[0_0_10px_rgba(239,68,68,0.2)]">
                  <AlertCircle className="w-4 h-4 stroke-[2.2]" />
                </div>
                <span className="flex-1 min-w-0">{error}</span>
              </div>
            )}

            {user && !authLoading && !loginDestination(user.id, profile, false, nextPath) && (
              <div role="status" className="rounded-xl border border-white/20 p-3 text-sm text-white">
                We are loading your account profile. If this takes too long, retry loading it.
                <button type="button" className="block min-h-11 font-semibold text-[#82DB7E]" onClick={() => window.location.reload()}>Retry profile loading</button>
              </div>
            )}
            <form onSubmit={handleAuth} className="space-y-3">
              {isSignUp && (
                <div className="relative w-full">
                  <input
                    id="signup-name"
                    name="name"
                    autoComplete="name"
                    aria-label="Full name"
                    type="text"
                    placeholder="Full name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full h-[50px] px-4 rounded-xl bg-[#121214] border border-white/20 focus:border-white/50 focus:bg-[#18181b] outline-none text-base sm:text-sm text-white placeholder:text-zinc-400 font-yrdly-body transition-all"
                  />
                </div>
              )}

              {/* Email */}
              <div className="relative w-full">
                <input
                  id="login-email"
                  name="email"
                  autoComplete="email"
                  aria-label="Email address"
                  type="email"
                  placeholder="Email address"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full h-[50px] px-4 rounded-xl bg-[#121214] border border-white/20 focus:border-white/50 focus:bg-[#18181b] outline-none text-base sm:text-sm text-white placeholder:text-zinc-400 font-yrdly-body transition-all"
                />
              </div>

              {/* Password */}
              <div className="relative w-full flex items-center">
                <input
                  id="login-password"
                  name="password"
                  autoComplete={isSignUp ? "new-password" : "current-password"}
                  aria-label="Password"
                  type={showPassword ? "text" : "password"}
                  placeholder="Password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full h-[50px] pl-4 pr-11 rounded-xl bg-[#121214] border border-white/20 focus:border-white/50 focus:bg-[#18181b] outline-none text-base sm:text-sm text-white placeholder:text-zinc-400 font-yrdly-body transition-all"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword}
                  aria-controls="login-password"
                  className="absolute right-0.5 flex h-11 w-11 items-center justify-center rounded-lg text-zinc-400 hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#82DB7E]"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              {isSignUp && <PasswordStrengthIndicator value={password} />}

              {isSignUp && (
                <p className="text-xs leading-relaxed text-zinc-400">
                  By creating your YRDLY account, you agree to receive our newsletters and product updates by email. You can unsubscribe at any time.
                </p>
              )}}

              {/* Primary Action Button */}
              <div className="pt-1.5">
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full h-[46px] rounded-xl bg-[#82DB7E] text-black font-extrabold text-sm hover:brightness-105 active:scale-[0.99] transition-all flex items-center justify-center shadow-lg shadow-[#82DB7E]/10"
                >
                  {loading ? (
                    <Loader2 className="w-5 h-5 animate-spin text-black" />
                  ) : isSignUp ? (
                    "Create Account"
                  ) : (
                    "Log in"
                  )}
                </button>
              </div>
            </form>

          {/* Forgotten Password Link */}
          {!isSignUp && (
            <div className="text-center pt-1">
              <button
                type="button"
                onClick={() => router.push("/forgot-password")}
                className="min-h-11 px-3 text-sm text-white/75 hover:text-white transition-colors font-medium rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#82DB7E]"
              >
                Forgotten password?
              </button>
            </div>
          )}

          {/* Divider */}
          <div className="relative flex items-center py-2">
            <div className="flex-grow border-t border-white/10" />
            <span className="flex-shrink mx-4 text-[11px] font-bold text-white/30 uppercase tracking-wider">
              OR
            </span>
            <div className="flex-grow border-t border-white/10" />
          </div>

          {/* New accounts created through Google are subscribed at signup. */}
          <p className="text-center text-xs leading-relaxed text-zinc-400">
            Creating a new YRDLY account with Google also subscribes you to our newsletters and product updates. You can unsubscribe at any time.
          </p>

          {/* Social Google Login Button */}
          <button
            type="button"
            onClick={handleGoogle}
            className="w-full h-12 rounded-xl bg-[#1c1f26] border border-white/10 text-white font-bold text-sm flex items-center justify-center gap-3 hover:bg-white/10 transition-all active:scale-[0.99]"
          >
            <svg className="w-4 h-4" viewBox="0 0 24 24">
              <path
                fill="#EA4335"
                d="M12 5c1.6 0 3 .6 4.1 1.6l3.1-3.1C17.3 1.7 14.8 1 12 1 7.5 1 3.7 3.6 1.9 7.3l3.7 2.9C6.5 7.2 9 5 12 5z"
              />
              <path
                fill="#4285F4"
                d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5c-.3 1.5-1.1 2.8-2.4 3.7l3.7 2.9c2.2-2 3.7-5 3.7-8.8z"
              />
              <path
                fill="#FBBC05"
                d="M5.6 14.8c-.2-.7-.4-1.5-.4-2.3s.2-1.6.4-2.3L1.9 7.3C.7 9.7 0 12.3 0 15s.7 5.3 1.9 7.7l3.7-2.9c-.2-.7-.4-1.5-.4-2.3z"
              />
              <path
                fill="#34A853"
                d="M12 23c3.2 0 6-1.1 8-3l-3.7-2.9c-1.1.7-2.5 1.2-4.3 1.2-3 0-5.5-2.2-6.4-5.2L1.9 16C3.7 19.7 7.5 22.3 12 23z"
              />
            </svg>
            <span>Log in with Google</span>
          </button>

          {/* Mode Switch Outline Button */}
          <button
            type="button"
            onClick={() => {
              setIsSignUp(!isSignUp);
              setError("");
            }}
            className="w-full h-12 rounded-xl border border-white/20 text-white font-bold text-sm hover:bg-white/5 transition-all active:scale-[0.99]"
          >
            {isSignUp ? "Log in with existing account" : "Create new account"}
          </button>
        </div>

        {/* Footer Meta Style */}
        <div className="pt-6 text-center text-[11px] font-bold tracking-widest text-white/20 uppercase font-mono">
          YRDLY
        </div>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-[100dvh] bg-[#0b0c0f]" />}>
      <LoginFormPage />
    </Suspense>
  );
}
