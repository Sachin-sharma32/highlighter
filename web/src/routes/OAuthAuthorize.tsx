import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery } from "convex/react";
import { Check, Loader2, ShieldCheck, X } from "lucide-react";
import { api } from "../../../convex/_generated/api";
import { Button } from "@/components/ui/button";
import { friendlyErrorMessage } from "@/lib/errors";

export default function OAuthAuthorize() {
  const [searchParams] = useSearchParams();
  const user = useQuery(api.users.currentUser);
  const clientId = searchParams.get("client_id") ?? "";
  const redirectUri = searchParams.get("redirect_uri") ?? "";
  const state = searchParams.get("state") ?? undefined;
  const scope = searchParams.get("scope") ?? "mcp:tools";
  const codeChallenge = searchParams.get("code_challenge") ?? undefined;
  const codeChallengeMethod =
    searchParams.get("code_challenge_method") ?? undefined;

  const clientInfo = useQuery(
    api.mcpOAuthMutations.getClientInfo,
    clientId && redirectUri ? { clientId, redirectUri } : "skip",
  );
  const approveAuthorization = useMutation(
    api.mcpOAuthMutations.approveAuthorization,
  );

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleApprove() {
    setError(null);
    setSubmitting(true);
    try {
      const { redirectUrl } = await approveAuthorization({
        clientId,
        redirectUri,
        scope,
        state,
        codeChallenge,
        codeChallengeMethod,
      });
      window.location.href = redirectUrl;
    } catch (err) {
      setError(friendlyErrorMessage(err, "Could not complete authorization."));
      setSubmitting(false);
    }
  }

  function handleDeny() {
    if (!redirectUri) return;
    try {
      const u = new URL(redirectUri);
      u.searchParams.set("error", "access_denied");
      if (state) u.searchParams.set("state", state);
      window.location.href = u.toString();
    } catch {
      window.close();
    }
  }

  const missingParams = !clientId || !redirectUri;
  const invalidClient = clientInfo && !clientInfo.valid;

  return (
    <div className="flex min-h-screen items-center justify-center bg-paper-2 p-5 text-ink">
      <div className="w-full max-w-[440px] rounded-2xl border border-rule bg-paper p-8 shadow-paper-3">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-ink font-display text-xl font-medium text-white shadow-[0_0_0_2px_var(--accent-color)]">
            M
          </div>
          <div>
            <div className="font-display text-lg font-medium leading-tight">
              Marginalia
            </div>
            <div className="font-mono text-[10px] uppercase tracking-[0.08em] text-ink-4">
              OAuth 2.0 Authorization
            </div>
          </div>
        </div>

        {missingParams ? (
          <div className="rounded-lg border border-red-300 bg-red-50 p-4 text-xs text-red-700">
            Missing OAuth parameters (<code>client_id</code> or{" "}
            <code>redirect_uri</code>). Close this window and try reconnecting
            from your AI app.
          </div>
        ) : clientInfo === undefined ? (
          <div className="flex items-center justify-center gap-2 py-8 text-sm text-ink-3">
            <Loader2 size={15} className="animate-spin" /> Checking client…
          </div>
        ) : invalidClient ? (
          <div className="rounded-lg border border-red-300 bg-red-50 p-4 text-xs text-red-700">
            {clientInfo.error}
          </div>
        ) : (
          <div className="space-y-5">
            <div>
              <h1 className="mb-1.5 font-display text-2xl font-medium tracking-tight">
                Connect {clientInfo.clientName}?
              </h1>
              <p className="text-sm leading-relaxed text-ink-3">
                <strong className="text-ink">{clientInfo.clientName}</strong>{" "}
                wants access to your Marginalia library via MCP.
              </p>
            </div>

            <div className="space-y-2.5 rounded-xl border border-rule bg-paper-2 p-4 text-xs text-ink-2">
              <div className="flex items-start gap-2">
                <ShieldCheck
                  size={15}
                  className="mt-0.5 shrink-0 text-emerald-600"
                />
                <span>
                  Read, search, summarize, create, and update your{" "}
                  <strong>highlights, notes, collections, and to-dos</strong>.
                </span>
              </div>
              <div className="border-t border-rule pt-2 font-mono text-[10.5px] text-ink-4">
                Redirect host:{" "}
                <span className="text-ink-2">{clientInfo.redirectHost}</span>
                {user?.email ? (
                  <>
                    <br />
                    Signed in as:{" "}
                    <span className="text-ink-2">{user.email}</span>
                  </>
                ) : null}
              </div>
            </div>

            <p className="text-[11px] leading-relaxed text-ink-4">
              You can revoke this connection anytime in{" "}
              <strong>Settings → AI &amp; MCP → Personal MCP Tokens</strong>.
            </p>

            {error && (
              <div className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-700">
                {error}
              </div>
            )}

            <div className="flex items-center gap-2.5 pt-1">
              <Button
                type="button"
                variant="outline"
                disabled={submitting}
                onClick={handleDeny}
                className="h-9 flex-1 gap-1.5 text-xs"
              >
                <X size={13} /> Deny
              </Button>
              <Button
                type="button"
                disabled={submitting}
                onClick={() => void handleApprove()}
                className="h-9 flex-1 gap-1.5 text-xs"
              >
                {submitting ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <Check size={13} />
                )}
                {submitting ? "Authorizing…" : "Authorize"}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
