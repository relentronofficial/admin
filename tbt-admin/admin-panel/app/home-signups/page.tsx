"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ClipboardList, Search } from "lucide-react";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import {
  Card, EmptyState, ErrorState, LoadingRow, Pager, WorkspaceHeader, ago,
} from "@/components/my-workspace/WorkspaceUi";
import { useHomeSignups } from "@/lib/hooks/useHomeSignups";

const LIMIT = 25;

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit",
  });

export default function HomeSignupsPage() {
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  useEffect(() => {
    const t = setTimeout(() => { setSearch(searchInput.trim()); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const { data, isLoading, isError, refetch, isFetching } = useHomeSignups({ search: search || undefined, page, limit: LIMIT });
  const rows = data?.data ?? [];
  const total = data?.meta?.total ?? 0;

  return (
    <DashboardLayout>
      <WorkspaceHeader
        icon={ClipboardList}
        title="Home sign-ups"
        subtitle="People who signed in on the new home page. Being on this list does not give access to the member area."
      />

      <div className="relative mb-4 md:w-80">
        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#606060]" aria-hidden />
        <input
          value={searchInput}
          maxLength={100}
          onChange={(e) => setSearchInput(e.target.value)}
          placeholder="Search name, business, phone, place"
          aria-label="Search home sign-ups"
          className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-10 pl-9 pr-3 text-[13px] text-white outline-none focus:border-[#dc2626]"
        />
      </div>

      <Card className={isFetching && !isLoading ? "opacity-70 transition-opacity" : undefined}>
        {isLoading ? (
          <LoadingRow />
        ) : isError ? (
          <ErrorState onRetry={() => refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState text={search ? "No one matches this search." : "No one has signed in on the home page yet."} />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="text-left text-[11px] font-bold uppercase tracking-widest text-[#f0f0f0] font-rajdhani border-b border-[#2a2a2a]">
                    <th className="px-4 py-3">Name</th>
                    <th className="px-4 py-3">Business</th>
                    <th className="px-4 py-3">Place</th>
                    <th className="px-4 py-3">Path</th>
                    <th className="px-4 py-3">Account</th>
                    <th className="px-4 py-3">Signed up (IST)</th>
                    <th className="px-4 py-3">Last seen</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.phone} className="border-b border-[#222] last:border-0 hover:bg-[#1f1f1f]">
                      <td className="px-4 py-3 min-w-[170px]">
                        <span className="block text-[#f0f0f0] font-medium break-words">{r.fullName}</span>
                        <span className="block text-[11px] text-[#a0a0a0]">{r.phone}</span>
                      </td>
                      <td className="px-4 py-3 min-w-[140px] text-[#f0f0f0] break-words">{r.businessName}</td>
                      <td className="px-4 py-3 min-w-[140px] text-[#a0a0a0]">{`${r.city}, ${r.state}`}</td>
                      <td className="px-4 py-3 text-[#a0a0a0] whitespace-nowrap">{r.path ?? "Not chosen"}</td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {r.memberId ? (
                          <Link href={`/members/${r.memberId}`} className="text-[#f0f0f0] underline underline-offset-2">
                            TBT account
                          </Link>
                        ) : (
                          <span className="text-[#a0a0a0]">New</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-[#a0a0a0] whitespace-nowrap">{when(r.createdAt)}</td>
                      <td className="px-4 py-3 text-[#a0a0a0] whitespace-nowrap">{ago(r.lastSeenAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={page} limit={LIMIT} total={total} onPage={setPage} />
          </>
        )}
      </Card>
    </DashboardLayout>
  );
}
