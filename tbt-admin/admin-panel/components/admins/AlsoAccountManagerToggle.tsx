"use client";

import { Briefcase } from "lucide-react";

/** Roles that can also hold the Business Coach role (same rule as backend lib/accountManagerRole.ts). */
export const canAlsoBeAccountManager = (role?: string | null) => role === "super_admin" || role === "admin";

/** Same rule as backend isAccountManager(): the Business Coach role, or an Admin / Super Admin who also holds it. */
export const isAccountManager = (a?: { role?: string | null; isAccountManager?: boolean | null } | null) =>
  !!a && (a.role === "account_manager" || (!!a.isAccountManager && canAlsoBeAccountManager(a.role)));

/** "Super Admin · Business Coach" for an Admin who holds both roles. */
export const adminRoleLabel = (a?: { role?: string | null; isAccountManager?: boolean | null } | null) => {
  if (!a?.role) return "";
  // The account_manager role is shown to people as "Business Coach".
  const base =
    a.role === "account_manager" ? "Business Coach" : a.role.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  return a.role !== "account_manager" && isAccountManager(a) ? `${base} · Business Coach` : base;
};

interface Props {
  role: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

/**
 * Lets an Admin / Super Admin also work as a Business Coach. They keep their
 * full access and also get Business Coach duties. Hidden for other roles: an
 * Business Coach account already is one, Mentors and Moderators cannot be.
 */
export function AlsoAccountManagerToggle({ role, checked, onChange }: Props) {
  if (!canAlsoBeAccountManager(role)) return null;
  return (
    <label className="md:col-span-2 flex items-start gap-3 bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg px-4 py-3 cursor-pointer hover:border-[#333]">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-4 w-4 accent-[#dc2626] cursor-pointer"
      />
      <span className="flex-1">
        <span className="flex items-center gap-2 text-[13px] font-semibold text-[#f0f0f0]">
          <Briefcase size={14} className="text-blue-500" /> Also a Business Coach
        </span>
        <span className="block text-[12px] text-[#a0a0a0] mt-1">
          Keeps full {role === "super_admin" ? "Super Admin" : "Admin"} access, and adds Business Coach duties: they can
          publish Business Coach Calls and members see them as a Business Coach. My Workspace lists the members
          assigned to them.
        </span>
      </span>
    </label>
  );
}
