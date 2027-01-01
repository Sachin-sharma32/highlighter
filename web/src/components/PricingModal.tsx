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
        theme: { color: "#7c3aed" },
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
      <DialogContent className="max-w-[640px] overflow-hidden rounded-2xl p-0">
        {/* Header */}
        <div className="bg-gradient-to-b from-violet-500/10 to-transparent px-6 pb-4 pt-8 text-center sm:px-8">
          <div className="mb-4 inline-flex items-center gap-1.5 rounded-full bg-violet-500/15 px-3 py-1 text-xs font-medium text-violet-700 dark:text-violet-300">
            <Crown size={12} />
            Choose your plan
          </div>
          <DialogTitle className="m-0 font-display text-[26px] font-semibold tracking-tight text-ink sm:text-[28px]">
            Unlock your full reading potential
          </DialogTitle>
          <DialogDescription className="mx-auto mt-2 max-w-[440px] text-sm text-ink-3">
            Capture unlimited highlights, notes, and whiteboards — without
            counting usage units.
          </DialogDescription>
          {usage && usage.plan === "free" ? (
            <div className="mx-auto mt-4 max-w-[440px] rounded-lg border border-rule bg-paper px-4 py-3 text-left">
              <div className="mb-1 flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.08em] text-ink-4">
                <span>Your usage</span>
                <span>
                  {usage.units ?? usage.count} / {usage.limit} units
                </span>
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
        <div className="grid grid-cols-1 gap-4 px-6 pb-8 pt-2 sm:grid-cols-2 sm:px-8">
          {/* Free */}
          <div className="flex flex-col rounded-xl border border-rule bg-paper p-5">
            <div className="mb-1 font-mono text-[10px] uppercase tracking-[0.1em] text-ink-4">
              Free
            </div>
            <div className="mb-4 flex items-baseline gap-1 font-display">
              <span className="text-4xl font-semibold text-ink">₹0</span>
              <span className="text-[13px] text-ink-4">/ forever</span>
            </div>
            <ul className="flex flex-1 flex-col gap-2">
              {FREE_FEATURES.map((f) => (
                <li
                  key={f}
                  className="flex items-start gap-2 text-xs text-ink-3"
                >
                  <Check size={13} className="mt-0.5 shrink-0 text-ink-4" />
                  {f}
                </li>
              ))}
            </ul>
            <button
              className="mt-5 flex h-9 items-center justify-center rounded-lg border border-rule bg-paper-2 text-xs font-medium text-ink-4"
              disabled
            >
              {isPremium ? "Included" : "Current plan"}
            </button>
          </div>

          {/* Premium */}
          <div className="relative flex flex-col overflow-hidden rounded-xl border-2 border-violet-500 bg-paper p-5 shadow-lg">
            {/* Badge */}
            <div className="absolute right-3 top-3 rounded-full bg-gradient-to-br from-violet-500 to-purple-600 px-2 py-0.5 text-[10px] font-medium text-white">
              {isPremium ? "Active" : "Recommended"}
            </div>
            <div className="mb-1 font-mono text-[10px] uppercase tracking-[0.1em] text-violet-600 dark:text-violet-400">
              Premium
            </div>
            <div className="mb-4 flex items-baseline gap-1 font-display">
              <span className="text-4xl font-semibold text-ink">{price}</span>
              <span className="text-[13px] text-ink-4">/ month</span>
            </div>
            <ul className="flex flex-1 flex-col gap-2">
              {PREMIUM_FEATURES.map((f) => (
                <li
                  key={f}
                  className="flex items-start gap-2 text-xs text-ink-2"
                >
                  <Check
                    size={13}
                    className="mt-0.5 shrink-0 text-violet-600 dark:text-violet-400"
                  />
                  {f}
                </li>
              ))}
            </ul>
            <button
              onClick={() => void handleUpgrade()}
              disabled={loading || isPremium}
              className="mt-5 flex h-9 items-center justify-center gap-2 rounded-lg bg-gradient-to-br from-violet-500 to-purple-600 text-xs font-medium text-white shadow-md transition-all hover:scale-[1.02] disabled:cursor-default disabled:opacity-75 disabled:hover:scale-100"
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
                  : "Upgrade now"}
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
