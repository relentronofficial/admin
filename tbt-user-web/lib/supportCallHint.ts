// The next step a support-call card offers, exactly as the server decided it.
// Shared by the Mentorship page tiles and the floating call button so both say the same.
import type { SupportCallCategory, SupportCallsSummary } from "@/lib/api/services/supportCalls.service";

export type SupportCallCard = SupportCallsSummary["categories"][number];

export function callCardHint(card: SupportCallCard | undefined): { text: string; color: string; locked: boolean } | null {
  if (!card) return null;
  switch (card.action) {
    case "book":
      return { text: `${card.quota.remaining} free · Book Call`, color: "#22c55e", locked: false };
    case "unlock_with_coins":
      return { text: `${card.coinCost} coins · Unlock Extra Call`, color: "#eab308", locked: false };
    case "purchase_coins":
      return { text: `Buy Coins to Unlock`, color: "#eab308", locked: false };
    default:
      if (card.lockedReason === "not_included") {
        // Not in plan at all — tile is non-interactive.
        return { text: "Not in your plan", color: "#93939b", locked: true };
      }
      // quota_exhausted — still clickable so user can open the coin purchase panel.
      return {
        text: card.coinCost != null ? `${card.coinCost} coins · Extra Call` : "Limit reached · Tap for options",
        color: "#eab308",
        locked: false,
      };
  }
}

/** Same call types, order and labels as the Mentorship page tiles. */
export const SUPPORT_CALL_TYPES: Array<{ category: SupportCallCategory; label: string }> = [
  { category: "sales_support", label: "☎ Sales Calls" },
  { category: "tech_support", label: "⚙ Tech Calls" },
  { category: "content_support", label: "▶ Content Calls" },
  { category: "ad_support", label: "📢 Marketing Calls" },
  { category: "one_to_one", label: "🤝 Account Manager Calls" },
  { category: "group_call", label: "👥 Live Group Q&A" },
];
