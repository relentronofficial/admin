"use client";

/** Shopify Tech Setup Form submissions (filled before the e-commerce course videos). */
import { useEffect, useState } from "react";
import Link from "next/link";
import { format } from "date-fns";
import { ChevronDown, ExternalLink, Search, ShoppingBag } from "lucide-react";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { Card, EmptyState, ErrorState, FilterTabs, LoadingRow, Pager, WorkspaceHeader } from "@/components/my-workspace/WorkspaceUi";
import { SetupFormDetails, StatusBadge } from "@/components/members/SetupFormDetails";
import { useListSetupForms } from "@/lib/hooks/useMembers";

const LIMIT = 50;

export default function EcommerceSetupFormsPage() {
  const [status, setStatus] = useState("all");
  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => { const t = setTimeout(() => { setSearch(searchText.trim()); setPage(1); }, 300); return () => clearTimeout(t); }, [searchText]);

  const { data, isLoading, isError, refetch } = useListSetupForms({
    search: search || undefined, status: status === "all" ? undefined : status, page, limit: LIMIT,
  });
  const rows = data?.data ?? [];
  const counts = data?.meta?.counts ?? {};
  const all = Object.values(counts).reduce((a, b) => a + b, 0);

  return (
    <DashboardLayout>
      <WorkspaceHeader
        icon={ShoppingBag}
        title="Shopify Setup Forms"
        subtitle="Filled by members before they can watch the e-commerce course videos. Open one to view and verify the details."
      />
      <div className="mb-4 flex flex-wrap items-center gap-3 justify-between">
        <FilterTabs
          options={[
            { key: "all", label: `All (${all})` },
            { key: "pending", label: `Pending (${counts.pending ?? 0})` },
            { key: "verified", label: `Verified (${counts.verified ?? 0})` },
            { key: "changes_requested", label: `Changes requested (${counts.changes_requested ?? 0})` },
          ]}
          value={status}
          onChange={(k) => { setStatus(k); setPage(1); }}
        />
        <div className="relative w-full sm:w-72">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#606060]" />
          <input value={searchText} onChange={(e) => setSearchText(e.target.value)} placeholder="Search name, email, company, phone"
            aria-label="Search submissions"
            className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-10 pl-9 pr-3 text-sm text-white outline-none focus:border-[#dc2626]" />
        </div>
      </div>
      <Card>
        {isLoading ? <LoadingRow /> : isError ? <ErrorState onRetry={() => refetch()} /> : rows.length === 0 ? (
          <EmptyState text={search || status !== "all" ? "No submissions match." : "No member has submitted the form yet."} />
        ) : (
          <ul className="divide-y divide-[#222]">
            {rows.map((r) => {
              const isOpen = open === r.memberId;
              return (
                <li key={r.memberId}>
                  <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : r.memberId)}
                    className="w-full flex flex-wrap items-center gap-3 px-4 py-3 text-left hover:bg-[#1c1c1c] transition-colors">
                    {r.member?.photoUrl
                      ? <img src={r.member.photoUrl} alt="" className="w-8 h-8 rounded-full object-cover shrink-0" />
                      : <span className="w-8 h-8 rounded-full bg-[#2a2a2a] shrink-0 flex items-center justify-center text-[11px] font-bold text-[#a0a0a0]">{(r.fullName || r.member?.name || "?").slice(0, 1).toUpperCase()}</span>}
                    <div className="flex-1 min-w-[180px]">
                      {r.hasExistingStore ? (
                        <>
                          <p className="text-sm text-[#f0f0f0] font-medium">
                            {r.member?.name || "Member"} <span className="text-[#808080] font-normal">· {r.domainName}</span>
                            <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded border border-blue-500/30 bg-blue-500/10 text-blue-400 font-rajdhani font-bold uppercase tracking-widest">Has website</span>
                          </p>
                          <p className="text-[11px] text-[#808080]">{r.websiteUrl}</p>
                        </>
                      ) : (
                        <>
                          <p className="text-sm text-[#f0f0f0] font-medium">{r.fullName} <span className="text-[#808080] font-normal">· {r.companyName}</span></p>
                          <p className="text-[11px] text-[#808080]">{r.email} · {r.phone}</p>
                        </>
                      )}
                    </div>
                    <StatusBadge status={r.reviewStatus} />
                    <span className="text-[11px] text-[#606060] w-28 text-right">{format(new Date(r.updatedAt), "d MMM yyyy")}</span>
                    <ChevronDown size={14} className={`text-[#606060] transition-transform ${isOpen ? "rotate-180" : ""}`} />
                  </button>
                  {isOpen && (
                    <div className="px-4 pb-5 pt-1 bg-[#141414]">
                      <Link href={`/members/${r.memberId}`} className="inline-flex items-center gap-1 text-[11px] text-[#dc2626] hover:underline mb-3">
                        Open member {r.member?.name ? `— ${r.member.name}` : ""} <ExternalLink size={11} />
                      </Link>
                      <SetupFormDetails form={r} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <Pager page={page} limit={LIMIT} total={data?.meta?.total ?? 0} onPage={setPage} />
      </Card>
    </DashboardLayout>
  );
}
