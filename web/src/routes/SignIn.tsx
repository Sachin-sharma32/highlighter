import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useAuthActions } from "@convex-dev/auth/react";
import { useConvexAuth } from "convex/react";
import { Button } from "@/components/ui/button";
import { BrandMark } from "@/components/BrandMark";

const DEV_SIGN_IN_EMAIL = "local@marginalia.dev";

function safeReturnTo(raw: string | null): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return "/";
  return raw;
}

export default function SignIn() {
  const { signIn } = useAuthActions();
  const { isAuthenticated } = useConvexAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const returnTo = safeReturnTo(searchParams.get("returnTo"));
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [isSigningInLocal, setIsSigningInLocal] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // signIn() resolves before the Convex socket finishes authenticating, so
  // navigating immediately would bounce back here. Navigate once auth lands.
  useEffect(() => {
    if (isAuthenticated) {
      const stored = sessionStorage.getItem("marginalia.returnTo");
      if (stored) {
        sessionStorage.removeItem("marginalia.returnTo");
        navigate(safeReturnTo(stored), { replace: true });
      } else {
        navigate(returnTo, { replace: true });
      }
    }
  }, [isAuthenticated, navigate, returnTo]);

  async function handleGoogleSignIn() {
    setError(null);
    setIsSigningIn(true);
    try {
      if (returnTo !== "/") {
        sessionStorage.setItem("marginalia.returnTo", returnTo);
      }
      await signIn("google");
    } catch {
      setError(
        "Google sign-in failed locally. Use local dev sign-in below or configure Google env vars.",
      );
      setIsSigningIn(false);
    }
  }

  async function handleLocalSignIn() {
    setError(null);
    setIsSigningInLocal(true);
    try {
      await signIn("playwright", { email: DEV_SIGN_IN_EMAIL });
      // Navigation happens in the isAuthenticated effect above.
    } catch {
      setError(
        "Local dev sign-in failed. Ensure `convex dev` is running and `VITE_CONVEX_URL` is set.",
      );
    } finally {
      setIsSigningInLocal(false);
    }
  }

  return (
    <div className="pt-safe pb-safe relative flex min-h-[100dvh] items-center justify-center overflow-hidden bg-paper px-5 sm:bg-paper-2">
      {/* Oversized editorial quotation mark, set into the paper */}
      <span
        aria-hidden
        className="pointer-events-none absolute -top-40 left-1/2 hidden -translate-x-[480px] select-none font-display text-[480px] leading-none text-paper-3 sm:block"
      >
        &ldquo;
      </span>
      {/* Faint margin rule down the page, like a notebook */}
      <span
        aria-hidden
        className="pointer-events-none absolute inset-y-0 left-1/2 hidden w-px -translate-x-[300px] bg-rule md:block"
      />

      <div className="relative flex w-full max-w-[420px] animate-fade-up flex-col items-center gap-8 rounded-2xl bg-paper px-3 py-8 sm:border sm:border-rule sm:p-12 sm:shadow-paper-3">
        {/* Logo */}
        <div className="flex flex-col items-center gap-3 sm:flex-row">
          <BrandMark size={52} className="sm:h-[38px] sm:w-[38px]" />
          <span className="font-display text-[24px] font-medium tracking-tight text-ink sm:text-[20px]">
            Marginalia
          </span>
        </div>

        <div className="text-center">
          <p className="mb-2.5 font-display text-[30px] font-medium tracking-tight text-ink sm:text-[28px]">
            Welcome back
          </p>
          <p className="text-[15px] leading-relaxed text-ink-3 sm:text-sm">
            The web is your book.{" "}
            <span className="h whitespace-nowrap">Write in the margins.</span>
          </p>
        </div>

        <Button
          className="h-[52px] w-full gap-2.5 rounded-2xl bg-ink text-[16px] font-semibold text-paper shadow-paper-1 transition-all duration-150 ease-out hover:bg-ink-2 hover:shadow-paper-2 active:scale-[0.98] sm:h-10 sm:rounded-lg sm:text-sm"
          disabled={isSigningIn || isSigningInLocal}
          onClick={() => void handleGoogleSignIn()}
        >
          <svg
            viewBox="0 0 24 24"
            width="16"
            height="16"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path
              d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
              fill="#4285F4"
            />
            <path
              d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
              fill="#34A853"
            />
            <path
              d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
              fill="#FBBC05"
            />
            <path
              d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
              fill="#EA4335"
            />
          </svg>
          {isSigningIn ? "Redirecting..." : "Continue with Google"}
        </Button>

        {import.meta.env.DEV && (
          <Button
            variant="outline"
            className="w-full"
            disabled={isSigningIn || isSigningInLocal}
            onClick={() => void handleLocalSignIn()}
          >
            {isSigningInLocal ? "Signing in..." : "Continue in Local Dev"}
          </Button>
        )}

        {error && (
          <p className="text-xs text-red-600 text-center m-0">{error}</p>
        )}

        <p className="text-xs text-ink-4 text-center">
          Your highlights stay private and sync across all your devices.
        </p>
      </div>
    </div>
  );
}
