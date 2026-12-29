"use client";

import { mediaLabel } from "@/lib/mediaLabel";
import { useMemo } from "react";
import Link from "next/link";
import { ArrowLeft, FileText, Loader2, MessageSquare, Star, Users } from "lucide-react";
import { LinkifiedText } from "@/components/features/chat/LinkifiedText";
import { useStarredMessages } from "@/lib/hooks/useChatGroups";
import { useDmStarredMessages } from "@/lib/hooks/useDashboard";
import type { StarredMessage } from "@/lib/api/services/chatGroups.service";

type DmStarred = {
  id: string;
  starredAt: string;
  body: string | null;
  mediaUrl: string | null;
  mediaType: string | null;
  createdAt: string;
  conversationId: string;
  senderType: string;
  sender: { firstName: string | null; lastName: string | null; profilePhotoUrl: string | null };
  otherPartyName: string;
};

type UnifiedItem =
  | { kind: "group"; item: StarredMessage }
  | { kind: "dm"; item: DmStarred };

export default function StarredMessagesPage() {
  const { data: groupStarred = [], isLoading: groupLoading } = useStarredMessages();
  const { data: dmStarred = [], isLoading: dmLoading } = useDmStarredMessages();
  const isLoading = groupLoading || dmLoading;

  const starred: UnifiedItem[] = useMemo(() => {
    const all: UnifiedItem[] = [
      ...groupStarred.map((item): UnifiedItem => ({ kind: "group", item })),
      ...(dmStarred as DmStarred[]).map((item): UnifiedItem => ({ kind: "dm", item })),
    ];
    return all.sort(
      (a, b) =>
        new Date(b.item.starredAt ?? b.item.createdAt).getTime() -
        new Date(a.item.starredAt ?? a.item.createdAt).getTime(),
    );
  }, [groupStarred, dmStarred]);

  return (
    <div className="max-w-3xl mx-auto py-6 px-4 sm:px-0">
      <div className="flex items-center gap-3 mb-6">
        <Link
          href="/messages"
          className="p-2 rounded-lg hover:bg-[var(--color-surface-overlay)]"
          aria-label="Back"
        >
          <ArrowLeft size={18} className="text-foreground" />
        </Link>
        <div className="flex items-center gap-2">
          <Star size={18} className="fill-current" style={{ color: "#f59e0b" }} />
          <h1 className="text-xl font-bold text-foreground">Starred messages</h1>
        </div>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-16 text-muted-foreground text-sm">
          <Loader2 size={16} className="animate-spin mr-2" /> Loading starred messages…
        </div>
      ) : starred.length === 0 ? (
        <div
          className="text-center py-16 px-6 rounded-2xl"
          style={{
            background: "var(--color-bg-surface)",
            border: "1px solid var(--color-border-subtle)",
          }}
        >
          <Star size={32} className="mx-auto mb-3 opacity-30" />
          <p className="text-sm text-muted-foreground">No starred messages yet.</p>
          <p className="text-xs text-muted-foreground mt-1">
            Star a message in any chat to save it here.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {starred.map((entry) =>
            entry.kind === "group" ? (
              <StarredRow key={`group-${entry.item.id}`} message={entry.item} />
            ) : (
              <DmStarredRow key={`dm-${entry.item.id}`} message={entry.item} />
            ),
          )}
        </div>
      )}
    </div>
  );
}

function DmStarredRow({ message }: { message: DmStarred }) {
  const senderName =
    message.senderType === "member"
      ? [message.sender?.firstName, message.sender?.lastName].filter(Boolean).join(" ") || "You"
      : message.otherPartyName || "TBT Team";
  const when = new Date(message.starredAt || message.createdAt).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  const fallback = message.mediaType ? mediaLabel(message.mediaType) : "…";

  return (
    <Link
      href={`/messages?conversation=${message.conversationId}`}
      className="block rounded-xl p-3 transition-colors hover:bg-[var(--color-surface-overlay)]"
      style={{
        background: "var(--color-bg-surface)",
        border: "1px solid var(--color-border-subtle)",
      }}
    >
      <div className="flex items-center gap-2 mb-2">
        <div
          className="w-6 h-6 rounded-full overflow-hidden flex-shrink-0 flex items-center justify-center"
          style={{ background: "var(--color-surface-overlay)" }}
        >
          {message.sender?.profilePhotoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={message.sender.profilePhotoUrl} alt="" className="w-full h-full object-cover" />
          ) : (
            <MessageSquare size={11} className="text-muted-foreground" />
          )}
        </div>
        <span className="text-[11px] font-semibold text-foreground truncate">
          {message.otherPartyName || "TBT Team"}
        </span>
        <span className="text-[10px] text-muted-foreground">· {when}</span>
        <Star size={11} className="fill-current ml-auto" style={{ color: "#f59e0b" }} />
      </div>
      <div className="flex items-start gap-2 pl-8">
        <div className="flex-1 min-w-0">
          <div className="text-[11px] font-bold" style={{ color: "var(--color-accent)" }}>
            {senderName}
          </div>
          {message.mediaUrl && message.mediaType === "image" ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={message.mediaUrl}
              alt=""
              className="mt-1 max-w-[240px] max-h-[180px] rounded-lg object-cover"
            />
          ) : message.mediaUrl && message.mediaType === "document" ? (
            <div
              className="mt-1 inline-flex items-center gap-2 px-2 py-1.5 rounded-lg"
              style={{
                background: "var(--color-bg-primary)",
                border: "1px solid var(--color-border-subtle)",
              }}
            >
              <FileText size={12} className="text-muted-foreground" />
              <span className="text-xs text-foreground">Attachment</span>
            </div>
          ) : null}
          <p className="text-sm text-foreground mt-0.5 line-clamp-3 break-words whitespace-pre-wrap">
            {message.body ? <LinkifiedText text={message.body} links={false} /> : fallback}
          </p>
        </div>
      </div>
    </Link>
  );
}

function StarredRow({ message }: { message: StarredMessage }) {
  const senderName =
    [message.sender?.firstName, message.sender?.lastName].filter(Boolean).join(" ") || "Member";
  const when = new Date(message.starredAt || message.createdAt).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

  const fallback = message.mediaType ? mediaLabel(message.mediaType) : "…";

  // Deep link: opens the group page. The group chat page itself handles
  // an optional URL fragment #msg-<id> to auto-scroll and highlight —
  // that behaviour lives in the jumpToMessage helper. For now we just
  // route to the group; scrolling to the exact message is future work.
  return (
    <Link
      href={`/messages/group/${message.groupId}#msg-${message.id}`}
      className="block rounded-xl p-3 transition-colors hover:bg-[var(--color-surface-overlay)]"
      style={{
        background: "var(--color-bg-surface)",
        border: "1px solid var(--color-border-subtle)",
      }}
    >
      <div className="flex items-center gap-2 mb-2">
        <div
          className="w-6 h-6 rounded-full overflow-hidden flex-shrink-0 flex items-center justify-center"
          style={{ background: "var(--color-surface-overlay)" }}
        >
          {message.groupAvatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={message.groupAvatarUrl} alt="" className="w-full h-full object-cover" />
          ) : (
            <Users size={11} className="text-muted-foreground" />
          )}
        </div>
        <span className="text-[11px] font-semibold text-foreground truncate">
          {message.groupName ?? "Group"}
        </span>
        <span className="text-[10px] text-muted-foreground">· {when}</span>
        <Star size={11} className="fill-current ml-auto" style={{ color: "#f59e0b" }} />
      </div>
      <div className="flex items-start gap-2 pl-8">
        <div className="flex-1 min-w-0">
          <div className="text-[11px] font-bold" style={{ color: "var(--color-accent)" }}>
            {senderName}
          </div>
          {message.mediaUrl && message.mediaType === "image" ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={message.mediaUrl}
              alt=""
              className="mt-1 max-w-[240px] max-h-[180px] rounded-lg object-cover"
            />
          ) : message.mediaUrl && message.mediaType === "document" ? (
            <div
              className="mt-1 inline-flex items-center gap-2 px-2 py-1.5 rounded-lg"
              style={{
                background: "var(--color-bg-primary)",
                border: "1px solid var(--color-border-subtle)",
              }}
            >
              <FileText size={12} className="text-muted-foreground" />
              <span className="text-xs text-foreground">Attachment</span>
            </div>
          ) : null}
          <p className="text-sm text-foreground mt-0.5 line-clamp-3 break-words whitespace-pre-wrap">
            {message.body ? <LinkifiedText text={message.body} links={false} /> : fallback}
          </p>
        </div>
      </div>
    </Link>
  );
}
