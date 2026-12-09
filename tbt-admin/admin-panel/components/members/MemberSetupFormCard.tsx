"use client";

/** Member page: this member's Shopify Tech Setup Form (e-commerce course), with review controls. */
import { Loader2, ShoppingBag } from "lucide-react";
import { useMemberSetupForm } from "@/lib/hooks/useMembers";
import { SetupFormDetails } from "./SetupFormDetails";

export function MemberSetupFormCard({ memberId }: { memberId: string }) {
  const { data, isLoading } = useMemberSetupForm(memberId);
  return (
    <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl p-6 space-y-4">
      <p className="text-[11px] font-bold text-[#dc2626] uppercase tracking-[2px] font-rajdhani flex items-center gap-2">
        <ShoppingBag size={13} /> Shopify Tech Setup Form
      </p>
      {isLoading ? (
        <div className="flex justify-center py-3"><Loader2 size={16} className="animate-spin text-[#606060]" /></div>
      ) : data ? (
        <SetupFormDetails form={data} />
      ) : (
        <p className="text-[11px] text-[#606060]">Not submitted yet. Members fill it before their first e-commerce course video.</p>
      )}
    </div>
  );
}
