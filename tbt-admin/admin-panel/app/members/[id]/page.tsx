"use client";

import { useState } from "react";
import { useParams, useRouter } from "next/navigation";
import {
  ChevronLeft, User, Mail, Phone, Calendar, MapPin, Briefcase,
  Trophy, Target, Loader2, Plus, X, Trash2, CheckCircle2,
  Monitor, Activity, Clock, Shield, Coins, FileText,
} from "lucide-react";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { MemberDailyActivity } from "@/components/members/MemberDailyActivity";
import { MemberActivityLog } from "@/components/members/MemberActivityLog";
import { MemberOverviewPanel } from "@/components/members/MemberOverviewPanel";
import { MemberTasksPanel } from "@/components/members/MemberTasksPanel";
import { RestrictAccessCard } from "@/components/members/RestrictAccessCard";
import { MemberSetupFormCard } from "@/components/members/MemberSetupFormCard";
import { UnlockAllVideosCard } from "@/components/members/UnlockAllVideosCard";
import { useGetMember } from "@/lib/hooks/useMembers";
import {
  useMemberProgress, useListMemberBadges, useListAllBadges,
  useAssignBadge, useRemoveBadge,
  useMemberEnrollments, useEnrollMemberInWorkshop, useRemoveMemberEnrollment,
  useListWorkshops, useMemberWatchAnalytics, useMemberActivityTimeline,
  useAddMemberCoins,
  useMemberSupportQuota, useListSupportUsage, useRecordSupportUsage, useDeleteSupportUsage,
} from "@/lib/hooks/useTbt";
import { toast } from "react-hot-toast";
import { format, isValid } from "date-fns";

const safeDate = (d: any) => {
  if (!d) return "—";
  try { const p = new Date(d); return isValid(p) ? format(p, "dd MMM yyyy") : "—"; } catch { return "—"; }
};

const statusCls = (s: string) => {
  const m: Record<string, string> = {
    active: "bg-green-500/10 text-green-400 border-green-500/20",
    completed: "bg-blue-500/10 text-blue-400 border-blue-500/20",
    paused: "bg-yellow-500/10 text-yellow-400 border-yellow-500/20",
    expired: "bg-red-500/10 text-red-400 border-red-500/20",
  };
  return m[s] || "bg-[#222] text-[#888] border-[#333]";
};

const TABS = ["Overview", "Info", "Activity", "Tasks", "Enrollments", "Progress", "Analytics", "Support Usage"] as const;
type Tab = typeof TABS[number];

/** Sign-up stores the country as a 2-letter code ("IN"); show its name ("India"). */
function countryName(code: unknown): string | null {
  if (typeof code !== "string" || !code.trim()) return null;
  const c = code.trim();
  if (!/^[A-Za-z]{2}$/.test(c)) return c;
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(c.toUpperCase()) ?? c;
  } catch {
    return c;
  }
}

export default function MemberDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<Tab>("Overview");

  const { data: memberData, isLoading: memberLoading, refetch: refetchMember } = useGetMember(id);
  const member = (memberData as any)?.data;

  const { data: progressData, isLoading: progressLoading } = useMemberProgress(id);
  const progress = (progressData as any)?.data;

  const { data: badgesData, refetch: refetchBadges } = useListMemberBadges(id);
  const memberBadges = (badgesData as any)?.data || [];
  const { data: allBadgesData } = useListAllBadges();
  const allBadges = (allBadgesData as any)?.data || [];
  const assignBadge = useAssignBadge(id);
  const removeBadge = useRemoveBadge(id);
  const [selectedBadgeId, setSelectedBadgeId] = useState("");
  const [coinAmount, setCoinAmount] = useState("");
  const [coinReason, setCoinReason] = useState("");
  const addCoins = useAddMemberCoins(id);

  const { data: enrollmentsData, refetch: refetchEnrollments } = useMemberEnrollments(id);
  const enrollments = (enrollmentsData as any)?.data || [];
  const { data: workshopsData } = useListWorkshops();
  const allWorkshops = (workshopsData as any)?.data || [];
  const enrollInWorkshop = useEnrollMemberInWorkshop(id);
  const removeEnrollment = useRemoveMemberEnrollment(id);
  const [selectedWorkshopId, setSelectedWorkshopId] = useState("");
  const [removingId, setRemovingId] = useState<string | null>(null);

  const [expandedWorkshop, setExpandedWorkshop] = useState<string | null>(null);
  const [analyticsPage, setAnalyticsPage] = useState(1);
  const { data: analyticsData, isLoading: analyticsLoading } = useMemberWatchAnalytics(id, analyticsPage);
  const analytics = (analyticsData as any)?.data;
  const { data: timelineData } = useMemberActivityTimeline(id);
  const timeline = (timelineData as any)?.data || [];

  // Support usage tab
  const { data: quotaData, isLoading: quotaLoading, refetch: refetchQuota } = useMemberSupportQuota(id);
  const quota = (quotaData as any);
  const { data: usageData, isLoading: usageLoading, refetch: refetchUsage } = useListSupportUsage({ memberId: id, limit: 50 });
  const usageRows = (usageData as any)?.data || [];
  const recordUsage = useRecordSupportUsage();
  const deleteUsage = useDeleteSupportUsage();
  const [showRecordModal, setShowRecordModal] = useState(false);
  const [recordType, setRecordType] = useState<string>("tech_support");
  const [recordNotes, setRecordNotes] = useState("");

  const enrolledWorkshopIds = new Set(enrollments.map((e: any) => e.workshopId));
  const unenrolled = allWorkshops.filter((w: any) => !enrolledWorkshopIds.has(w.id));

  const handleAssignBadge = async () => {
    if (!selectedBadgeId) return;
    try { await assignBadge.mutateAsync(selectedBadgeId); toast.success("Badge assigned"); setSelectedBadgeId(""); refetchBadges(); }
    catch (e: any) { toast.error(e.message || "Failed"); }
  };

  const handleRemoveBadge = async (badgeId: string) => {
    try { await removeBadge.mutateAsync(badgeId); toast.success("Badge removed"); refetchBadges(); }
    catch (e: any) { toast.error(e.message || "Failed"); }
  };

  const handleAddCoins = async () => {
    const amount = parseInt(coinAmount, 10);
    if (!amount || amount <= 0) { toast.error("Enter a valid amount"); return; }
    try {
      const res: any = await addCoins.mutateAsync({ amount, reason: coinReason.trim() || undefined });
      toast.success(`Added ${amount} coins. New balance: ${res?.newBalance ?? "—"}`);
      setCoinAmount("");
      setCoinReason("");
      refetchMember();
    } catch (e: any) { toast.error(e.message || "Failed to add coins"); }
  };

  const handleRecordUsage = async () => {
    try {
      await recordUsage.mutateAsync({ memberId: id, type: recordType as any, notes: recordNotes.trim() || undefined });
      toast.success("Session recorded");
      setShowRecordModal(false);
      setRecordNotes("");
      refetchQuota();
      refetchUsage();
    } catch (e: any) { toast.error(e.message || "Failed to record session"); }
  };

  const handleDeleteUsage = async (usageId: string) => {
    try {
      await deleteUsage.mutateAsync(usageId);
      toast.success("Record deleted");
      refetchQuota();
      refetchUsage();
    } catch (e: any) { toast.error(e.message || "Failed"); }
  };

  const handleEnroll = async () => {
    if (!selectedWorkshopId) return;
    try { await enrollInWorkshop.mutateAsync(selectedWorkshopId); toast.success("Enrolled"); setSelectedWorkshopId(""); refetchEnrollments(); }
    catch (e: any) { toast.error(e.message || "Failed"); }
  };

  const handleRemoveEnrollment = async (workshopId: string) => {
    try { await removeEnrollment.mutateAsync(workshopId); toast.success("Removed"); setRemovingId(null); refetchEnrollments(); }
    catch (e: any) { toast.error(e.message || "Failed"); }
  };

  const labelCls = "text-[10px] font-bold text-[#777] uppercase tracking-widest font-rajdhani";
  const valueCls = "text-sm text-[#f0f0f0] font-medium mt-0.5";

  return (
    <DashboardLayout>
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Back + header */}
        <div className="flex items-start gap-4">
          <button
            onClick={() => router.push("/members")}
            className="flex items-center gap-1.5 text-[#888] hover:text-white text-[12px] font-bold uppercase tracking-widest font-rajdhani transition-colors mt-1"
          >
            <ChevronLeft size={15} /> Members
          </button>
          {!memberLoading && member?.profilePhotoUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={member.profilePhotoUrl}
              alt={`${member.firstName || "Member"} profile photo`}
              className="w-14 h-14 rounded-full object-cover border border-[#2a2a2a] shrink-0"
            />
          )}
          <div className="flex-1">
            {memberLoading ? (
              <div className="h-7 w-48 rounded bg-[#1a1a1a] animate-pulse" />
            ) : (
              <>
                <h1 className="font-rajdhani text-2xl font-bold tracking-tight text-[#f0f0f0] uppercase">
                  {member ? `${member.firstName || ""} ${member.lastName || ""}`.trim() || member.email : "Member"}
                </h1>
                <p className="text-[12px] text-[#888] font-medium uppercase tracking-[1px] font-rajdhani mt-0.5">
                  {member?.email}
                </p>
              </>
            )}
          </div>
        </div>

        {/* Tab bar */}
        <div className="flex border-b border-[#2a2a2a]">
          {TABS.map(tab => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={`px-6 py-3 font-rajdhani font-bold text-[11px] uppercase tracking-[2px] border-b-2 transition-all ${activeTab === tab ? "border-[#dc2626] text-[#f0f0f0]" : "border-transparent text-[#888] hover:text-[#a0a0a0]"}`}
            >
              {tab === "Enrollments" && enrollments.length > 0 ? `${tab} (${enrollments.length})` : tab}
            </button>
          ))}
        </div>

        {/* ── INFO TAB ── */}
        {activeTab === "Overview" && (
          <MemberOverviewPanel memberId={id} context="page" layout="page" />
        )}

        {activeTab === "Info" && (
          <div className="space-y-6">
            {memberLoading ? (
              <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl p-6 animate-pulse h-48" />
            ) : member && (
              <>
                {/* Personal details card */}
                <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl p-6 space-y-5">
                  <p className="text-[11px] font-bold text-[#dc2626] uppercase tracking-[2px] font-rajdhani flex items-center gap-2"><User size={13} /> Personal Details</p>
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-5">
                    {[
                      { label: "First Name", value: member.firstName },
                      { label: "Last Name", value: member.lastName || (member.hasLastName === false ? "No last name" : null) },
                      { label: "Email", value: member.email, icon: <Mail size={11} className="inline mr-1" /> },
                      { label: "Phone", value: member.phone || member.contactNumber, icon: <Phone size={11} className="inline mr-1" /> },
                      { label: "Date of Birth", value: safeDate(member.dob || member.dateOfBirth), icon: <Calendar size={11} className="inline mr-1" /> },
                      { label: "Gender", value: member.gender },
                      { label: "City", value: member.city, icon: <MapPin size={11} className="inline mr-1" /> },
                      { label: "State", value: member.state },
                      { label: "Country", value: countryName(member.country) },
                      { label: "Tier", value: member.tier ? `Tier ${member.tier}` : null },
                    ].map(({ label, value, icon }) => (
                      <div key={label}>
                        <p className={labelCls}>{label}</p>
                        <p className={valueCls}>{icon}{value || "—"}</p>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Shopify Tech Setup Form — filled before the e-commerce course videos */}
                <MemberSetupFormCard memberId={id} />

                {/* Restrict Access — admin-only monthly mentorship video sets */}
                <RestrictAccessCard memberId={id} />

                {/* Testing — unlock every course and mentorship video for this member */}
                <UnlockAllVideosCard memberId={id} />

                {/* KYC documents uploaded in the onboarding form */}
                <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl p-6 space-y-4">
                  <p className="text-[11px] font-bold text-[#dc2626] uppercase tracking-[2px] font-rajdhani flex items-center gap-2"><FileText size={13} /> Documents</p>
                  {Array.isArray(member.kycDocuments) && member.kycDocuments.length > 0 ? (
                    <ul className="space-y-2">
                      {member.kycDocuments.map((doc: any) => (
                        <li key={doc.id}>
                          <a href={doc.documentUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 text-sm text-[#f0f0f0] hover:text-[#dc2626] transition-colors">
                            <FileText size={13} className="text-[#dc2626]" />
                            <span className="capitalize">{String(doc.documentType ?? "Document").replace(/_/g, " ")}</span>
                            <span className="text-[10px] uppercase text-[#808080]">({doc.status})</span>
                          </a>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-[#808080]">No documents uploaded.</p>
                  )}
                </div>

                {/* Business details */}
                {(member.businessName || member.productServiceType) && (
                  <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl p-6 space-y-5">
                    <p className="text-[11px] font-bold text-[#dc2626] uppercase tracking-[2px] font-rajdhani flex items-center gap-2"><Briefcase size={13} /> Business Details</p>
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-5">
                      {[
                        { label: "Business Name", value: member.businessName || (member.hasBusiness === false ? "No business yet" : null) },
                        { label: "Business Type", value: member.productServiceType },
                        { label: "Annual Turnover", value: member.annualTurnover },
                        { label: "GST Number", value: member.gstNumber || (member.hasGst === false ? "No GST" : null) },
                        { label: "Goal (90 Days)", value: member.goalAfter90Days },
                        { label: "Established", value: safeDate(member.businessEstablishedOn) },
                      ].map(({ label, value }) => (
                        <div key={label}>
                          <p className={labelCls}>{label}</p>
                          <p className={valueCls}>{value || "—"}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Subscription */}
                {(member.subscriptionStart || member.subscriptionEnd) && (
                  <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl p-6 space-y-4">
                    <p className="text-[11px] font-bold text-[#dc2626] uppercase tracking-[2px] font-rajdhani">Subscription</p>
                    <div className="grid grid-cols-2 gap-5">
                      <div><p className={labelCls}>Start</p><p className={valueCls}>{safeDate(member.subscriptionStart)}</p></div>
                      <div><p className={labelCls}>End</p><p className={valueCls}>{safeDate(member.subscriptionEnd)}</p></div>
                    </div>
                  </div>
                )}

                {/* Badges */}
                <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl p-6 space-y-4">
                  <p className="text-[11px] font-bold text-[#dc2626] uppercase tracking-[2px] font-rajdhani flex items-center gap-2"><Trophy size={13} /> Badges</p>
                  <div className="flex flex-wrap gap-2 min-h-[28px]">
                    {memberBadges.length === 0
                      ? <p className="text-[#777] text-sm italic">No badges assigned.</p>
                      : memberBadges.map((mb: any) => (
                        <div key={mb.id} className="flex items-center gap-2 px-3 py-1.5 bg-[#1a1a1a] border border-[#333] rounded-lg">
                          {mb.badge?.iconUrl && <img src={mb.badge.iconUrl} alt="" className="w-4 h-4 object-contain" />}
                          <span className="text-[12px] font-bold text-[#f0f0f0]">{mb.badge?.label || mb.badge?.name}</span>
                          <button onClick={() => handleRemoveBadge(mb.badgeId)} className="text-[#777] hover:text-red-400"><X size={12} /></button>
                        </div>
                      ))}
                  </div>
                  {allBadges.length > 0 && (
                    <div className="flex gap-2">
                      <select value={selectedBadgeId} onChange={e => setSelectedBadgeId(e.target.value)} className="flex-1 bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-10 px-4 text-white text-sm outline-none focus:border-[#dc2626] transition-all appearance-none">
                        <option value="">Select a badge to assign...</option>
                        {allBadges.map((b: any) => <option key={b.id} value={b.id}>{b.label || b.name}</option>)}
                      </select>
                      <button onClick={handleAssignBadge} disabled={!selectedBadgeId || assignBadge.isPending} className="px-5 py-2 bg-[#dc2626] hover:bg-red-700 text-white rounded-lg font-rajdhani font-bold text-[12px] uppercase tracking-widest transition-all flex items-center gap-2 disabled:opacity-50">
                        {assignBadge.isPending ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />} Assign
                      </button>
                    </div>
                  )}
                </div>

                {/* TBT Coins */}
                <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <p className="text-[11px] font-bold text-[#dc2626] uppercase tracking-[2px] font-rajdhani flex items-center gap-2">
                      <Coins size={13} /> TBT Coins
                    </p>
                    {member?.coinBalance != null && (
                      <span className="flex items-center gap-1.5 px-3 py-1 rounded-full text-[12px] font-bold" style={{ background: "rgba(251,191,36,0.12)", color: "#fbbf24" }}>
                        <Coins size={12} /> {member.coinBalance.toLocaleString()} coins
                      </span>
                    )}
                  </div>
                  <p className="text-[12px] text-[#888]">
                    Grant coins to this member. Coins are used to purchase extra lifelines in course focus-mode.
                  </p>
                  <div className="flex gap-2">
                    <input
                      type="number"
                      min={1}
                      max={100000}
                      placeholder="Amount (e.g. 100)"
                      value={coinAmount}
                      onChange={e => setCoinAmount(e.target.value)}
                      className="w-36 bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-10 px-4 text-white text-sm outline-none focus:border-[#dc2626] transition-all"
                    />
                    <input
                      type="text"
                      placeholder="Reason (optional)"
                      value={coinReason}
                      onChange={e => setCoinReason(e.target.value)}
                      className="flex-1 bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-10 px-4 text-white text-sm outline-none focus:border-[#dc2626] transition-all"
                    />
                    <button
                      onClick={handleAddCoins}
                      disabled={!coinAmount || addCoins.isPending}
                      className="px-5 py-2 bg-[#d97706] hover:bg-amber-600 text-white rounded-lg font-rajdhani font-bold text-[12px] uppercase tracking-widest transition-all flex items-center gap-2 disabled:opacity-50 shrink-0"
                    >
                      {addCoins.isPending ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />} Add Coins
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* ── ENROLLMENTS TAB ── */}
        {activeTab === "Enrollments" && (
          <div className="space-y-4">
            <div className="flex gap-2">
              <select value={selectedWorkshopId} onChange={e => setSelectedWorkshopId(e.target.value)} className="flex-1 bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white text-sm outline-none focus:border-[#dc2626] transition-all appearance-none">
                <option value="">Select workshop to enroll...</option>
                {unenrolled.map((w: any) => <option key={w.id} value={w.id}>{w.title}</option>)}
              </select>
              <button onClick={handleEnroll} disabled={!selectedWorkshopId || enrollInWorkshop.isPending} className="px-5 py-2 bg-[#dc2626] hover:bg-red-700 text-white rounded-lg font-rajdhani font-bold text-[12px] uppercase tracking-widest transition-all flex items-center gap-2 shrink-0 disabled:opacity-50">
                {enrollInWorkshop.isPending ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />} Enroll
              </button>
            </div>

            {enrollments.length === 0 ? (
              <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl text-center py-16 space-y-3">
                <Briefcase size={32} className="mx-auto text-[#666]" />
                <p className="text-[#777] text-sm font-rajdhani font-bold uppercase tracking-widest">Not enrolled in any workshops</p>
              </div>
            ) : (
              <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl overflow-hidden">
                <table className="w-full">
                  <thead>
                    <tr className="bg-[#1a1a1a] border-b border-[#2a2a2a]">
                      <th className="px-5 py-4 text-left text-[10px] uppercase tracking-[2px] text-[#888] font-bold font-rajdhani">Workshop</th>
                      <th className="px-4 py-4 text-left text-[10px] uppercase tracking-[2px] text-[#888] font-bold font-rajdhani">Status</th>
                      <th className="px-4 py-4 text-left text-[10px] uppercase tracking-[2px] text-[#888] font-bold font-rajdhani">Enrolled</th>
                      <th className="px-4 py-4 w-[48px]" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#222]">
                    {enrollments.map((e: any) => (
                      <tr key={e.id} className="hover:bg-white/[0.02] transition-colors">
                        <td className="px-5 py-3.5 font-bold text-[#f0f0f0] text-[13px]">{e.workshop?.title || "—"}</td>
                        <td className="px-4 py-3.5">
                          <span className={`inline-flex px-2 py-0.5 rounded border text-[9px] font-bold uppercase tracking-widest font-rajdhani ${statusCls(e.status)}`}>{e.status}</span>
                        </td>
                        <td className="px-4 py-3.5 text-[#888] text-[12px]">{safeDate(e.enrolledAt)}</td>
                        <td className="px-4 py-3.5">
                          {removingId === e.workshopId ? (
                            <div className="flex gap-1">
                              <button onClick={() => handleRemoveEnrollment(e.workshopId)} className="text-[10px] text-red-400 font-bold font-rajdhani uppercase">Yes</button>
                              <span className="text-[#666]">/</span>
                              <button onClick={() => setRemovingId(null)} className="text-[10px] text-[#888] font-bold font-rajdhani uppercase">No</button>
                            </div>
                          ) : (
                            <button onClick={() => setRemovingId(e.workshopId)} className="p-1.5 text-[#777] hover:text-red-400 hover:bg-red-400/10 rounded transition-all"><Trash2 size={13} /></button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* ── PROGRESS TAB ── */}
        {activeTab === "Progress" && (
          <div className="space-y-4">
            {progressLoading ? (
              <div className="flex items-center gap-2 text-[#888] py-16 justify-center"><Loader2 size={22} className="animate-spin" /> Loading progress...</div>
            ) : (!progress?.workshops?.length && !progress?.courses?.length) ? (
              <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl text-center py-16 space-y-3">
                <Target size={32} className="mx-auto text-[#666]" />
                <p className="text-[#777] text-sm font-rajdhani font-bold uppercase tracking-widest">No progress data available</p>
              </div>
            ) : (<>
              {(progress.courses ?? []).length > 0 && (
                <>
                  <p className="text-[10px] font-bold text-[#888] uppercase tracking-[2px] font-rajdhani pt-1">Courses</p>
                  {progress.courses.map((c: any) => {
                    const pct = c.overallPercent ?? 0;
                    const pctColor = pct >= 100 ? "#22c55e" : pct > 50 ? "#eab308" : "#dc2626";
                    return (
                      <div key={c.courseId} className="bg-[#181818] border border-[#2a2a2a] rounded-xl px-6 py-5">
                        <div className="flex items-center gap-3 mb-2.5">
                          <p className="font-bold text-[#f0f0f0] text-sm truncate flex-1">{c.courseTitle}</p>
                          {c.status && (
                            <span className={`inline-flex px-2 py-0.5 rounded border text-[9px] font-bold uppercase tracking-widest font-rajdhani ${statusCls(c.status)}`}>{c.status}</span>
                          )}
                        </div>
                        <div className="flex items-center gap-3">
                          <div className="flex-1 h-1.5 bg-[#111] rounded-full overflow-hidden">
                            <div className="h-full rounded-full transition-all" style={{ width: `${pct}%`, backgroundColor: pctColor }} />
                          </div>
                          <span className="text-[12px] font-bold font-rajdhani shrink-0" style={{ color: pctColor }}>{pct}%</span>
                          <span className="text-[11px] text-[#888] shrink-0">{c.completedCount}/{c.totalCount} eps</span>
                        </div>
                        {c.lastActiveAt && (
                          <p className="text-[10px] text-[#888] font-rajdhani uppercase tracking-widest mt-2">
                            Last active: <span className="text-[#a0a0a0]">{safeDate(c.lastActiveAt)}</span>
                          </p>
                        )}
                      </div>
                    );
                  })}
                </>
              )}
              {(progress.workshops ?? []).length > 0 && (
                <p className="text-[10px] font-bold text-[#888] uppercase tracking-[2px] font-rajdhani pt-3">Workshops</p>
              )}
              {progress.workshops.map((w: any) => {
                const isExp = expandedWorkshop === w.workshopId;
                const pct = w.overallPercent ?? 0;
                const pctColor = pct >= 100 ? "#22c55e" : pct > 50 ? "#eab308" : "#dc2626";

                return (
                  <div key={w.workshopId} className="bg-[#181818] border border-[#2a2a2a] rounded-xl overflow-hidden">
                    {/* Header row */}
                    <button
                      className="w-full px-6 py-5 flex items-center gap-4 hover:bg-white/[0.02] transition-colors text-left"
                      onClick={() => setExpandedWorkshop(isExp ? null : w.workshopId)}
                    >
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-3 mb-2.5">
                          <p className="font-bold text-[#f0f0f0] text-sm truncate">{w.workshopTitle}</p>
                          {w.status && (
                            <span className={`inline-flex px-2 py-0.5 rounded border text-[9px] font-bold uppercase tracking-widest font-rajdhani ${statusCls(w.status)}`}>{w.status}</span>
                          )}
                        </div>
                        <div className="flex items-center gap-3">
                          <div className="flex-1 h-1.5 bg-[#111] rounded-full overflow-hidden">
                            <div className="h-full rounded-full transition-all" style={{ width: `${pct}%`, backgroundColor: pctColor }} />
                          </div>
                          <span className="text-[12px] font-bold font-rajdhani shrink-0" style={{ color: pctColor }}>{pct}%</span>
                          <span className="text-[11px] text-[#888] shrink-0">{w.completedCount}/{w.totalCount} eps</span>
                        </div>
                      </div>
                      <ChevronLeft size={15} className={`shrink-0 text-[#777] transition-transform ${isExp ? "-rotate-90" : "rotate-180"}`} />
                    </button>

                    {/* Expanded details */}
                    {isExp && (
                      <div className="border-t border-[#2a2a2a] px-6 py-5 space-y-6">
                        {w.lastActiveAt && (
                          <p className="text-[10px] text-[#888] font-rajdhani uppercase tracking-widest">
                            Last active: <span className="text-[#a0a0a0]">{safeDate(w.lastActiveAt)}</span>
                          </p>
                        )}

                        {/* Challenge breakdown */}
                        {w.challenges?.length > 0 && (
                          <div>
                            <p className="text-[11px] font-bold text-[#888] uppercase tracking-[2px] font-rajdhani mb-3">Challenge Breakdown</p>
                            <div className="bg-[#111] rounded-xl overflow-hidden">
                              <table className="w-full">
                                <thead>
                                  <tr className="border-b border-[#1f1f1f]">
                                    <th className="px-4 py-3 text-left text-[10px] uppercase tracking-widest text-[#777] font-bold font-rajdhani">Challenge</th>
                                    <th className="px-4 py-3 text-center text-[10px] uppercase tracking-widest text-[#777] font-bold font-rajdhani">Episodes</th>
                                    <th className="px-4 py-3 text-right text-[10px] uppercase tracking-widest text-[#777] font-bold font-rajdhani">Progress</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-[#1a1a1a]">
                                  {w.challenges.map((ch: any, i: number) => {
                                    const cp = ch.percent ?? (ch.totalCount ? Math.round((ch.completedCount / ch.totalCount) * 100) : 0);
                                    const cpColor = cp >= 100 ? "#22c55e" : cp > 50 ? "#eab308" : "#dc2626";
                                    return (
                                      <tr key={i} className="hover:bg-white/[0.02] transition-colors">
                                        <td className="px-4 py-3 text-[#a0a0a0] text-[12px]">
                                          {cp >= 100 && <CheckCircle2 size={12} className="inline mr-1.5 text-green-400" />}
                                          {ch.title}
                                        </td>
                                        <td className="px-4 py-3 text-center text-[#888] text-[11px]">{ch.completedCount}/{ch.totalCount}</td>
                                        <td className="px-4 py-3 text-right">
                                          <span className="text-[12px] font-bold font-rajdhani" style={{ color: cpColor }}>{cp}%</span>
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        )}

                        {/* Assignment submissions */}
                        {w.assignments?.length > 0 && (
                          <div>
                            <p className="text-[11px] font-bold text-[#888] uppercase tracking-[2px] font-rajdhani mb-3">Assignment Submissions</p>
                            <div className="space-y-2">
                              {w.assignments.map((a: any, i: number) => (
                                <div key={i} className="flex items-start gap-3 bg-[#111] rounded-lg px-4 py-3">
                                  <CheckCircle2 size={14} className={`shrink-0 mt-0.5 ${a.isSubmitted ? "text-green-400" : "text-[#666]"}`} />
                                  <div className="flex-1 min-w-0">
                                    <p className="text-[12px] font-medium text-[#a0a0a0] truncate">{a.title}</p>
                                    {a.submittedAt && <p className="text-[10px] text-[#777] mt-0.5">{safeDate(a.submittedAt)}</p>}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </>)}
          </div>
        )}
        {/* ── ANALYTICS TAB ── */}
        {activeTab === "Analytics" && (
          <div className="space-y-6">
            {analyticsLoading ? (
              <div className="flex items-center gap-2 text-[#888] py-16 justify-center"><Loader2 size={22} className="animate-spin" /> Loading analytics...</div>
            ) : analytics ? (
              <>
                {/* Stats strip */}
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
                  {[
                    { label: "Total Watch", value: `${Math.round((analytics.stats.totalWatchSeconds ?? 0) / 60)}m`, icon: Clock },
                    { label: "Episodes", value: analytics.stats.totalEpisodes ?? 0, icon: Activity },
                    { label: "Completed", value: analytics.stats.completedEpisodes ?? 0, icon: CheckCircle2 },
                    { label: "In Progress", value: analytics.stats.inProgressEpisodes ?? 0, icon: Target },
                    { label: "Completion", value: `${analytics.stats.completionRate ?? 0}%`, icon: Trophy },
                    { label: "Security Flags", value: analytics.stats.securityFlagCount ?? 0, icon: Shield },
                  ].map(({ label, value, icon: Icon }) => (
                    <div key={label} className="bg-[#181818] border border-[#2a2a2a] rounded-xl p-4">
                      <div className="flex items-center gap-2 mb-1.5">
                        <Icon size={12} className="text-[#888]" />
                        <p className="text-[9px] uppercase tracking-widest text-[#888] font-bold font-rajdhani">{label}</p>
                      </div>
                      <p className="font-rajdhani text-xl font-bold text-[#f0f0f0]">{value}</p>
                    </div>
                  ))}
                </div>

                {/* Watch history */}
                <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl overflow-hidden">
                  <div className="px-6 py-4 border-b border-[#2a2a2a] flex items-center gap-2">
                    <Activity size={14} className="text-[#888]" />
                    <h3 className="font-rajdhani text-[13px] font-bold uppercase tracking-[2px] text-[#a0a0a0]">Watch History</h3>
                    <span className="ml-auto text-[10px] text-[#777]">Total: {analytics?.historyTotal ?? analytics?.history?.length ?? 0}</span>
                  </div>
                  {(analytics.history ?? []).length === 0 ? (
                    <div className="text-center py-10 text-[#777] text-sm italic">No watch history.</div>
                  ) : (
                    <table className="w-full">
                      <thead>
                        <tr className="bg-[#1a1a1a] border-b border-[#2a2a2a]">
                          <th className="px-5 py-3 text-left text-[9px] uppercase tracking-widest text-[#777] font-bold font-rajdhani">Episode</th>
                          <th className="px-4 py-3 text-left text-[9px] uppercase tracking-widest text-[#777] font-bold font-rajdhani">Workshop</th>
                          <th className="px-4 py-3 text-right text-[9px] uppercase tracking-widest text-[#777] font-bold font-rajdhani">Progress</th>
                          <th className="px-4 py-3 text-right text-[9px] uppercase tracking-widest text-[#777] font-bold font-rajdhani">Last Watched</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#1f1f1f]">
                        {(analytics.history ?? []).map((h: any) => (
                          <tr key={h.episodeId} className="hover:bg-white/[0.02]">
                            <td className="px-5 py-3">
                              <div className="flex items-center gap-2">
                                {h.isCompleted && <CheckCircle2 size={11} className="text-green-400 shrink-0" />}
                                <span className="text-[12px] text-[#a0a0a0] truncate max-w-[180px]">{h.episodeTitle}</span>
                              </div>
                            </td>
                            <td className="px-4 py-3 text-[11px] text-[#888] truncate max-w-[160px]">{h.workshopTitle}</td>
                            <td className="px-4 py-3 text-right">
                              <span className="text-[12px] font-bold font-rajdhani" style={{ color: h.progressPct >= 100 ? "#22c55e" : h.progressPct > 50 ? "#eab308" : "#dc2626" }}>
                                {h.progressPct}%
                              </span>
                            </td>
                            <td className="px-4 py-3 text-right text-[10px] text-[#777]">{safeDate(h.lastWatchedAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                  {/* Pagination */}
                  {(analytics?.historyTotal ?? 0) > 25 && (
                    <div className="px-6 py-3 border-t border-[#1f1f1f] flex items-center justify-between">
                      <button onClick={() => setAnalyticsPage(p => Math.max(1, p - 1))} disabled={analyticsPage === 1} className="text-[11px] font-bold font-rajdhani uppercase tracking-widest text-[#888] hover:text-white disabled:opacity-30 transition-colors">← Prev</button>
                      <span className="text-[10px] text-[#777]">Page {analyticsPage}</span>
                      <button onClick={() => setAnalyticsPage(p => p + 1)} disabled={(analytics.history ?? []).length < 25} className="text-[11px] font-bold font-rajdhani uppercase tracking-widest text-[#888] hover:text-white disabled:opacity-30 transition-colors">Next →</button>
                    </div>
                  )}
                </div>

                {/* Devices */}
                {(analytics.devices ?? []).length > 0 && (
                  <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl overflow-hidden">
                    <div className="px-6 py-4 border-b border-[#2a2a2a] flex items-center gap-2">
                      <Monitor size={14} className="text-[#888]" />
                      <h3 className="font-rajdhani text-[13px] font-bold uppercase tracking-[2px] text-[#a0a0a0]">Active Devices (30 days)</h3>
                    </div>
                    <div className="divide-y divide-[#1f1f1f]">
                      {(analytics.devices ?? []).map((d: any) => (
                        <div key={d.id} className="px-6 py-3 flex items-center gap-4">
                          <Monitor size={14} className="text-[#777] shrink-0" />
                          <div className="flex-1 min-w-0">
                            <p className="text-[12px] font-bold text-[#a0a0a0]">{d.browser} on {d.os}</p>
                            <p className="text-[10px] text-[#777]">{d.ipAddress || "—"} · Last active {safeDate(d.lastActiveAt)}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Security events */}
                {(analytics.securityEvents ?? []).length > 0 && (
                  <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl overflow-hidden">
                    <div className="px-6 py-4 border-b border-[#2a2a2a] flex items-center gap-2">
                      <Shield size={14} className="text-orange-400" />
                      <h3 className="font-rajdhani text-[13px] font-bold uppercase tracking-[2px] text-orange-400">Security Events</h3>
                    </div>
                    <div className="divide-y divide-[#1f1f1f]">
                      {(analytics.securityEvents ?? []).map((ev: any) => (
                        <div key={ev.id} className="px-6 py-3 flex items-start gap-3">
                          <Shield size={12} className="text-orange-400 mt-0.5 shrink-0" />
                          <div>
                            <p className="text-[12px] font-bold text-orange-400 font-rajdhani uppercase tracking-wide">{ev.eventType.replace(/_/g, " ")}</p>
                            <p className="text-[10px] text-[#777] mt-0.5">{safeDate(ev.createdAt)}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Activity timeline */}
                {timeline.length > 0 && (
                  <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl overflow-hidden">
                    <div className="px-6 py-4 border-b border-[#2a2a2a] flex items-center gap-2">
                      <Activity size={14} className="text-[#888]" />
                      <h3 className="font-rajdhani text-[13px] font-bold uppercase tracking-[2px] text-[#a0a0a0]">Activity Timeline</h3>
                    </div>
                    <div className="divide-y divide-[#1f1f1f] max-h-[320px] overflow-y-auto">
                      {timeline.map((entry: any) => (
                        <div key={entry.id} className="px-6 py-3 flex items-start gap-3">
                          <div className="w-1.5 h-1.5 rounded-full bg-[#dc2626] mt-1.5 shrink-0" />
                          <div>
                            <p className="text-[12px] font-bold text-[#a0a0a0] font-rajdhani uppercase tracking-wide">{entry.action.replace(/_/g, " ")}</p>
                            <p className="text-[10px] text-[#777] mt-0.5">{safeDate(entry.createdAt)}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="text-center py-16 text-[#777] text-sm italic">No analytics data.</div>
            )}
          </div>
        )}

        {/* ── ACTIVITY TAB — Daily Time Spent + Points Log ── */}
        {activeTab === "Activity" && (
          <div className="space-y-8">
            <MemberDailyActivity memberId={id} />
            <div className="border-t border-[#2a2a2a]" />
            <MemberActivityLog memberId={id} />
          </div>
        )}

        {/* ── TASKS TAB — every task submission, its files and review log ── */}
        {activeTab === "Tasks" && <MemberTasksPanel memberId={id} />}

        {/* ── SUPPORT USAGE TAB ── */}
        {activeTab === "Support Usage" && (
          <div className="space-y-6">
            {/* Record session button */}
            <div className="flex justify-end">
              <button
                onClick={() => setShowRecordModal(true)}
                className="flex items-center gap-2 px-4 py-2 rounded-lg bg-[#dc2626] hover:bg-red-700 text-white text-[12px] font-bold uppercase tracking-widest font-rajdhani transition-colors"
              >
                <Plus size={13} /> Record Session
              </button>
            </div>

            {/* Quota cards */}
            {quotaLoading ? (
              <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                {[0,1,2,3,4,5].map(i => <div key={i} className="h-24 rounded-xl bg-[#181818] animate-pulse" />)}
              </div>
            ) : quota && (
              <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                {[
                  { label: "Tech Support", key: "techSupport", color: "#3b82f6" },
                  { label: "Ad Support", key: "adSupport", color: "#8b5cf6" },
                  { label: "Group Calls", key: "groupCall", color: "#22c55e" },
                  { label: "Call Credits", key: "callCredits", color: "#f59e0b" },
                  { label: "Lifelines", key: "lifelines", color: "#ec4899" },
                ].map(({ label, key, color }) => {
                  const q = quota[key];
                  const total = key === "lifelines" ? q?.total : q?.allocated;
                  const used = key === "lifelines" ? q?.used : q?.used;
                  const remaining = key === "lifelines" ? q?.remaining : q?.remaining;
                  const pct = total > 0 ? Math.round((used / total) * 100) : 0;
                  return (
                    <div key={key} className="bg-[#181818] border border-[#2a2a2a] rounded-xl p-4">
                      <p className="text-[10px] font-bold uppercase tracking-widest text-[#888] font-rajdhani mb-2">{label}</p>
                      <p className="text-2xl font-bold font-rajdhani" style={{ color }}>{remaining ?? "—"} <span className="text-sm text-[#666]">/ {total ?? "—"}</span></p>
                      <p className="text-[10px] text-[#777] mt-1">{used ?? 0} used · {pct}%</p>
                    </div>
                  );
                })}
                <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl p-4">
                  <p className="text-[10px] font-bold uppercase tracking-widest text-[#888] font-rajdhani mb-2">Plan</p>
                  <p className="text-lg font-bold font-rajdhani text-[#f0f0f0] capitalize">{quota.plan}</p>
                  <p className="text-[10px] text-[#777] mt-1">One-to-one: {quota.oneToOne ? "Enabled" : "Disabled"}</p>
                </div>
              </div>
            )}

            {/* Usage log */}
            <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-[#2a2a2a]">
                <h3 className="font-rajdhani text-[13px] font-bold uppercase tracking-[2px] text-[#a0a0a0]">Session Log</h3>
              </div>
              {usageLoading ? (
                <div className="p-6 text-center text-[#777] text-sm">Loading...</div>
              ) : usageRows.length === 0 ? (
                <div className="p-8 text-center text-[#777] text-sm italic">No sessions recorded yet.</div>
              ) : (
                <table className="w-full">
                  <thead>
                    <tr className="bg-[#1a1a1a] border-b border-[#2a2a2a]">
                      <th className="px-5 py-3 text-left text-[9px] uppercase tracking-widest text-[#777] font-bold font-rajdhani">Type</th>
                      <th className="px-4 py-3 text-left text-[9px] uppercase tracking-widest text-[#777] font-bold font-rajdhani">Notes</th>
                      <th className="px-4 py-3 text-right text-[9px] uppercase tracking-widest text-[#777] font-bold font-rajdhani">Date</th>
                      <th className="px-4 py-3 text-right text-[9px] uppercase tracking-widest text-[#777] font-bold font-rajdhani"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1f1f1f]">
                    {usageRows.map((row: any) => (
                      <tr key={row.id} className="hover:bg-white/[0.02]">
                        <td className="px-5 py-3 text-[12px] text-[#a0a0a0] font-rajdhani uppercase tracking-wide">{row.type.replace(/_/g, " ")}</td>
                        <td className="px-4 py-3 text-[11px] text-[#888] max-w-[200px] truncate">{row.notes || "—"}</td>
                        <td className="px-4 py-3 text-right text-[10px] text-[#777]">{safeDate(row.used_at)}</td>
                        <td className="px-4 py-3 text-right">
                          <button onClick={() => handleDeleteUsage(row.id)} className="text-[#444] hover:text-red-500 transition-colors">
                            <Trash2 size={12} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}

        {/* Record session modal */}
        {showRecordModal && (
          <div className="fixed inset-0 z-[300] flex items-center justify-center p-4" style={{ background: "rgba(0,0,0,0.75)" }}>
            <div className="w-full max-w-sm bg-[#141414] border border-[#2a2a2a] rounded-xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-rajdhani text-[15px] font-bold uppercase tracking-widest text-[#f0f0f0]">Record Session</h2>
                <button onClick={() => setShowRecordModal(false)} className="text-[#777] hover:text-white"><X size={16} /></button>
              </div>
              <div className="space-y-3">
                <div>
                  <label className="text-[10px] font-bold uppercase tracking-widest text-[#777] font-rajdhani">Type</label>
                  <select
                    value={recordType}
                    onChange={e => setRecordType(e.target.value)}
                    className="mt-1 w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-10 px-3 text-[#f0f0f0] text-sm outline-none focus:border-[#dc2626]"
                  >
                    <option value="tech_support">Tech Support</option>
                    <option value="ad_support">Ad Support</option>
                    <option value="group_call">Group Call</option>
                    <option value="one_to_one">One-to-one</option>
                  </select>
                </div>
                <div>
                  <label className="text-[10px] font-bold uppercase tracking-widest text-[#777] font-rajdhani">Notes (optional)</label>
                  <textarea
                    value={recordNotes}
                    onChange={e => setRecordNotes(e.target.value)}
                    placeholder="Session notes..."
                    className="mt-1 w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-20 px-3 py-2 text-[#f0f0f0] text-sm outline-none focus:border-[#dc2626] resize-none"
                  />
                </div>
              </div>
              <div className="flex gap-2 pt-1">
                <button onClick={() => setShowRecordModal(false)} className="flex-1 h-10 rounded-lg bg-[#1f1f1f] border border-[#2a2a2a] text-[#a0a0a0] text-[12px] font-bold uppercase tracking-widest font-rajdhani hover:bg-[#2a2a2a] transition-colors">Cancel</button>
                <button
                  onClick={handleRecordUsage}
                  disabled={recordUsage.isPending}
                  className="flex-1 h-10 rounded-lg bg-[#dc2626] hover:bg-red-700 text-white text-[12px] font-bold uppercase tracking-widest font-rajdhani disabled:opacity-50 transition-colors"
                >
                  {recordUsage.isPending ? "Saving..." : "Record"}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
