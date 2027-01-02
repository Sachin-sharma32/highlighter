import { useState } from "react";
import { useAction, useQuery } from "convex/react";
import { Check, Zap, Loader2, Crown } from "lucide-react";
import { api } from "../../../convex/_generated/api";
import { useAppStore } from "@/store";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { friendlyErrorMessage } from "@/lib/errors";
import { toast } from "sonner";

declare global {
  interface Window {
    Razorpay: new (options: RazorpayOptions) => RazorpayInstance;
  }
}

interface RazorpayOptions {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  handler: (response: RazorpayResponse) => void;
  prefill?: { name?: string; email?: string };
  theme?: { color?: string };
  modal?: { ondismiss?: () => void };
}

interface RazorpayResponse {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

interface RazorpayInstance {
  open: () => void;
  on: (event: string, handler: (response: unknown) => void) => void;
}

const FREE_FEATURES = [
  "500 usage units across highlights, notes & whiteboards",
  "1 unit per highlight · 5 per note · 10 per whiteboard",
  "Chrome & Edge extension",
  "Tags & collections",
  "Search across highlights and notes",
];

const PREMIUM_FEATURES = [
  "Unlimited highlights, notes & whiteboards",
  "Custom highlight colors",
  "AI summaries, layman explanations & Ask Marginalia",
  "Books, audiobook TTS & synced Pomodoro",
  "Chrome & Edge extension + MCP integrations",
  "Priority support",
];

function loadRazorpayScript(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (window.Razorpay) {
      resolve();
      return;
    }
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Failed to load Razorpay"));
    document.body.appendChild(script);
  });
}

export function PricingModal() {
  const { pricingModalOpen, setPricingModalOpen } = useAppStore();
  const usage = useQuery(api.billing.getUsage);
  const createOrder = useAction(api.billing.createOrder);
  const verifyPayment = useAction(api.billing.verifyPayment);
  const [loading, setLoading] = useState(false);

  async function handleUpgrade() {
    setLoading(true);
    try {
      await loadRazorpayScript();
      const order = await createOrder();

      const rzp = new window.Razorpay({
        key: order.keyId,
        amount: order.amount,
        currency: order.currency,
        name: "Marginalia",
        description: "Premium Plan — Monthly",
        order_id: order.orderId,
        handler: async (response: RazorpayResponse) => {
          try {
            await verifyPayment({
              orderId: response.razorpay_order_id,
              paymentId: response.razorpay_payment_id,
              signature: response.razorpay_signature,
            });
            toast.success("Welcome to Premium! 🎉");
            setPricingModalOpen(false);
          } catch (err) {
            toast.error(
              friendlyErrorMessage(
                err,
                "We couldn’t verify your payment. If you were charged, contact support and we’ll sort it out.",
              ),
            );
          } finally {
            setLoading(false);
          }
        },
        theme: { color: "#c85a32" },
        modal: {
          ondismiss: () => setLoading(false),
        },
      });

      rzp.on("payment.failed", () => {
        toast.error("Payment failed. Please try again.");
        setLoading(false);
      });

      rzp.open();
    } catch (err) {
      toast.error(
        friendlyErrorMessage(
          err,
          "We couldn’t start checkout right now. Please try again in a moment.",
        ),
      );
      setLoading(false);
    }
  }

  const price = usage?.pricePaise
    ? `₹${(usage.pricePaise / 100).toFixed(0)}`
    : "₹199";

  const isPremium = usage?.plan === "premium";

  return (
    <Dialog open={pricingModalOpen} onOpenChange={setPricingModalOpen}>
      <DialogContent
        data-testid="pricing-modal"
        className="max-w-[660px] gap-0 overflow-hidden rounded-2xl border-rule-2 bg-paper p-0 font-ui shadow-paper-3"
      >
        {/* Header — warm archival paper with terracotta marker accent */}
        <div className="border-b border-rule bg-paper-2/70 px-6 pb-6 pt-8 text-center sm:px-8">
          <div className="mb-3.5 inline-flex items-center gap-1.5 rounded-full border border-accent/25 bg-accent-tint px-3 py-1 font-mono text-[10.5px] font-medium uppercase tracking-[0.1em] text-accent-2">
            <Crown size={12} />
            Marginalia plans
          </div>
          <DialogTitle className="m-0 font-display text-[28px] font-medium tracking-tight text-ink sm:text-[30px]">
            Write without limits in the margins
          </DialogTitle>
          <DialogDescription className="mx-auto mt-2 max-w-[440px] text-[13.5px] leading-relaxed text-ink-3">
            Capture unlimited highlights, notes, books, and whiteboards — with
            every AI and desktop companion feature unlocked.
          </DialogDescription>
          {usage && usage.plan === "free" ? (
            <div className="mx-auto mt-5 max-w-[460px] rounded-xl border border-rule bg-paper px-4 py-3 text-left shadow-paper-1">
              <div className="mb-1.5 flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.08em] text-ink-4">
                <span>Current usage</span>
                <span className="tabular-nums text-ink-2">
                  {usage.units ?? usage.count} / {usage.limit} units
                </span>
              </div>
              <div className="mb-2 h-1.5 w-full overflow-hidden rounded-full bg-paper-3">
                <div
                  className="h-full rounded-full bg-accent transition-all"
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round(
                        ((usage.units ?? usage.count) /
                          Math.max(1, usage.limit)) *
                          100,
                      ),
                    )}%`,
                  }}
                />
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-[11px] text-ink-3">
                <span>
                  {usage.highlights ?? 0} highlights ·{" "}
                  {usage.costs?.highlight ?? 1}/ea
                </span>
                <span>
                  {usage.notes ?? 0} notes · {usage.costs?.note ?? 5}/ea
                </span>
                <span>
                  {usage.whiteboards ?? 0} whiteboards ·{" "}
                  {usage.costs?.whiteboard ?? 10}/ea
                </span>
              </div>
            </div>
          ) : null}
        </div>

        {/* Plans */}
        <div className="grid grid-cols-1 gap-4 bg-paper p-6 sm:grid-cols-2 sm:p-7">
          {/* Free */}
          <div className="flex flex-col rounded-xl border border-rule bg-paper p-5">
            <div className="mb-1 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-4">
              Free
            </div>
            <div className="mb-4 flex items-baseline gap-1 font-display">
              <span className="text-[36px] font-medium leading-none tracking-tight text-ink">
                ₹0
              </span>
              <span className="text-[12.5px] text-ink-4">/ forever</span>
            </div>
            <ul className="flex flex-1 flex-col gap-2.5">
              {FREE_FEATURES.map((f) => (
                <li
                  key={f}
                  className="flex items-start gap-2 text-[12.5px] leading-snug text-ink-3"
                >
                  <Check size={13} className="mt-0.5 shrink-0 text-ink-4" />
                  <span>{f}</span>
                </li>
              ))}
            </ul>
            <button
              className="mt-6 flex h-9 items-center justify-center rounded-lg border border-rule bg-paper-2 text-xs font-medium text-ink-3"
              disabled
            >
              {isPremium ? "Included" : "Current plan"}
            </button>
          </div>

          {/* Premium */}
          <div className="relative flex flex-col overflow-hidden rounded-xl border-2 border-accent bg-paper-2/60 p-5 shadow-paper-2">
            {/* Badge */}
            <div className="absolute right-3.5 top-3.5 rounded-full bg-accent px-2.5 py-0.5 font-mono text-[9.5px] font-semibold uppercase tracking-[0.08em] text-paper">
              {isPremium ? "Active" : "Recommended"}
            </div>
            <div className="mb-1 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-accent-2">
              Premium
            </div>
            <div className="mb-4 flex items-baseline gap-1 font-display">
              <span className="text-[36px] font-medium leading-none tracking-tight text-ink">
                {price}
              </span>
              <span className="text-[12.5px] text-ink-4">/ month</span>
            </div>
            <ul className="flex flex-1 flex-col gap-2.5">
              {PREMIUM_FEATURES.map((f) => (
                <li
                  key={f}
                  className="flex items-start gap-2 text-[12.5px] leading-snug text-ink-2"
                >
                  <Check size={13} className="mt-0.5 shrink-0 text-accent-2" />
                  <span>{f}</span>
                </li>
              ))}
            </ul>
            <button
              onClick={() => void handleUpgrade()}
              disabled={loading || isPremium}
              className="mt-6 flex h-9 items-center justify-center gap-2 rounded-lg bg-accent text-xs font-semibold text-paper shadow-paper-1 transition-colors hover:bg-accent-2 disabled:cursor-default disabled:opacity-75"
            >
              {loading ? (
                <Loader2 size={14} className="animate-spin" />
              ) : isPremium ? (
                <Check size={14} />
              ) : (
                <Zap size={14} />
              )}
              {isPremium
                ? "Current plan"
                : loading
                  ? "Processing…"
                  : "Upgrade to Premium"}
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
