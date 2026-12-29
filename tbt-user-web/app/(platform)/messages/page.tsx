'use client';

import { chatGroupsService } from "@/lib/api/services/chatGroups.service";
import { VoiceRecorder } from '@/components/features/chat/VoiceRecorder';
import { VoicePlayer } from '@/components/features/chat/VoicePlayer';
import { uploadChatVoiceNote } from '@/lib/api/services/voiceNotes.service';
import { mediaLabel } from "@/lib/mediaLabel";
import { LinkifiedText } from "@/components/features/chat/LinkifiedText";
import { handleFormatShortcut, stripFormatting } from "@/components/features/chat/chatFormatting";
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  Archive,
  BellOff,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  Copy,
  Edit3,
  ExternalLink,
  FileText,
  Info,
  Loader2,
  MapPin,
  MessageSquare,
  MoreVertical,
  Plus,
  Reply,
  Search,
  Send,
  Smile,
  Star,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useSiteConfig } from '@/lib/context/SiteConfigContext';
import {
  useConversations,
  useConversationMessages,
  useMarkConversationRead,
  useEditChatMessage,
  useDeleteChatMessage,
  useReactChatMessage,
  applyConversationLocation,
  useForwardChatMessage,
  useStartConversation,
  useSendChatMessage,
  useArchiveConversation,
  useStarChatMessage,
  useDmStarredMessages,
  usePinChatMessage,
  useDmPinnedMessage,
  useDmMessageInfo,
} from '@/lib/hooks/useDashboard';
import {
  useMyChatGroups,
  useChatGroup,
  useChatGroupMessages,
  useSendChatGroupMessage,
  useDeleteChatGroupMessage,
  useToggleChatGroupStar,
  useEditChatGroupMessage,
  useForwardChatGroupMessage,
  useToggleChatGroupReaction,
  useTogglePinChatGroupMessage,
  useStarredMessages,
  useMarkGroupReadOnView,
  applyGroupLocation,
  applyPollUpdate,
  chatGroupKeys,
} from '@/lib/hooks/useChatGroups';
import { AttachMenu } from '@/components/features/chat/AttachMenu';
import { PollBubble } from '@/components/features/chat/PollBubble';
import { PollComposer } from '@/components/features/chat/PollComposer';
import { LocationBubble, LocationPicker } from '@/components/features/chat/LocationSharing';
import { ForwardPickerSheet } from '@/components/features/chat/ForwardPickerSheet';
import { GroupMessageInfoSheet } from '@/components/features/chat/GroupMessageInfoSheet';
import { senderColor } from '@/components/features/chat/senderColor';
import { useMe } from '@/lib/hooks/useUser';
import { WeeklyReportModal } from '@/components/features/reports/WeeklyReportModal';
import { getSocket } from '@/lib/socket/client';
import { getServerNow } from '@/lib/api/client';
import { copyMessageText, noTextToCopyMessage } from '@/lib/utils/copyMessageText';
import { useQueryClient } from '@tanstack/react-query';
import { timeAgo } from '@/lib/utils/format';
import { cn } from '@/lib/utils/cn';
import toast from 'react-hot-toast';
import type { ChatGroupPollUpdate } from '@/lib/api/services/chatGroups.service';
import type { Socket } from 'socket.io-client';

// ── Avatar ────────────────────────────────────────────────────────────────────

function Avatar({
  avatarUrl,
  name,
  size = 28,
  style,
}: {
  avatarUrl?: string | null;
  name?: string | null;
  size?: number;
  style?: React.CSSProperties;
}) {
  const initial = name?.trim()?.[0]?.toUpperCase() ?? '?';
  if (avatarUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={avatarUrl}
        alt={name ?? ''}
        width={size}
        height={size}
        className="rounded-full flex-shrink-0 object-cover"
        style={{ width: size, height: size, ...style }}
        onError={(e) => {
          (e.currentTarget as HTMLImageElement).style.display = 'none';
          (e.currentTarget.nextSibling as HTMLElement | null)?.style?.removeProperty('display');
        }}
      />
    );
  }
  return (
    <div
      className="rounded-full flex-shrink-0 flex items-center justify-center text-[11px] font-bold text-white"
      style={{ width: size, height: size, ...style }}
    >
      {initial}
    </div>
  );
}

// ── Chat list time: "10:42 AM" today, "Yesterday", weekday this week, else a date ──

function chatListTime(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const dayStart = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((dayStart(now) - dayStart(d)) / 86_400_000);
  if (days <= 0) return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (days === 1) {
    const y = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }).format(-1, 'day');
    return y.charAt(0).toUpperCase() + y.slice(1);
  }
  if (days < 7) return d.toLocaleDateString(undefined, { weekday: 'short' });
  return d.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    ...(d.getFullYear() !== now.getFullYear() ? { year: '2-digit' as const } : {}),
  });
}

type ChatListFilter = 'all' | 'unread' | 'groups' | 'direct';

function rowUnreadCount(r: { type: string; data: any }): number {
  return r.type === 'group' ? (r.data?.unreadCount ?? 0) : (r.data?.memberUnreadCount ?? 0);
}

// ── Date separator helpers ────────────────────────────────────────────────────

function getDateLabel(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const diffDays = Math.floor((now.getTime() - d.getTime()) / 86_400_000);
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  const sameYear = now.getFullYear() === d.getFullYear();
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(!sameYear && { year: 'numeric' }) });
}

const GROUP_REFRESH_EVENTS = [
  'group:reaction',
  'group:message:edited',
  'group:message:deleted',
  'group:pinned',
] as const;

function groupMessagesByDay(msgs: any[]): { label: string; messages: any[] }[] {
  const groups: { label: string; messages: any[] }[] = [];
  for (const m of msgs) {
    const label = getDateLabel(m.createdAt);
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.messages.push(m);
    else groups.push({ label, messages: [m] });
  }
  return groups;
}

// ─────────────────────────────────────────────────────────────────────────────

const TYPING_DEBOUNCE_MS = 2000;
// Two consecutive messages from the same sender within this window are
// visually collapsed — same as the group chat page.
const CLUSTER_WINDOW_MS = 60_000;

// A single row in the interleaved sidebar list. WhatsApp mixes DMs and
// groups together sorted by lastMessageAt; the row payload keeps the
// original object under `data` for the click handler.
type InterleavedRow =
  | { type: 'group'; id: string; lastAt: string; data: any }
  | { type: 'dm'; id: string; lastAt: string; data: any };

export default function MessagesPage() {
  const { uiStrings } = useSiteConfig();
  const queryClient = useQueryClient();
  const { data: me } = useMe();
  const searchParams = useSearchParams();
  const deepLinkConvoId = searchParams.get('conversation');
  const deepLinkMessageId = searchParams.get('message');

  const [activeId, setActiveId]           = useState<string | null>(null);
  const [activeGroupId, setActiveGroupId] = useState<string | null>(null);
  const [input, setInput]                 = useState('');
  const [groupInput, setGroupInput]       = useState('');
  const [isTyping, setIsTyping]           = useState(false);
  const [showNewForm, setShowNewForm]     = useState(false);
  const [newSubject, setNewSubject]       = useState('');
  const [newBody, setNewBody]             = useState('');
  const [mobileView, setMobileView]       = useState<'list' | 'chat'>('list');
  const [topMenuOpen, setTopMenuOpen]     = useState(false);
  const [showReportModal, setShowReportModal] = useState(false);
  const [replyingTo, setReplyingTo]       = useState<any | null>(null);
  // Inline group chat: reply / edit / forward / info, matching the DM menu.
  const [groupReplyTo, setGroupReplyTo]   = useState<any | null>(null);
  const [groupEditing, setGroupEditing]   = useState<{ messageId: string; body: string } | null>(null);
  const [groupForwardMsg, setGroupForwardMsg] = useState<any | null>(null);
  const [groupInfoMsgId, setGroupInfoMsgId]   = useState<string | null>(null);
  const [groupPollOpen, setGroupPollOpen] = useState(false);
  const [locationOpen, setLocationOpen] = useState(false);
  const [pendingMedia, setPendingMedia] = useState<{
    file: File;
    previewUrl: string;
    uploading: boolean;
    uploadedUrl: string | null;
    mediaType: 'image' | 'video' | 'document' | 'audio';
  } | null>(null);

  const typingTimer      = useRef<ReturnType<typeof setTimeout> | null>(null);
  const messagesEndRef   = useRef<HTMLDivElement>(null);
  const groupMsgsEndRef  = useRef<HTMLDivElement>(null);
  const socketRef        = useRef<Socket | null>(null);
  const textareaRef      = useRef<HTMLTextAreaElement>(null);
  const groupTextareaRef = useRef<HTMLTextAreaElement>(null);
  // Guards so a notification deep-link (?conversation=&message=) is consumed
  // exactly once — otherwise re-selecting the same conversation manually
  // later would keep re-jumping to the old message.
  const deepLinkConvoAppliedRef = useRef(false);
  const deepLinkMessageAppliedRef = useRef(false);

  const { data: convoData }  = useConversations();
  const { data: msgData }    = useConversationMessages(activeId);
  const { data: groups = [] } = useMyChatGroups();
  const startConversation    = useStartConversation();
  const sendMessage          = useSendChatMessage();
  const archiveConversation  = useArchiveConversation();
  const markConversationRead = useMarkConversationRead();

  // Group chat hooks (only active when a group is selected inline)
  const { data: activeGroupData } = useChatGroup(activeGroupId ?? '');
  const { data: groupMsgPages }   = useChatGroupMessages(activeGroupId ?? '');
  // useSendChatGroupMessage closes over the group ID; TanStack Query v5
  // re-evaluates the closure on every render, so switching groups is safe.
  const sendGroupMessage          = useSendChatGroupMessage(activeGroupId ?? '');
  const editGroupMessage          = useEditChatGroupMessage(activeGroupId ?? '');
  const forwardGroupMessage       = useForwardChatGroupMessage(activeGroupId ?? '');
  const { data: groupStarredList = [] } = useStarredMessages();
  const groupStarredIdSet = useMemo(
    () => new Set(groupStarredList.map((s: any) => s.id)),
    [groupStarredList]
  );

  const { data: dmStarredList = [] } = useDmStarredMessages();
  const { data: dmPinnedMsg }        = useDmPinnedMessage(activeId ?? '');
  const pinToggle                    = usePinChatMessage();

  const dmStarredIdSet = useMemo(() => new Set(dmStarredList.map((s) => s.id)), [dmStarredList]);

  const conversations  = (convoData as any)?.data ?? [];
  const messages       = (msgData as any)?.data ?? [];
  const activeMeta     = (msgData as any)?.meta ?? null;
  const messageGroups  = groupMessagesByDay(messages);

  // Flatten infinite-query pages into a time-sorted list for the inline group view.
  const groupMessages = useMemo(() =>
    (groupMsgPages?.pages ?? [])
      .flatMap((p) => p)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    [groupMsgPages]
  );

  // Interleaved list: mix groups + DMs by lastMessageAt descending. Any
  // side with no timestamp bubbles to the bottom.
  const rows: InterleavedRow[] = useMemo(() => {
    const merged: InterleavedRow[] = [];
    for (const g of groups) {
      merged.push({
        type: 'group',
        id: g.id,
        lastAt: g.lastMessageAt || g.updatedAt || g.createdAt || '',
        data: g,
      });
    }
    for (const c of conversations) {
      merged.push({
        type: 'dm',
        id: c.id,
        lastAt: c.lastMessageAt || c.updatedAt || c.createdAt || '',
        data: c,
      });
    }
    merged.sort((a, b) => {
      const at = a.lastAt ? new Date(a.lastAt).getTime() : 0;
      const bt = b.lastAt ? new Date(b.lastAt).getTime() : 0;
      return bt - at;
    });
    return merged;
  }, [conversations, groups]);

  // Chat list search + filter chips (client-side only).
  const [listQuery, setListQuery] = useState('');
  const [listFilter, setListFilter] = useState<ChatListFilter>('all');

  // Open the conversation a notification links to (?conversation=<id>), once
  // the conversation list has loaded. Falls through to auto-selecting the
  // first DM — same as before — once the deep-link has been consumed or if
  // there wasn't one / it doesn't match a real conversation.
  useEffect(() => {
    if (activeId || conversations.length === 0) return;
    if (deepLinkConvoId && !deepLinkConvoAppliedRef.current) {
      deepLinkConvoAppliedRef.current = true;
      const match = conversations.find((c: any) => c.id === deepLinkConvoId);
      if (match) {
        setActiveId(match.id);
        setMobileView('chat');
        // Strip the query so refreshing/back doesn't keep re-jumping.
        window.history.replaceState(null, '', '/messages');
        return;
      }
      // No such conversation (deleted/inaccessible) — fall through to the
      // closest relevant parent page: the conversation list itself.
    }
    setActiveId(conversations[0].id);
  }, [conversations, activeId, deepLinkConvoId]);

  // Scroll to bottom instantly on conversation switch, smoothly on new messages
  useEffect(() => {
    if (!activeId) return;
    messagesEndRef.current?.scrollIntoView({ behavior: 'instant' });
  }, [activeId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  // Jump to + briefly highlight the exact message a notification referenced
  // (?message=<id>), once it's actually rendered in the active conversation.
  // If the message was deleted (or never loaded, e.g. it's further back than
  // the initial page), this silently no-ops and the member is left on the
  // conversation itself — the closest relevant parent — instead of a dead end.
  useEffect(() => {
    if (!deepLinkMessageId || deepLinkMessageAppliedRef.current) return;
    if (activeId !== deepLinkConvoId || messages.length === 0) return;
    const el = document.getElementById(`msg-${deepLinkMessageId}`);
    if (!el) return;
    deepLinkMessageAppliedRef.current = true;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.classList.add('chat-msg-highlight');
    setTimeout(() => el.classList.remove('chat-msg-highlight'), 1600);
  }, [deepLinkMessageId, deepLinkConvoId, activeId, messages]);

  // Socket: join conversation room
  useEffect(() => {
    if (!activeId) return;
    let mounted = true;

    const handleMessage = ({ conversationId }: any) => {
      if (conversationId !== activeId) return;
      queryClient.invalidateQueries({ queryKey: ['user', 'conversations', activeId, 'messages'] });
      queryClient.invalidateQueries({ queryKey: ['user', 'conversations'] });
    };

    const handleTyping = ({ senderType, isTyping: t }: any) => {
      if (senderType === 'admin') setIsTyping(t);
    };

    const handleClosed = ({ conversationId: cid }: any) => {
      if (cid !== activeId) return;
      queryClient.invalidateQueries({ queryKey: ['user', 'conversations'] });
      queryClient.invalidateQueries({ queryKey: ['user', 'conversations', activeId, 'messages'] });
    };

    const handleReopened = ({ conversationId: cid }: any) => {
      if (cid !== activeId) return;
      queryClient.invalidateQueries({ queryKey: ['user', 'conversations'] });
      queryClient.invalidateQueries({ queryKey: ['user', 'conversations', activeId, 'messages'] });
    };

    const handlePinned = ({ conversationId: cid }: any) => {
      if (cid !== activeId) return;
      queryClient.invalidateQueries({ queryKey: ['user', 'dm-pinned', activeId] });
    };

    const handleRead = ({ conversationId: cid }: any) => {
      if (cid !== activeId) return;
      queryClient.invalidateQueries({ queryKey: ['user', 'dm-msg-info', activeId] });
    };

    const handleLocation = (update: Parameters<typeof applyConversationLocation>[1]) =>
      applyConversationLocation(queryClient, update);

    getSocket().then((s) => {
      if (!mounted) return;
      socketRef.current = s;
      s.emit('chat:join', { conversationId: activeId });
      s.on('chat:message', handleMessage);
      s.on('chat:message_updated', handleMessage);
      s.on('chat:typing', handleTyping);
      s.on('chat:conversation_closed', handleClosed);
      s.on('chat:conversation_reopened', handleReopened);
      s.on('chat:pinned', handlePinned);
      s.on('chat:location', handleLocation);
      s.on('chat:read', handleRead);
    });

    return () => {
      mounted = false;
      if (socketRef.current) {
        socketRef.current.emit('chat:leave', { conversationId: activeId });
        socketRef.current.off('chat:message', handleMessage);
        socketRef.current.off('chat:message_updated', handleMessage);
        socketRef.current.off('chat:typing', handleTyping);
        socketRef.current.off('chat:conversation_closed', handleClosed);
        socketRef.current.off('chat:pinned', handlePinned);
        socketRef.current.off('chat:location', handleLocation);
        socketRef.current.off('chat:read', handleRead);
        socketRef.current.off('chat:conversation_reopened', handleReopened);
      }
      socketRef.current = null;
    };
  }, [activeId, queryClient]);

  // Socket: join group room (inline group chat)
  useEffect(() => {
    if (!activeGroupId) return;
    let mounted = true;
    let sock: Socket | null = null;

    const handleNew = () => {
      if (!mounted) return;
      queryClient.invalidateQueries({ queryKey: chatGroupKeys.messages(activeGroupId) });
      queryClient.invalidateQueries({ queryKey: chatGroupKeys.mine });
    };

    const handleChange = (payload?: { groupId?: string }) => {
      if (!mounted) return;
      if (payload?.groupId && payload.groupId !== activeGroupId) return;
      queryClient.invalidateQueries({ queryKey: chatGroupKeys.messages(activeGroupId) });
    };

    const handlePoll = (update: ChatGroupPollUpdate) => applyPollUpdate(queryClient, update);
    const handleLocation = (update: Parameters<typeof applyGroupLocation>[1]) => applyGroupLocation(queryClient, update);

    const handleGroupRead = () => {
      queryClient.invalidateQueries({ queryKey: ['chat-group-msg-info', activeGroupId] });
    };

    getSocket().then((s) => {
      if (!mounted) return;
      sock = s;
      s.emit('join:chat_group', { groupId: activeGroupId });
      s.on('group:message:new', handleNew);
      s.on('group:read', handleGroupRead);
      // Reactions, edits, deletes and pins from other members refresh the
      // thread live too (the full group page does the same).
      for (const ev of GROUP_REFRESH_EVENTS) s.on(ev, handleChange);
      s.on('group:poll', handlePoll);
      s.on('group:location', handleLocation);
    });

    return () => {
      mounted = false;
      if (sock) {
        sock.emit('leave:chat_group', { groupId: activeGroupId });
        for (const ev of GROUP_REFRESH_EVENTS) sock.off(ev, handleChange);
        sock.off('group:poll', handlePoll);
        sock.off('group:location', handleLocation);
        sock.off('group:message:new', handleNew);
        sock.off('group:read', handleGroupRead);
      }
    };
  }, [activeGroupId, queryClient]);

  // Report the open group chat as read (read receipts + unread badge).
  // On phones the thread is hidden while the chat list shows, so it isn't read.
  const [isWide, setIsWide] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const sync = () => setIsWide(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);
  const threadVisible = isWide || mobileView === 'chat';
  useMarkGroupReadOnView(
    threadVisible ? activeGroupId ?? '' : '',
    groupMessages[groupMessages.length - 1]?.id,
  );

  // Report the open one-on-one chat as read: on open (tapped, auto-selected or
  // deep-linked), on each new message, and on returning to the tab.
  const newestDmId = messages[messages.length - 1]?.id;
  const { mutate: reportDmRead } = markConversationRead;
  const dmReadReportedRef = useRef('');
  const dmOnScreen = threadVisible && !!activeId && !activeGroupId;
  useEffect(() => {
    if (!dmOnScreen || !activeId || !newestDmId || String(newestDmId).startsWith('temp')) return;
    const key = `${activeId}:${newestDmId}`;
    const report = () => {
      if (document.visibilityState !== 'visible' || dmReadReportedRef.current === key) return;
      dmReadReportedRef.current = key;
      reportDmRead(activeId);
    };
    report();
    document.addEventListener('visibilitychange', report);
    return () => document.removeEventListener('visibilitychange', report);
  }, [dmOnScreen, activeId, newestDmId, reportDmRead]);

  // Scroll to bottom when group messages load or change
  useEffect(() => {
    groupMsgsEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [groupMessages.length]);

  // Auto-grow textarea (max ~4 rows / 96px)
  function autoResize() {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 96) + 'px';
  }

  const handleInputChange = useCallback((value: string) => {
    setInput(value);
    autoResize();
    if (!activeId || !socketRef.current) return;
    socketRef.current.emit('chat:typing', { conversationId: activeId, isTyping: true });
    if (typingTimer.current) clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(() => {
      socketRef.current?.emit('chat:typing', { conversationId: activeId, isTyping: false });
    }, TYPING_DEBOUNCE_MS);
  }, [activeId]);

  function selectConversation(id: string) {
    setActiveId(id);
    setActiveGroupId(null);
    setMobileView('chat');
    setIsTyping(false);
    setInput('');
    setReplyingTo(null);
    if (pendingMedia?.previewUrl) URL.revokeObjectURL(pendingMedia.previewUrl);
    setPendingMedia(null);
    if (textareaRef.current) textareaRef.current.style.height = 'auto';
  }

  function selectGroup(id: string) {
    setActiveGroupId(id);
    setActiveId(null);
    setMobileView('chat');
    setGroupInput('');
    setGroupReplyTo(null);
    setGroupEditing(null);
    setGroupForwardMsg(null);
    setGroupInfoMsgId(null);
    setGroupPollOpen(false);
    setLocationOpen(false);
    if (pendingMedia?.previewUrl) URL.revokeObjectURL(pendingMedia.previewUrl);
    setPendingMedia(null);
    if (groupTextareaRef.current) groupTextareaRef.current.style.height = 'auto';
  }

  function autoResizeGroup() {
    const el = groupTextareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 96) + 'px';
  }

  function cancelGroupEdit() {
    setGroupEditing(null);
    setGroupInput('');
    if (groupTextareaRef.current) groupTextareaRef.current.style.height = 'auto';
  }

  function handleGroupSend() {
    const body = groupInput.trim();
    const media = !groupEditing && pendingMedia?.uploadedUrl ? pendingMedia : null;
    if (!body && !media) return;
    if (!activeGroupId || pendingMedia?.uploading || sendGroupMessage.isPending || editGroupMessage.isPending) return;
    const groupId = activeGroupId;
    if (groupEditing) {
      const { messageId } = groupEditing;
      editGroupMessage.mutate(
        { messageId, body },
        {
          onSuccess: () => {
            cancelGroupEdit();
            queryClient.invalidateQueries({ queryKey: chatGroupKeys.messages(groupId) });
          },
          onError: () => toast.error('Could not edit the message'),
        }
      );
      return;
    }
    const replyToId = groupReplyTo?.id as string | undefined;
    setGroupInput('');
    setGroupReplyTo(null);
    if (media) {
      URL.revokeObjectURL(media.previewUrl);
      setPendingMedia(null);
    }
    if (groupTextareaRef.current) groupTextareaRef.current.style.height = 'auto';
    sendGroupMessage.mutate(
      {
        body: body || undefined,
        ...(media ? { mediaUrl: media.uploadedUrl!, mediaType: media.mediaType } : {}),
        ...(replyToId ? { replyToId } : {}),
      },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: chatGroupKeys.messages(activeGroupId) });
          queryClient.invalidateQueries({ queryKey: chatGroupKeys.mine });
        },
        onError: () => toast.error('Failed to send message'),
      }
    );
  }

  async function onPickFile(file: File) {
    if (file.size > 20 * 1024 * 1024) {
      toast.error('File too large (max 20 MB)');
      return;
    }
    if (pendingMedia?.previewUrl) URL.revokeObjectURL(pendingMedia.previewUrl);
    const previewUrl = URL.createObjectURL(file);
    const isImage = file.type.startsWith('image/');
    const isVideo = file.type.startsWith('video/');
    const isAudio = file.type.startsWith('audio/');
    const mediaType: 'image' | 'video' | 'document' | 'audio' = isImage
      ? 'image'
      : isVideo
        ? 'video'
        : isAudio
          ? 'audio'
          : 'document';
    setPendingMedia({ file, previewUrl, uploading: true, uploadedUrl: null, mediaType });
    const { uploadChatMedia } = await import('@/lib/api/services/chatGroups.service');
    const uploaded = await uploadChatMedia(file);
    setPendingMedia((prev) => {
      if (!prev || prev.file !== file) return prev;
      return {
        ...prev,
        uploading: false,
        uploadedUrl: uploaded?.publicUrl ?? null,
        mediaType: uploaded?.mediaType ?? prev.mediaType,
      };
    });
  }

  // Voice notes. Both are bound to the chat they were recorded in, so a long
  // upload still lands there if the member opens another chat meanwhile.
  async function sendGroupVoiceNote(groupId: string, mediaUrl: string) {
    await chatGroupsService.sendMessage(groupId, { mediaUrl, mediaType: 'audio', replyToId: groupReplyTo?.id });
    setGroupReplyTo(null);
    void queryClient.invalidateQueries({ queryKey: chatGroupKeys.messages(groupId) });
    void queryClient.invalidateQueries({ queryKey: chatGroupKeys.mine });
  }
  async function sendDmVoiceNote(conversationId: string, mediaUrl: string) {
    await sendMessage.mutateAsync({ conversationId, body: '', mediaUrl, mediaType: 'audio', replyToId: replyingTo?.id });
    setReplyingTo(null);
    void queryClient.invalidateQueries({ queryKey: ['user', 'conversations', conversationId, 'messages'] });
    void queryClient.invalidateQueries({ queryKey: ['user', 'conversations'] });
  }

  // Attachment picked but not sent yet — shown above the open composer.
  const pendingMediaChip = pendingMedia && (
    <div
      className="mx-4 mt-3 px-3 py-2 rounded-lg flex items-center gap-3"
      style={{
        background: 'var(--color-bg-primary)',
        border: '1px solid var(--color-border-subtle)',
      }}
    >
      <div
        className="w-12 h-12 rounded overflow-hidden flex-shrink-0 flex items-center justify-center"
        style={{ background: 'var(--color-surface-overlay)' }}
      >
        {pendingMedia.mediaType === 'image' ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={pendingMedia.previewUrl} alt="" className="w-full h-full object-cover" />
        ) : pendingMedia.mediaType === 'video' ? (
          <video src={pendingMedia.previewUrl} className="w-full h-full object-cover" muted />
        ) : (
          <FileText size={18} className="text-muted-foreground" />
        )}
      </div>
      <div className="flex-1 min-w-0">
        <div className="text-xs font-semibold text-foreground truncate">
          {pendingMedia.file.name}
        </div>
        <div className="text-[10px] text-muted-foreground">
          {pendingMedia.uploading ? 'Uploading…' : pendingMedia.uploadedUrl ? 'Ready to send' : 'Upload failed'}
        </div>
      </div>
      {pendingMedia.uploading ? (
        <Loader2 size={14} className="animate-spin text-muted-foreground" />
      ) : (
        <button
          onClick={() => {
            if (pendingMedia.previewUrl) URL.revokeObjectURL(pendingMedia.previewUrl);
            setPendingMedia(null);
          }}
          className="text-muted-foreground hover:text-foreground flex-shrink-0"
        >
          <X size={14} />
        </button>
      )}
    </div>
  );

  const handleSend = async () => {
    if (!activeId) return;
    const body = input.trim();
    const hasReadyMedia = pendingMedia?.uploadedUrl && !pendingMedia.uploading;
    if (!body && !hasReadyMedia) return;
    if (pendingMedia?.uploading) return;

    setInput('');
    if (textareaRef.current) textareaRef.current.style.height = 'auto';

    const optimisticId = `opt-${Date.now()}`;
    queryClient.setQueryData(
      ['user', 'conversations', activeId, 'messages'],
      (old: any) => {
        if (!old) return old;
        return {
          ...old,
          data: [...(old.data ?? []), {
            id: optimisticId,
            body,
            mediaUrl: pendingMedia?.uploadedUrl ?? null,
            mediaType: hasReadyMedia ? pendingMedia?.mediaType : null,
            replyToId: replyingTo?.id ?? null,
            senderType: 'member',
            senderId: (me as any)?.id ?? null,
            senderName: me?.firstName ?? 'You',
            senderAvatarUrl: (me as any)?.avatarUrl ?? null,
            createdAt: new Date().toISOString(),
          }],
        };
      }
    );

    try {
      // Extended payload: DM send now accepts mediaUrl + mediaType +
      // replyToId (matches group-chat semantics). See useSendChatMessage.
      await sendMessage.mutateAsync({
        conversationId: activeId,
        body: body || '',
        mediaUrl: hasReadyMedia && pendingMedia?.uploadedUrl ? pendingMedia.uploadedUrl : undefined,
        mediaType: hasReadyMedia ? pendingMedia?.mediaType : undefined,
        replyToId: replyingTo?.id,
      });
      queryClient.invalidateQueries({ queryKey: ['user', 'conversations', activeId, 'messages'] });
      queryClient.invalidateQueries({ queryKey: ['user', 'conversations'] });
      setReplyingTo(null);
      if (pendingMedia?.previewUrl) URL.revokeObjectURL(pendingMedia.previewUrl);
      setPendingMedia(null);
    } catch {
      queryClient.setQueryData(
        ['user', 'conversations', activeId, 'messages'],
        (old: any) => {
          if (!old) return old;
          return { ...old, data: (old.data ?? []).filter((m: any) => m.id !== optimisticId) };
        }
      );
      toast.error('Failed to send message');
    }
  };

  const handleStart = async () => {
    if (!newSubject.trim() || !newBody.trim()) return toast.error('Subject and message are required');
    try {
      const res: any = await startConversation.mutateAsync({ subject: newSubject.trim(), body: newBody.trim() });
      setNewSubject('');
      setNewBody('');
      setShowNewForm(false);
      const newId = res?.data?.id ?? null;
      if (newId) selectConversation(newId);
    } catch {
      toast.error('Failed to start conversation');
    }
  };

  const isClosed = activeMeta?.status === 'closed';

  const listQ = listQuery.trim().toLowerCase();
  const visibleRows = rows.filter((r) => {
    if (listFilter === 'unread' && rowUnreadCount(r) === 0) return false;
    if (listFilter === 'groups' && r.type !== 'group') return false;
    if (listFilter === 'direct' && r.type !== 'dm') return false;
    if (!listQ) return true;
    const name = r.type === 'group' ? (r.data as any)?.name : (r.data as any)?.subject;
    const body = (r.data as any)?.lastMessage?.body ?? '';
    return `${name ?? ''} ${body}`.toLowerCase().includes(listQ);
  });
  const totalUnread = rows.reduce((sum, r) => sum + rowUnreadCount(r), 0);
  const listFilters: { key: ChatListFilter; label: string }[] = [
    { key: 'all', label: uiStrings?.chatFilterAll ?? 'All' },
    { key: 'unread', label: uiStrings?.chatFilterUnread ?? 'Unread' },
    { key: 'groups', label: uiStrings?.chatFilterGroups ?? 'Groups' },
    { key: 'direct', label: uiStrings?.chatFilterDirect ?? 'Direct' },
  ];

  return (
    <div
      className="chat-shell flex h-[calc(100dvh-140px)] rounded-xl border overflow-hidden"
      style={{ borderColor: 'color-mix(in srgb, var(--color-accent) 20%, transparent)' }}
    >
      {/* ── Left pane: unified list (groups + DMs interleaved) ───────────── */}
      <div
        className={cn(
          'chat-list w-full lg:w-80 lg:flex-shrink-0 border-r flex flex-col',
          mobileView === 'chat' ? 'hidden lg:flex' : 'flex'
        )}
        style={{ borderColor: 'color-mix(in srgb, var(--color-accent) 15%, transparent)' }}
      >
        <div className="relative px-4 pt-4 pb-2 space-y-3 flex-shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <h2 className="text-lg font-bold tracking-tight text-foreground truncate">{uiStrings?.chatPageTitle}</h2>
              {totalUnread > 0 && (
                <span className="chat-unread-badge">{totalUnread > 99 ? '99+' : totalUnread}</span>
              )}
            </div>
            <div className="flex items-center gap-1 flex-shrink-0">
              <button
                onClick={() => setShowReportModal(true)}
                className="chat-icon-btn"
                title="Report"
                aria-label="Report"
              >
                <FileText size={15} />
              </button>
              <button
                onClick={() => setTopMenuOpen((v) => !v)}
                className="chat-icon-btn"
                title="More options"
                aria-label="More options"
              >
                <MoreVertical size={15} />
              </button>
              <button
                onClick={() => setShowNewForm(true)}
                className="chat-new-btn"
                title={uiStrings?.chatWithAdminLabel ?? "Chat with Admin"}
                aria-label={uiStrings?.chatWithAdminLabel ?? "Chat with Admin"}
              >
                <Plus size={17} strokeWidth={2.5} />
              </button>
            </div>
          </div>

          <label className="chat-list-search flex items-center gap-2 h-9 px-3 rounded-full">
            <Search size={14} className="text-muted-foreground flex-shrink-0" />
            <input
              value={listQuery}
              onChange={(e) => setListQuery(e.target.value)}
              placeholder={uiStrings?.chatSearchPlaceholder ?? 'Search chats'}
              aria-label={uiStrings?.chatSearchPlaceholder ?? 'Search chats'}
              className="flex-1 min-w-0 bg-transparent outline-none text-sm text-foreground placeholder:text-muted-foreground"
            />
            {listQuery && (
              <button
                type="button"
                onClick={() => setListQuery('')}
                className="text-muted-foreground hover:text-foreground"
                aria-label="Clear search"
              >
                <X size={13} />
              </button>
            )}
          </label>

          <div className="flex flex-wrap items-center gap-1.5">
            {listFilters.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => setListFilter(f.key)}
                data-active={listFilter === f.key || undefined}
                aria-pressed={listFilter === f.key}
                className="chat-filter-chip"
              >
                {f.label}
              </button>
            ))}
          </div>

          {topMenuOpen && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setTopMenuOpen(false)} />
              <div
                className="absolute right-3 top-14 z-40 w-44 rounded-xl overflow-hidden py-1"
                style={{
                  background: 'var(--color-modal-bg)',
                  border: '1px solid var(--color-border-medium)',
                  boxShadow: '0 8px 24px rgba(0,0,0,0.55)',
                }}
              >
                <Link
                  href="/messages/starred"
                  onClick={() => setTopMenuOpen(false)}
                  className="w-full text-left flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground hover:text-foreground hover:bg-[var(--color-surface-overlay)]"
                >
                  <Star size={13} /> Starred messages
                </Link>
              </div>
            </>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-2 pb-2 space-y-0.5">
          {rows.length === 0 ? (
            <div className="p-6 text-center">
              <div className="chat-avatar-group w-12 h-12 rounded-2xl mx-auto mb-3 flex items-center justify-center">
                <MessageSquare size={20} className="text-muted-foreground" />
              </div>
              <p className="text-xs text-muted-foreground">{uiStrings?.chatEmptyTitle}</p>
              <p className="text-xs text-muted-foreground mt-0.5">{uiStrings?.chatEmptyDesc}</p>
            </div>
          ) : visibleRows.length === 0 ? (
            <div className="p-6 text-center">
              <Search size={20} className="mx-auto mb-2 opacity-30" />
              <p className="text-xs text-muted-foreground">{uiStrings?.chatNoResults ?? 'No chats found'}</p>
            </div>
          ) : (
            visibleRows.map((row) =>
              row.type === 'group' ? (
                <GroupRow
                  key={`g-${row.id}`}
                  group={row.data}
                  active={activeGroupId === row.id}
                  onSelect={() => selectGroup(row.id)}
                />
              ) : (
                <DmRow
                  key={`d-${row.id}`}
                  convo={row.data}
                  meId={(me as any)?.id ?? null}
                  activeId={activeId}
                  onSelect={() => selectConversation(row.id)}
                  onArchive={() => {
                    archiveConversation.mutate({ id: row.id, hidden: true });
                    if (activeId === row.id) { setActiveId(null); setMobileView('list'); }
                  }}
                />
              )
            )
          )}
        </div>
      </div>

      {/* ── Right pane: chat thread ─────────────────────────────────────────── */}
      <div
        className={cn(
          'chat-thread flex-1 flex flex-col',
          mobileView === 'list' ? 'hidden lg:flex' : 'flex'
        )}
      >
        {activeGroupId ? (
          /* ── Inline group chat ──────────────────────────────────────────── */
          <>
            {/* Group header */}
            <div
              className="chat-glass-bar px-4 py-3 border-b flex items-center gap-3"
              style={{
                borderColor: 'color-mix(in srgb, var(--color-accent) 15%, transparent)',
                background: 'var(--color-bg-surface)',
              }}
            >
              <button
                onClick={() => setMobileView('list')}
                className="lg:hidden p-1 -ml-1 text-muted-foreground hover:text-foreground flex-shrink-0"
              >
                <ChevronLeft size={18} />
              </button>
              <div
                className="w-9 h-9 rounded-full flex-shrink-0 flex items-center justify-center overflow-hidden"
                style={{ background: 'var(--color-surface-overlay)' }}
              >
                {(activeGroupData as any)?.avatarUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={(activeGroupData as any).avatarUrl} alt="" className="w-full h-full object-cover" />
                ) : (
                  <Users size={15} className="text-muted-foreground" />
                )}
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-semibold text-sm text-foreground truncate">
                  {(activeGroupData as any)?.name ?? 'Group'}
                </p>
                <p className="text-xs text-muted-foreground">
                  {(activeGroupData as any)?.members?.length ?? '?'} members
                </p>
              </div>
              <Link
                href={`/messages/group/${activeGroupId}`}
                className="flex items-center gap-1 text-xs font-semibold flex-shrink-0"
                style={{ color: 'var(--color-accent)' }}
              >
                Full view <ExternalLink size={11} />
              </Link>
            </div>

            {/* Group messages */}
            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-1.5">
              {groupMessages.map((m, idx) => {
                const prev = groupMessages[idx - 1];
                const clustered = !!prev &&
                  prev.senderMemberId === m.senderMemberId &&
                  new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() < CLUSTER_WINDOW_MS;
                const isMe = m.senderMemberId === (me as any)?.id;
                return (
                  <InlineGroupBubble
                    key={m.id}
                    message={m}
                    isMe={isMe}
                    clustered={clustered}
                    meId={(me as any)?.id ?? ''}
                    groupId={activeGroupId!}
                    isStarred={groupStarredIdSet.has(m.id)}
                    onReply={() => {
                      setGroupEditing(null);
                      setGroupReplyTo(m);
                      groupTextareaRef.current?.focus();
                    }}
                    onEdit={() => {
                      if (!m.body) return;
                      setGroupReplyTo(null);
                      setGroupEditing({ messageId: m.id, body: m.body });
                      setGroupInput(m.body);
                      setTimeout(() => { autoResizeGroup(); groupTextareaRef.current?.focus(); }, 0);
                    }}
                    onForward={() => setGroupForwardMsg(m)}
                    onInfo={() => setGroupInfoMsgId(m.id)}
                  />
                );
              })}
              <div ref={groupMsgsEndRef} />
            </div>

            {groupForwardMsg && (
              <ForwardPickerSheet
                fromGroupId={activeGroupId!}
                previewText={groupForwardMsg.body}
                previewMediaType={groupForwardMsg.mediaType}
                onClose={() => setGroupForwardMsg(null)}
                onSubmit={async (toGroupIds) => {
                  try {
                    await forwardGroupMessage.mutateAsync({ messageId: groupForwardMsg.id, toGroupIds });
                    toast.success(`Forwarded to ${toGroupIds.length} group${toGroupIds.length === 1 ? '' : 's'}`);
                    queryClient.invalidateQueries({ queryKey: chatGroupKeys.mine });
                  } catch {
                    toast.error('Failed to forward message');
                  }
                }}
              />
            )}
            {locationOpen && (
              <LocationPicker
                basePath={`/api/chat-groups/${activeGroupId}/messages`}
                replyToId={groupReplyTo?.id}
                onClose={() => setLocationOpen(false)}
                onSent={() => {
                  setGroupReplyTo(null);
                  queryClient.invalidateQueries({ queryKey: chatGroupKeys.messages(activeGroupId!) });
                  queryClient.invalidateQueries({ queryKey: chatGroupKeys.mine });
                }}
              />
            )}
            {groupPollOpen && (
              <PollComposer
                onClose={() => setGroupPollOpen(false)}
                onSend={async (poll) => {
                  await sendGroupMessage.mutateAsync({ poll, replyToId: groupReplyTo?.id });
                  setGroupReplyTo(null);
                  queryClient.invalidateQueries({ queryKey: chatGroupKeys.messages(activeGroupId!) });
                }}
              />
            )}
            {groupInfoMsgId && (
              <GroupMessageInfoSheet
                groupId={activeGroupId!}
                messageId={groupInfoMsgId}
                onClose={() => setGroupInfoMsgId(null)}
              />
            )}

            {/* Group composer */}
            <div
              className="border-t px-4 py-3"
              style={{
                borderColor: 'color-mix(in srgb, var(--color-accent) 15%, transparent)',
                background: 'var(--color-bg-surface)',
              }}
            >
              {(groupReplyTo || groupEditing) && (
                <div
                  className="mb-2 px-3 py-1.5 rounded-lg text-[11px] flex items-center justify-between gap-2"
                  style={{ background: 'color-mix(in srgb, var(--color-accent) 12%, transparent)' }}
                >
                  <span className="min-w-0 truncate text-muted-foreground">
                    {groupEditing ? (
                      <span className="font-semibold" style={{ color: 'var(--color-accent)' }}>Editing message</span>
                    ) : (
                      <>
                        <span className="font-semibold" style={{ color: 'var(--color-accent)' }}>
                          Replying to {[groupReplyTo.sender?.firstName, groupReplyTo.sender?.lastName].filter(Boolean).join(' ') || 'Member'}
                        </span>
                        {': '}
                        {stripFormatting(groupReplyTo.body) || (groupReplyTo.mediaType ? mediaLabel(groupReplyTo.mediaType) : '…')}
                      </>
                    )}
                  </span>
                  <button
                    onClick={() => (groupEditing ? cancelGroupEdit() : setGroupReplyTo(null))}
                    className="flex-shrink-0 text-muted-foreground hover:text-foreground"
                    aria-label={groupEditing ? 'Cancel edit' : 'Cancel reply'}
                  >
                    <X size={13} />
                  </button>
                </div>
              )}
              {pendingMediaChip && <div className="-mx-4 -mt-3 mb-2">{pendingMediaChip}</div>}
              <div
                className="relative flex items-end gap-2 rounded-xl px-3 py-2"
                style={{ background: 'var(--color-bg-primary)', border: '1px solid color-mix(in srgb, var(--color-accent) 20%, transparent)' }}
              >
                <AttachMenu
                  disabled={sendGroupMessage.isPending || !!pendingMedia || !!groupEditing}
                  onFile={(file) => void onPickFile(file)}
                  onPoll={() => setGroupPollOpen(true)}
                  onLocation={() => setLocationOpen(true)}
                />
                <VoiceRecorder
                  key={activeGroupId}
                  disabled={!!pendingMedia || !!groupEditing}
                  upload={uploadChatVoiceNote}
                  onSend={(url) => sendGroupVoiceNote(activeGroupId, url)}
                />
                <textarea
                  ref={groupTextareaRef}
                  value={groupInput}
                  onChange={(e) => { setGroupInput(e.target.value); autoResizeGroup(); }}
                  onKeyDown={(e) => {
                    if (handleFormatShortcut(e, (v) => { setGroupInput(v); autoResizeGroup(); })) return;
                    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleGroupSend(); }
                    else if (e.key === 'Escape' && groupEditing) { e.preventDefault(); cancelGroupEdit(); }
                  }}
                  rows={1}
                  placeholder="Type a message… (Enter to send)"
                  className="flex-1 resize-none bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground leading-relaxed"
                  style={{ maxHeight: 96, overflowY: 'auto', fontSize: '16px' }}
                />
                <button
                  onClick={handleGroupSend}
                  disabled={
                    (!groupInput.trim() && !pendingMedia?.uploadedUrl) ||
                    pendingMedia?.uploading ||
                    sendGroupMessage.isPending ||
                    editGroupMessage.isPending
                  }
                  className="flex-shrink-0 w-11 h-11 rounded-full flex items-center justify-center disabled:opacity-40"
                  style={{ background: 'var(--color-accent)' }}
                >
                  {sendGroupMessage.isPending || editGroupMessage.isPending ? (
                    <Loader2 size={13} className="animate-spin text-white" />
                  ) : (
                    <Send size={13} className="text-white" />
                  )}
                </button>
              </div>
            </div>
          </>
        ) : activeId && activeMeta ? (
          <>
            {/* Thread header */}
            <div
              className="chat-glass-bar px-4 py-3 border-b flex items-center gap-3"
              style={{
                borderColor: 'color-mix(in srgb, var(--color-accent) 15%, transparent)',
                background: 'var(--color-bg-surface)',
              }}
            >
              <button
                onClick={() => setMobileView('list')}
                className="lg:hidden p-1 -ml-1 text-muted-foreground hover:text-foreground flex-shrink-0"
              >
                <ChevronLeft size={18} />
              </button>
              <div className="flex-1 min-w-0">
                <p className="font-semibold text-sm text-foreground truncate">{activeMeta.subject}</p>
                <div className="flex items-center gap-1.5">
                  <span
                    className="text-[10px] font-bold uppercase tracking-wide"
                    style={{ color: isClosed ? '#6b7280' : 'var(--color-success, #22c55e)' }}
                  >
                    {activeMeta.status}
                  </span>
                  {isClosed && (
                    <span className="text-[10px] text-muted-foreground">— reply to reopen</span>
                  )}
                </div>
              </div>
            </div>

            {locationOpen && (
              <LocationPicker
                basePath={`/api/user/conversations/${activeId}/messages`}
                replyToId={replyingTo?.id}
                onClose={() => setLocationOpen(false)}
                onSent={() => {
                  setReplyingTo(null);
                  queryClient.invalidateQueries({ queryKey: ['user', 'conversations', activeId, 'messages'] });
                  queryClient.invalidateQueries({ queryKey: ['user', 'conversations'] });
                }}
              />
            )}

            {/* Pin strip */}
            {dmPinnedMsg && (
              <div
                className="flex items-center gap-2 px-4 py-2 border-b text-xs cursor-pointer hover:opacity-80"
                style={{ borderColor: 'color-mix(in srgb, var(--color-accent) 15%, transparent)', background: 'color-mix(in srgb, var(--color-accent) 6%, transparent)' }}
                onClick={() => {
                  const el = document.getElementById(`msg-${dmPinnedMsg.id}`);
                  el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }}
              >
                <MapPin size={12} style={{ color: 'var(--color-accent)', flexShrink: 0 }} />
                <span className="flex-1 truncate text-muted-foreground">
                  {stripFormatting(dmPinnedMsg.body) || (dmPinnedMsg.mediaType ? mediaLabel(dmPinnedMsg.mediaType) : 'Pinned message')}
                </span>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    pinToggle.mutate({ conversationId: activeId!, messageId: dmPinnedMsg.id, unpin: true });
                  }}
                  className="p-0.5 text-muted-foreground hover:text-foreground"
                  aria-label="Unpin"
                >
                  <X size={12} />
                </button>
              </div>
            )}

            {/* Messages */}
            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
              {messageGroups.map(({ label, messages: dayMsgs }) => (
                <div key={label} className="space-y-3">
                  {/* Date separator */}
                  <div className="flex items-center gap-3 py-1">
                    <div className="flex-1 h-px" style={{ background: 'var(--color-border-subtle)' }} />
                    <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground px-2">
                      {label}
                    </span>
                    <div className="flex-1 h-px" style={{ background: 'var(--color-border-subtle)' }} />
                  </div>

                  {dayMsgs.map((m: any, idx: number) => {
                    const isMe = m.senderType === 'member';
                    const prev = dayMsgs[idx - 1];
                    const clustered = !!prev &&
                      prev.senderType === m.senderType &&
                      new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() < CLUSTER_WINDOW_MS;
                    return (
                      <DmBubble
                        key={m.id}
                        message={m}
                        isMe={isMe}
                        clustered={clustered}
                        me={me}
                        conversationId={activeId!}
                        conversations={conversations}
                        chatGroups={groups}
                        isStarred={dmStarredIdSet.has(m.id)}
                        isPinned={dmPinnedMsg?.id === m.id}
                        onReply={() => setReplyingTo(m)}
                        onStar={() => undefined}
                        onPin={() => pinToggle.mutate({ conversationId: activeId!, messageId: m.id, unpin: dmPinnedMsg?.id === m.id })}
                      />
                    );
                  })}
                </div>
              ))}

              {isTyping && (
                <p className="text-xs text-muted-foreground pl-10 italic animate-pulse">
                  TBT Team {uiStrings?.chatTypingText}
                </p>
              )}

              <div ref={messagesEndRef} />
            </div>

            {/* Composer */}
            <div
              className="border-t"
              style={{
                borderColor: 'color-mix(in srgb, var(--color-accent) 15%, transparent)',
                background: 'var(--color-bg-surface)',
              }}
            >
              {replyingTo && (
                <div
                  className="mx-4 mt-3 px-3 py-2 rounded-lg text-[11px] flex items-center justify-between gap-2"
                  style={{
                    background: 'var(--color-bg-primary)',
                    borderLeft: '3px solid var(--color-accent)',
                  }}
                >
                  <div className="flex-1 min-w-0">
                    <div className="font-bold" style={{ color: 'var(--color-accent)' }}>
                      Replying to {replyingTo.senderType === 'member' ? 'yourself' : (replyingTo.senderName ?? 'Team')}
                    </div>
                    <div className="text-muted-foreground truncate">
                      {replyingTo.body
                        ? replyingTo.body.slice(0, 100)
                        : replyingTo.mediaType
                          ? mediaLabel(replyingTo.mediaType)
                          : '…'}
                    </div>
                  </div>
                  <button
                    onClick={() => setReplyingTo(null)}
                    className="text-muted-foreground hover:text-foreground flex-shrink-0"
                  >
                    <X size={14} />
                  </button>
                </div>
              )}

              {pendingMediaChip}

              <div className="relative px-4 py-3 flex items-end gap-2">
                <AttachMenu
                  disabled={sendMessage.isPending || !!pendingMedia}
                  onFile={(file) => void onPickFile(file)}
                  onLocation={() => setLocationOpen(true)}
                />
                <VoiceRecorder
                  key={activeId}
                  disabled={!!pendingMedia}
                  upload={uploadChatVoiceNote}
                  onSend={(url) => sendDmVoiceNote(activeId, url)}
                />
                <textarea
                  ref={textareaRef}
                  value={input}
                  onChange={(e) => handleInputChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (handleFormatShortcut(e, handleInputChange)) return;
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleSend();
                    }
                  }}
                  rows={1}
                  placeholder={
                    isClosed
                      ? 'Reply to reopen this conversation…'
                      : 'Write a message… (Enter to send, Shift+Enter for new line)'
                  }
                  className="flex-1 resize-none bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground leading-relaxed"
                  style={{ maxHeight: 96, overflowY: 'auto', fontSize: '16px' }}
                />
                <button
                  onClick={handleSend}
                  disabled={
                    (input.trim().length === 0 && !pendingMedia?.uploadedUrl) ||
                    sendMessage.isPending ||
                    pendingMedia?.uploading
                  }
                  className="flex-shrink-0 w-11 h-11 rounded-full flex items-center justify-center disabled:opacity-40"
                  style={{ background: 'var(--color-accent)' }}
                >
                  {sendMessage.isPending ? (
                    <Loader2 size={13} className="animate-spin text-white" />
                  ) : (
                    <Send size={13} className="text-white" />
                  )}
                </button>
              </div>
            </div>
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center text-center px-8">
            <MessageSquare size={36} className="mb-3 opacity-20" />
            <p className="text-sm text-muted-foreground">{uiStrings?.chatSelectPrompt}</p>
          </div>
        )}
      </div>

      {/* ── New conversation modal ──────────────────────────────────────────── */}
      {showNewForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm px-4">
          <div
            className="w-full max-w-md rounded-2xl p-6 space-y-4"
            style={{ background: 'var(--color-bg-surface)' }}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-foreground">{uiStrings?.chatWithAdminLabel ?? "Chat with Admin"}</h3>
              <button onClick={() => setShowNewForm(false)}>
                <X size={16} />
              </button>
            </div>
            <div>
              <label className="text-xs font-semibold text-muted-foreground block mb-1.5">
                {uiStrings?.chatSubjectLabel}
              </label>
              <input
                value={newSubject}
                onChange={(e) => setNewSubject(e.target.value)}
                maxLength={200}
                className="w-full rounded-lg px-3 h-10 text-sm outline-none border text-foreground"
                style={{
                  background: 'var(--color-bg-primary)',
                  borderColor: 'color-mix(in srgb, var(--color-accent) 30%, transparent)',
                }}
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-muted-foreground block mb-1.5">Message</label>
              <textarea
                value={newBody}
                onChange={(e) => setNewBody(e.target.value)}
                rows={4}
                maxLength={5000}
                className="w-full rounded-lg px-3 py-2.5 text-sm outline-none border text-foreground resize-none"
                style={{
                  background: 'var(--color-bg-primary)',
                  borderColor: 'color-mix(in srgb, var(--color-accent) 30%, transparent)',
                }}
              />
            </div>
            <button
              onClick={handleStart}
              disabled={startConversation.isPending}
              className="w-full h-10 rounded-lg font-semibold text-sm text-white disabled:opacity-50 flex items-center justify-center gap-2"
              style={{ background: 'var(--color-accent)' }}
            >
              {startConversation.isPending && <Loader2 size={13} className="animate-spin" />}
              Start Conversation
            </button>
          </div>
        </div>
      )}

      {showReportModal && (
        <WeeklyReportModal onClose={() => setShowReportModal(false)} />
      )}
    </div>
  );
}

// ── DM Message Info Sheet ─────────────────────────────────────────────────────

function DmMessageInfoSheet({
  conversationId,
  messageId,
  onClose,
}: {
  conversationId: string;
  messageId: string;
  onClose: () => void;
}) {
  const { data: info, isLoading } = useDmMessageInfo(conversationId, messageId);

  const fmt = (iso: string) =>
    new Date(iso).toLocaleString(undefined, {
      month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
    });

  return (
    <div
      className="fixed inset-0 z-[90] flex items-end justify-center bg-black/50"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Message info"
        className="w-full max-w-md rounded-t-2xl p-5 space-y-4"
        style={{ background: 'var(--color-modal-bg)', border: '1px solid var(--color-border-medium)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <p className="font-semibold text-sm text-foreground">Message info</p>
          <button onClick={onClose} aria-label="Close" className="text-muted-foreground hover:text-foreground">
            <X size={16} />
          </button>
        </div>
        {isLoading ? (
          <div className="flex items-center justify-center py-4">
            <Loader2 size={16} className="animate-spin text-muted-foreground" />
          </div>
        ) : info ? (
          <div className="space-y-3 text-sm">
            <div className="flex items-center justify-between py-2 border-b" style={{ borderColor: 'var(--color-border-subtle)' }}>
              <span className="text-muted-foreground">Sender</span>
              <span className="text-foreground font-medium">{info.senderName}</span>
            </div>
            <div className="flex items-center justify-between py-2 border-b" style={{ borderColor: 'var(--color-border-subtle)' }}>
              <span className="text-muted-foreground">Sent</span>
              <span className="text-foreground font-medium">{fmt(info.sentAt)}</span>
            </div>
            {info.editedAt && (
            <div className="flex items-center justify-between py-2 border-b" style={{ borderColor: 'var(--color-border-subtle)' }}>
              <span className="text-muted-foreground">Edited</span>
              <span className="text-foreground font-medium">{fmt(info.editedAt)}</span>
            </div>
            )}
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-widest pt-1">
              {info.readAt ? 'Read by' : 'Not seen yet'}
            </p>
            <div className="flex items-center justify-between py-1.5">
              <span className="text-foreground">{info.readerName}</span>
              <span className={info.readAt ? 'text-foreground font-medium' : 'text-muted-foreground italic'}>
                {info.readAt ? fmt(info.readAt) : 'Not yet read'}
              </span>
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Could not load message info.</p>
        )}
      </div>
    </div>
  );
}

// ── DM bubble with hover menu ────────────────────────────────────────────────

/** Same quick reactions as group chat. */
const DM_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
/** Same edit window the server enforces (group-chat rule). */
const DM_EDIT_WINDOW_MS = 5 * 60 * 1000;

function DmBubble({
  message,
  isMe,
  clustered,
  me,
  conversationId,
  conversations,
  chatGroups,
  isStarred,
  isPinned,
  onReply,
  onStar: _onStar,
  onPin,
}: {
  message: any;
  isMe: boolean;
  /** True when the previous message is from the same sender within 60 s. */
  clustered?: boolean;
  me: any;
  conversationId: string;
  conversations: any[];
  /** Chat groups the member belongs to (forward targets). */
  chatGroups: Array<{ id: string; name: string }>;
  isStarred: boolean;
  isPinned: boolean;
  onReply: () => void;
  onStar: () => void;
  onPin: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState('');
  const [reactPickerOpen, setReactPickerOpen] = useState(false);
  const [forwardOpen, setForwardOpen] = useState(false);
  const [forwardTo, setForwardTo] = useState<Set<string>>(new Set());
  const [forwardToGroups, setForwardToGroups] = useState<Set<string>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState<null | 'me' | 'everyone'>(null);
  const [infoOpen, setInfoOpen] = useState(false);

  const editMsg = useEditChatMessage();
  const deleteMsg = useDeleteChatMessage();
  const reactMsg = useReactChatMessage();
  const forwardMsg = useForwardChatMessage();
  const starMsg = useStarChatMessage();
  const locationCache = useQueryClient();

  const deleted = !!message.deletedForEveryone;
  const canEdit =
    isMe && !deleted && !!message.body && !message.location &&
    getServerNow() - new Date(message.createdAt).getTime() < DM_EDIT_WINDOW_MS;
  const forwardTargets = conversations.filter((c: any) => c.id !== conversationId);
  const reactions: Array<{ emoji: string; count: number; reactedByMe: boolean }> = message.reactions ?? [];

  const ids = { conversationId, messageId: message.id };
  const failed = (fallback: string) => (err: any) => toast.error(err?.message || fallback);

  function startEdit() {
    setMenuOpen(false);
    setEditText(message.body ?? '');
    setEditing(true);
  }

  function saveEdit() {
    const body = editText.trim();
    if (!body) {
      toast.error('Message cannot be empty');
      return;
    }
    if (body === message.body) {
      setEditing(false);
      return;
    }
    editMsg.mutate({ ...ids, body }, {
      onSuccess: () => {
        setEditing(false);
        toast.success('Message edited');
      },
      onError: failed('Could not edit the message'),
    });
  }

  function react(emoji: string) {
    setReactPickerOpen(false);
    reactMsg.mutate({ ...ids, emoji }, { onError: failed('Could not save the reaction') });
  }

  function submitForward() {
    if (forwardTo.size === 0 && forwardToGroups.size === 0) {
      toast.error('Choose a conversation');
      return;
    }
    forwardMsg.mutate({ ...ids, toConversationIds: [...forwardTo], toGroupIds: [...forwardToGroups] }, {
      onSuccess: () => {
        setForwardOpen(false);
        setForwardTo(new Set());
        setForwardToGroups(new Set());
        toast.success('Message forwarded');
      },
      onError: failed('Could not forward the message'),
    });
  }

  function doDelete() {
    if (!confirmDelete) return;
    deleteMsg.mutate({ ...ids, forEveryone: confirmDelete === 'everyone' }, {
      onSuccess: () => {
        setConfirmDelete(null);
        toast.success('Message deleted');
      },
      onError: failed('Could not delete the message'),
    });
  }

  async function handleCopy() {
    setMenuOpen(false);
    const result = await copyMessageText(message.body);
    if (result === 'copied') toast.success('Copied');
    else if (result === 'empty') toast(noTextToCopyMessage(message.mediaType), { icon: 'ℹ️' });
    else toast.error("Couldn't copy — your browser blocked clipboard access");
  }

  return (
    <div id={`msg-${message.id}`} className={cn('flex gap-2.5', isMe && 'flex-row-reverse', clustered && 'mt-0.5')}>
      {clustered ? (
        <div style={{ width: 28, flexShrink: 0 }} aria-hidden />
      ) : (
        <Avatar
          avatarUrl={isMe ? (me as any)?.avatarUrl : message.senderAvatarUrl}
          name={isMe ? me?.firstName : message.senderName}
          size={28}
          style={{ background: isMe ? 'var(--color-accent)' : 'hsl(var(--muted-foreground))' }}
        />
      )}
      <div className={cn('max-w-[65%] flex flex-col relative group', isMe && 'items-end')}>
        <div
          className={cn(
            'rounded-2xl overflow-hidden',
            isMe ? 'chat-bubble-mine rounded-tr-sm' : 'chat-bubble-theirs rounded-tl-sm',
          )}
        >
          {/* Reply quote */}
          {message.replyTo && (
            <div
              className="mx-1.5 mt-1.5 px-2.5 py-1.5 rounded-md text-[11px]"
              style={{
                background: 'color-mix(in srgb, var(--color-accent) 8%, transparent)',
                borderLeft: '3px solid var(--color-accent)',
              }}
            >
              <div className="font-bold" style={{ color: 'var(--color-accent)' }}>
                {message.replyTo.senderName ?? 'Member'}
              </div>
              <div className="text-muted-foreground truncate">
                {stripFormatting(message.replyTo.body) || (message.replyTo.mediaType ? mediaLabel(message.replyTo.mediaType) : '…')}
              </div>
            </div>
          )}

          {message.forwarded && !deleted && (
            <p className="px-3.5 pt-1.5 text-[10px] italic text-muted-foreground">Forwarded</p>
          )}

          {deleted && (
            <p className="text-sm italic text-muted-foreground px-3.5 py-2">This message was deleted</p>
          )}

          {/* Media */}
          {message.mediaUrl && message.mediaType && (
            <DmMediaBlock
              url={message.mediaUrl}
              type={message.mediaType}
              onImageClick={() => setLightboxOpen(true)}
            />
          )}

          {editing ? (
            <div className="px-2 pt-2 pb-1 space-y-1.5">
              <textarea
                value={editText}
                onChange={(e) => setEditText(e.target.value)}
                rows={3}
                maxLength={5000}
                autoFocus
                aria-label="Edit message"
                className="w-full min-w-[220px] rounded-lg px-2.5 py-2 text-sm outline-none border text-foreground resize-none"
                style={{
                  background: 'var(--color-bg-primary)',
                  borderColor: 'color-mix(in srgb, var(--color-accent) 30%, transparent)',
                }}
              />
              <div className="flex justify-end gap-2">
                <button
                  onClick={() => setEditing(false)}
                  disabled={editMsg.isPending}
                  className="px-3 h-7 rounded-md text-xs text-muted-foreground hover:text-foreground disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  onClick={saveEdit}
                  disabled={editMsg.isPending}
                  className="px-3 h-7 rounded-md text-xs font-semibold text-white flex items-center gap-1.5 disabled:opacity-50"
                  style={{ background: 'var(--color-accent)' }}
                >
                  {editMsg.isPending && <Loader2 size={11} className="animate-spin" />}
                  Save
                </button>
              </div>
            </div>
          ) : message.location ? (
            <LocationBubble
              location={message.location}
              messageId={message.id}
              basePath={`/api/user/conversations/${conversationId}/messages`}
              mine={isMe}
              onChange={(location) => applyConversationLocation(locationCache, { conversationId, messageId: message.id, location })}
            />
          ) : (
            message.body && (
              <p className="text-sm text-foreground leading-relaxed px-3.5 py-2 whitespace-pre-wrap break-words">
                <LinkifiedText text={message.body} />
              </p>
            )
          )}
          <div className="flex items-center justify-end gap-1 px-3.5 pb-1.5">
            {message.editedAt && !deleted && (
              <span className="text-[10px] text-muted-foreground">edited ·</span>
            )}
            <span className="text-[10px] text-muted-foreground">{timeAgo(message.createdAt)}</span>
            {isMe && !deleted && (
              message.id.startsWith('opt-') ? (
                <Loader2 size={10} className="text-muted-foreground animate-spin flex-shrink-0" />
              ) : message.readByAdminAt ? (
                <CheckCheck size={12} className="flex-shrink-0" style={{ color: 'var(--color-accent)' }} />
              ) : (
                <Check size={12} className="text-muted-foreground flex-shrink-0" />
              )
            )}
          </div>
        </div>

        {reactions.length > 0 && !deleted && (
          <div className={cn('flex gap-1 mt-1 flex-wrap', isMe ? 'justify-end' : 'justify-start')}>
            {reactions.map((r) => (
              <button
                key={r.emoji}
                onClick={() => react(r.emoji)}
                disabled={reactMsg.isPending}
                title={r.reactedByMe ? 'Remove your reaction' : 'React with this'}
                aria-pressed={r.reactedByMe}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px]"
                style={{
                  background: r.reactedByMe
                    ? 'color-mix(in srgb, var(--color-accent) 20%, transparent)'
                    : 'var(--color-bg-surface)',
                  border: r.reactedByMe
                    ? '1px solid var(--color-accent)'
                    : '1px solid var(--color-border-subtle)',
                }}
              >
                <span>{r.emoji}</span>
                <span className="text-muted-foreground">{r.count}</span>
              </button>
            ))}
          </div>
        )}

        {reactPickerOpen && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setReactPickerOpen(false)} />
            <div
              className={cn('relative z-50 mt-1 flex gap-1 px-2 py-1 rounded-full self-start', isMe && 'self-end')}
              style={{
                background: 'var(--color-modal-bg)',
                border: '1px solid var(--color-border-medium)',
                boxShadow: '0 8px 32px rgba(0,0,0,0.6)',
              }}
              role="group"
              aria-label="Pick a reaction"
            >
              {DM_REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  onClick={() => react(emoji)}
                  className="text-lg leading-none p-1 rounded-full hover:bg-[var(--color-surface-overlay)]"
                  aria-label={`React ${emoji}`}
                >
                  {emoji}
                </button>
              ))}
            </div>
          </>
        )}
        {!deleted && !editing && (
          <button
            onClick={() => setMenuOpen((v) => !v)}
            className="absolute top-0 right-0 z-10 w-6 h-6 rounded-full flex items-center justify-center transition-opacity opacity-0 group-hover:opacity-100 focus:opacity-100"
            style={{
              background: 'var(--color-modal-bg)',
              border: '1px solid var(--color-border-medium)',
              color: 'var(--color-text-secondary)',
            }}
            aria-label="Message options"
          >
            <ChevronDown size={12} />
          </button>
        )}
        {menuOpen && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setMenuOpen(false)} />
          <div
            className="absolute top-6 right-0 z-50 w-44 rounded-xl overflow-hidden py-1"
            style={{
              background: 'var(--color-modal-bg)',
              border: '1px solid var(--color-border-medium)',
              boxShadow: '0 8px 32px rgba(0,0,0,0.6)',
            }}
          >
            <button
              onClick={() => {
                setMenuOpen(false);
                onReply();
              }}
              className="w-full text-left flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground hover:text-foreground hover:bg-[var(--color-surface-overlay)]"
            >
              <Reply size={13} /> Reply
            </button>
            <button
              onClick={handleCopy}
              className="w-full text-left flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground hover:text-foreground hover:bg-[var(--color-surface-overlay)]"
            >
              <Copy size={13} /> Copy
            </button>
            <button
              onClick={() => {
                setMenuOpen(false);
                setReactPickerOpen(true);
              }}
              className="w-full text-left flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground hover:text-foreground hover:bg-[var(--color-surface-overlay)]"
            >
              <Smile size={13} /> React
            </button>
            {message.location?.kind !== 'live' && (
            <button
              onClick={() => {
                setMenuOpen(false);
                setForwardOpen(true);
              }}
              className="w-full text-left flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground hover:text-foreground hover:bg-[var(--color-surface-overlay)]"
            >
              <Reply size={13} className="scale-x-[-1]" /> Forward
            </button>
            )}
            <button
              onClick={() => {
                setMenuOpen(false);
                starMsg.mutate({ conversationId, messageId: message.id });
              }}
              className="w-full text-left flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground hover:text-foreground hover:bg-[var(--color-surface-overlay)]"
            >
              <Star size={13} className={isStarred ? 'fill-current' : ''} style={isStarred ? { color: '#f59e0b' } : {}} />
              {isStarred ? 'Unstar' : 'Star'}
            </button>
            <button
              onClick={() => {
                setMenuOpen(false);
                onPin();
              }}
              className="w-full text-left flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground hover:text-foreground hover:bg-[var(--color-surface-overlay)]"
            >
              <MapPin size={13} className={isPinned ? 'fill-current' : ''} style={isPinned ? { color: 'var(--color-accent)' } : {}} />
              {isPinned ? 'Unpin' : 'Pin'}
            </button>
            <button
              onClick={() => {
                setMenuOpen(false);
                setInfoOpen(true);
              }}
              className="w-full text-left flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground hover:text-foreground hover:bg-[var(--color-surface-overlay)]"
            >
              <Info size={13} /> Info
            </button>
            {canEdit && (
              <button
                onClick={startEdit}
                className="w-full text-left flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground hover:text-foreground hover:bg-[var(--color-surface-overlay)]"
              >
                <Edit3 size={13} /> Edit
              </button>
            )}
            <button
              onClick={() => {
                setMenuOpen(false);
                setConfirmDelete('me');
              }}
              className="w-full text-left flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground hover:text-foreground hover:bg-[var(--color-surface-overlay)]"
            >
              <Trash2 size={13} /> Delete for me
            </button>
            {isMe && (
              <button
                onClick={() => {
                  setMenuOpen(false);
                  setConfirmDelete('everyone');
                }}
                className="w-full text-left flex items-center gap-2 px-3 py-2 text-xs text-red-400 hover:text-red-300 hover:bg-[var(--color-surface-overlay)]"
              >
                <Trash2 size={13} /> Delete for everyone
              </button>
            )}
          </div>
        </>
      )}
      </div>

      {confirmDelete && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/60 p-4" onClick={() => !deleteMsg.isPending && setConfirmDelete(null)}>
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby={`dm-del-${message.id}`}
            className="w-full max-w-sm rounded-2xl p-5 space-y-4"
            style={{ background: 'var(--color-modal-bg)', border: '1px solid var(--color-border-medium)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1.5">
              <p id={`dm-del-${message.id}`} className="font-semibold text-sm text-foreground">
                {confirmDelete === 'everyone' ? 'Delete for everyone?' : 'Delete for me?'}
              </p>
              <p className="text-xs text-muted-foreground">
                {confirmDelete === 'everyone'
                  ? 'This message will be removed for you and the TBT team. This cannot be undone.'
                  : 'This message will be removed from your view. The TBT team will still see it.'}
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setConfirmDelete(null)}
                disabled={deleteMsg.isPending}
                className="px-4 h-9 rounded-lg text-sm text-muted-foreground hover:text-foreground disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={doDelete}
                disabled={deleteMsg.isPending}
                className="px-4 h-9 rounded-lg text-sm font-semibold text-white bg-red-600 hover:bg-red-700 flex items-center gap-1.5 disabled:opacity-50"
              >
                {deleteMsg.isPending && <Loader2 size={13} className="animate-spin" />}
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {forwardOpen && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/60 p-4" onClick={() => !forwardMsg.isPending && setForwardOpen(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={`dm-fwd-${message.id}`}
            className="w-full max-w-sm rounded-2xl p-5 space-y-4"
            style={{ background: 'var(--color-modal-bg)', border: '1px solid var(--color-border-medium)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <p id={`dm-fwd-${message.id}`} className="font-semibold text-sm text-foreground">Forward to</p>
              <button onClick={() => setForwardOpen(false)} disabled={forwardMsg.isPending} aria-label="Close" className="text-muted-foreground hover:text-foreground">
                <X size={16} />
              </button>
            </div>
            <p className="text-xs text-muted-foreground truncate">
              {stripFormatting(message.body) || (message.mediaType ? mediaLabel(message.mediaType) : '')}
            </p>
            {forwardTargets.length === 0 && chatGroups.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                You have no other conversations to forward to. Start a new conversation first.
              </p>
            ) : (
              <div className="max-h-64 overflow-y-auto space-y-1">
                {forwardTargets.length > 0 && chatGroups.length > 0 && (
                  <p className="px-3 pt-1 text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Conversations</p>
                )}
                {forwardTargets.map((c: any) => {
                  const picked = forwardTo.has(c.id);
                  return (
                    <button
                      key={c.id}
                      onClick={() =>
                        setForwardTo((prev) => {
                          const next = new Set(prev);
                          if (next.has(c.id)) next.delete(c.id);
                          else next.add(c.id);
                          return next;
                        })
                      }
                      aria-pressed={picked}
                      className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-left text-sm text-foreground hover:bg-[var(--color-surface-overlay)]"
                    >
                      <span
                        className="w-4 h-4 rounded border flex items-center justify-center flex-shrink-0"
                        style={{
                          borderColor: picked ? 'var(--color-accent)' : 'var(--color-border-medium)',
                          background: picked ? 'var(--color-accent)' : 'transparent',
                        }}
                      >
                        {picked && <Check size={11} className="text-white" />}
                      </span>
                      <span className="truncate">{c.subject}</span>
                    </button>
                  );
                })}
                {chatGroups.length > 0 && (
                  <p className="px-3 pt-1 text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Groups</p>
                )}
                {chatGroups.map((g) => {
                  const picked = forwardToGroups.has(g.id);
                  return (
                    <button
                      key={g.id}
                      onClick={() =>
                        setForwardToGroups((prev) => {
                          const next = new Set(prev);
                          if (next.has(g.id)) next.delete(g.id);
                          else next.add(g.id);
                          return next;
                        })
                      }
                      aria-pressed={picked}
                      className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-left text-sm text-foreground hover:bg-[var(--color-surface-overlay)]"
                    >
                      <span
                        className="w-4 h-4 rounded border flex items-center justify-center flex-shrink-0"
                        style={{
                          borderColor: picked ? 'var(--color-accent)' : 'var(--color-border-medium)',
                          background: picked ? 'var(--color-accent)' : 'transparent',
                        }}
                      >
                        {picked && <Check size={11} className="text-white" />}
                      </span>
                      <Users size={13} className="text-muted-foreground flex-shrink-0" />
                      <span className="truncate">{g.name}</span>
                    </button>
                  );
                })}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setForwardOpen(false)}
                disabled={forwardMsg.isPending}
                className="px-4 h-9 rounded-lg text-sm text-muted-foreground hover:text-foreground disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={submitForward}
                disabled={forwardMsg.isPending || (forwardTo.size === 0 && forwardToGroups.size === 0)}
                className="px-4 h-9 rounded-lg text-sm font-semibold text-white flex items-center gap-1.5 disabled:opacity-50"
                style={{ background: 'var(--color-accent)' }}
              >
                {forwardMsg.isPending && <Loader2 size={13} className="animate-spin" />}
                Forward
              </button>
            </div>
          </div>
        </div>
      )}

      {infoOpen && (
        <DmMessageInfoSheet
          conversationId={conversationId}
          messageId={message.id}
          onClose={() => setInfoOpen(false)}
        />
      )}

      {lightboxOpen && message.mediaUrl && message.mediaType === 'image' && (
        <div
          className="fixed inset-0 z-[100] bg-black flex items-center justify-center"
          onClick={() => setLightboxOpen(false)}
        >
          <button
            onClick={() => setLightboxOpen(false)}
            className="absolute top-4 right-4 p-2 rounded-full bg-black/60 hover:bg-black/80 text-white"
            aria-label="Close"
          >
            <X size={20} />
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={message.mediaUrl}
            alt=""
            className="max-w-[95vw] max-h-[95vh] object-contain"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
}

// DM-specific media renderer. Mirrors the group chat version but uses
// slightly narrower widths appropriate to the DM pane.
function DmMediaBlock({
  url,
  type,
  onImageClick,
}: {
  url: string;
  type: string;
  onImageClick: () => void;
}) {
  const filename = (() => {
    try {
      return decodeURIComponent(url.split('/').pop() ?? 'file');
    } catch {
      return 'file';
    }
  })();

  if (type === 'image') {
    return (
      <button
        onClick={onImageClick}
        className="block w-full max-w-[300px]"
        style={{ background: '#000' }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt="" className="w-full h-auto max-h-[300px] object-cover" loading="lazy" />
      </button>
    );
  }
  if (type === 'video') {
    return (
      <video src={url} controls preload="metadata" className="w-full max-w-[300px] max-h-[300px]" style={{ background: '#000' }} />
    );
  }
  if (type === 'audio') {
    return <div className="p-1.5 w-[280px] max-w-full"><VoicePlayer src={url} /></div>;
  }
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="flex items-center gap-3 m-1.5 p-2 rounded-lg hover:bg-[var(--color-surface-overlay)]"
      style={{
        background: 'var(--color-bg-primary)',
        border: '1px solid var(--color-border-subtle)',
      }}
    >
      <div
        className="w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0"
        style={{ background: 'var(--color-surface-overlay)' }}
      >
        <FileText size={18} className="text-muted-foreground" />
      </div>
      <div className="flex-1 min-w-0">
        <div className="text-xs font-semibold text-foreground truncate">{filename}</div>
        <div className="text-[10px] text-muted-foreground">Download</div>
      </div>
    </a>
  );
}

// ── Sidebar row: DM ───────────────────────────────────────────────────────

function DmRow({
  convo,
  meId,
  activeId,
  onSelect,
  onArchive,
}: {
  convo: any;
  meId: string | null;
  activeId: string | null;
  onSelect: () => void;
  onArchive: () => void;
}) {
  const isActive = activeId === convo.id;
  // "You:" prefix when the last message was sent by the current member.
  // We check senderId (present on new API responses) first, and fall
  // back to senderType === 'member' for older payloads.
  const lastMsg = convo.lastMessage;
  const lastMineByType = lastMsg?.senderType === 'member';
  const lastMineById = lastMsg && meId && lastMsg.senderId ? lastMsg.senderId === meId : false;
  const lastMine = lastMineById || lastMineByType;

  const unread = convo.memberUnreadCount > 0;
  const preview = lastMsg
    ? `${lastMine ? 'You: ' : ''}${stripFormatting(lastMsg.body) ?? (lastMsg.mediaType ? mediaLabel(lastMsg.mediaType) : '')}`
    : '';
  const initial = (convo.subject ?? '').trim().charAt(0).toUpperCase() || '?';

  return (
    <div
      role="button"
      tabIndex={0}
      data-active={isActive || undefined}
      className="chat-list-row group w-full text-left flex items-center gap-3 px-3 py-2.5 cursor-pointer"
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(); }
      }}
    >
      <div className="chat-avatar-dm w-11 h-11 rounded-full flex-shrink-0 flex items-center justify-center text-base font-bold">
        {initial}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <p className={cn('flex-1 min-w-0 truncate text-sm text-foreground', unread ? 'font-bold' : 'font-semibold')}>
            {convo.subject}
          </p>
          <span className="chat-row-time" data-unread={unread || undefined}>{chatListTime(convo.lastMessageAt)}</span>
        </div>
        <div className="flex items-center gap-2 mt-0.5">
          <p className={cn('flex-1 min-w-0 truncate text-xs', unread ? 'text-foreground font-medium' : 'text-muted-foreground')}>
            {convo.status === 'closed' && <span className="chat-closed-tag">Closed</span>}
            {preview}
          </p>
          <button
            onClick={(e) => {
              e.stopPropagation();
              onArchive();
            }}
            className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 -m-1 rounded text-muted-foreground hover:text-foreground transition-opacity"
            title="Archive"
            aria-label="Archive"
          >
            <Archive size={13} />
          </button>
          {unread && (
            <span className="chat-unread-badge">{convo.memberUnreadCount > 99 ? '99+' : convo.memberUnreadCount}</span>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Sidebar row: Group ─────────────────────────────────────────────────────

function GroupRow({ group, active, onSelect }: { group: any; active?: boolean; onSelect?: () => void }) {
  // Mute state is a client-only mirror; the sidebar shows the muted
  // indicator without a fetch by reading the localStorage helper. The
  // hook file exports isLocallyMuted but we import it lazily to keep
  // this component tree-shakeable in tests.
  const [muted, setMuted] = useState(false);
  useEffect(() => {
    (async () => {
      const { isLocallyMuted } = await import('@/lib/hooks/useChatGroups');
      setMuted(isLocallyMuted(group.id));
    })();
  }, [group.id]);

  const unread = (group.unreadCount ?? 0) > 0;
  const preview = group.lastMessage
    ? `${group.lastMessage.senderName ? `${group.lastMessage.senderName}: ` : ''}${stripFormatting(group.lastMessage.body) ?? ''}`
    : 'No messages yet';

  return (
    <button
      type="button"
      onClick={onSelect}
      data-active={active || undefined}
      className="chat-list-row w-full text-left flex items-center gap-3 px-3 py-2.5"
    >
      <div className="chat-avatar-group w-11 h-11 rounded-full overflow-hidden flex-shrink-0 flex items-center justify-center">
        {group.avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={group.avatarUrl} alt="" className="w-full h-full object-cover" />
        ) : (
          <Users size={18} className="text-muted-foreground" />
        )}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className={cn('flex-1 min-w-0 truncate text-sm text-foreground', unread ? 'font-bold' : 'font-semibold')}>
            {group.name}
          </span>
          <span className="chat-row-time" data-unread={unread || undefined}>{chatListTime(group.lastMessageAt)}</span>
        </div>
        <div className="flex items-center gap-2 mt-0.5">
          <span className={cn('flex-1 min-w-0 truncate text-xs', unread ? 'text-foreground font-medium' : 'text-muted-foreground')}>
            {preview}
          </span>
          {muted && <BellOff size={12} className="text-muted-foreground flex-shrink-0" aria-label="Muted" />}
          {unread && (
            <span className="chat-unread-badge">{group.unreadCount > 99 ? '99+' : group.unreadCount}</span>
          )}
        </div>
      </div>
    </button>
  );
}

// ── Inline group message bubble ───────────────────────────────────────────────

function InlineGroupBubble({
  message,
  isMe,
  clustered,
  meId,
  groupId,
  isStarred,
  onReply,
  onEdit,
  onForward,
  onInfo,
}: {
  message: any;
  isMe: boolean;
  clustered: boolean;
  meId: string;
  groupId: string;
  isStarred: boolean;
  onReply: () => void;
  onEdit: () => void;
  onForward: () => void;
  onInfo: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [reactPickerOpen, setReactPickerOpen] = useState(false);
  // The menu is portalled with fixed positioning so the thread's scroll
  // container and the composer below it can never cut it off; it opens
  // upward when there isn't room for the whole list below the trigger.
  const [menuPos, setMenuPos] = useState<{ top: number; left: number; maxHeight: number } | null>(null);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);

  function closeMenu() {
    setMenuOpen(false);
    setMenuPos(null);
  }

  function openMenu() {
    const MENU_WIDTH = 176; // w-44
    const MENU_HEIGHT = 340; // ~10 items
    const GAP = 4;
    const SAFE = 8;
    const rect = menuTriggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const spaceBelow = window.innerHeight - rect.bottom - GAP - SAFE;
    const spaceAbove = rect.top - GAP - SAFE;
    let top: number;
    let maxHeight: number;
    if (spaceBelow >= MENU_HEIGHT || spaceBelow >= spaceAbove) {
      top = rect.bottom + GAP;
      maxHeight = Math.max(Math.min(spaceBelow, MENU_HEIGHT), 120);
    } else {
      maxHeight = Math.max(Math.min(spaceAbove, MENU_HEIGHT), 120);
      top = Math.max(SAFE, rect.top - GAP - maxHeight);
    }
    let left = rect.right - MENU_WIDTH;
    left = Math.max(SAFE, Math.min(left, window.innerWidth - MENU_WIDTH - SAFE));
    setMenuPos({ top, left, maxHeight });
    setMenuOpen(true);
  }
  const [confirmDelete, setConfirmDelete] = useState<null | 'me' | 'everyone'>(null);

  const deleteMsg = useDeleteChatGroupMessage(groupId);
  const starMsg = useToggleChatGroupStar(groupId);
  const reactMsg = useToggleChatGroupReaction(groupId);
  const pinMsg = useTogglePinChatGroupMessage(groupId);
  const qc = useQueryClient();
  const isPinned = !!message.isPinned;
  const canEdit = isMe && !!message.body && !message.mediaUrl && !message.poll && !message.location;

  function react(emoji: string) {
    setReactPickerOpen(false);
    reactMsg.mutate(
      { messageId: message.id, emoji },
      {
        onSuccess: () => qc.invalidateQueries({ queryKey: chatGroupKeys.messages(groupId) }),
        onError: () => toast.error('Could not react to the message'),
      }
    );
  }

  function toggleStar() {
    closeMenu();
    starMsg.mutate(
      { messageId: message.id, starred: isStarred },
      {
        onSuccess: () => toast.success(isStarred ? 'Unstarred' : 'Starred'),
        onError: () => toast.error('Failed to update star'),
      }
    );
  }

  function togglePin() {
    closeMenu();
    pinMsg.mutate(
      { messageId: message.id, isPinned },
      {
        onSuccess: () => {
          qc.invalidateQueries({ queryKey: chatGroupKeys.messages(groupId) });
          toast.success(isPinned ? 'Unpinned' : 'Pinned');
        },
        onError: () => toast.error('Failed to update pin'),
      }
    );
  }

  const deleted = message.deletedForEveryone || !!message.deletedAt;
  const color = senderColor(message.senderMemberId);

  const reactionGroups: [string, string[]][] = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const r of (message.reactions ?? [])) {
      const arr = map.get(r.emoji) ?? [];
      arr.push(r.memberId);
      map.set(r.emoji, arr);
    }
    return Array.from(map.entries());
  }, [message.reactions]);

  async function handleCopy() {
    closeMenu();
    const result = await copyMessageText(message.body);
    if (result === 'copied') toast.success('Copied');
    else if (result === 'empty') toast(noTextToCopyMessage(message.mediaType), { icon: 'ℹ️' });
    else toast.error("Couldn't copy — your browser blocked clipboard access");
  }

  function doDelete() {
    if (!confirmDelete) return;
    deleteMsg.mutate(
      { messageId: message.id, forEveryone: confirmDelete === 'everyone' },
      {
        onSuccess: () => {
          setConfirmDelete(null);
          qc.invalidateQueries({ queryKey: chatGroupKeys.messages(groupId) });
          toast.success('Message deleted');
        },
        onError: () => toast.error('Could not delete the message'),
      }
    );
  }

  return (
    <div className={cn('flex gap-2.5', isMe && 'flex-row-reverse', clustered ? 'mt-0.5' : 'mt-2')}>
      {clustered ? (
        <div style={{ width: 28, flexShrink: 0 }} aria-hidden />
      ) : (
        <Avatar
          avatarUrl={message.sender?.profilePhotoUrl}
          name={message.sender?.firstName}
          size={28}
          style={{ background: senderColor(message.senderMemberId) }}
        />
      )}
      <div className={cn('max-w-[65%] flex flex-col', isMe && 'items-end')}>
        {!clustered && !isMe && !message.isSystem && (
          <span className="text-[11px] font-semibold mb-0.5 ml-1" style={{ color }}>
            {[message.sender?.firstName, message.sender?.lastName].filter(Boolean).join(' ') || 'Member'}
          </span>
        )}
        {/* Wrapper carries `group` so the hover trigger shows on mouse-over */}
        <div className="relative group">
          <div
            className={cn(
              'rounded-2xl overflow-hidden',
              isMe ? 'chat-bubble-mine rounded-tr-sm' : 'chat-bubble-theirs rounded-tl-sm',
            )}
          >
            {!deleted && message.replyTo && (
              <div
                className="mx-2 mt-2 px-2 py-1 rounded-md text-[11px] border-l-2"
                style={{ borderColor: 'var(--color-accent)', background: 'var(--color-surface-overlay)' }}
              >
                <div className="font-semibold" style={{ color: 'var(--color-accent)' }}>
                  {message.replyTo.senderName ?? 'Member'}
                </div>
                <div className="text-muted-foreground truncate">
                  {message.replyTo.deletedForEveryone
                    ? 'message deleted'
                    : stripFormatting(message.replyTo.body) ||
                      (message.replyTo.mediaType ? mediaLabel(message.replyTo.mediaType) : '…')}
                </div>
              </div>
            )}
            {!deleted && message.mediaUrl && message.mediaType && (
              <DmMediaBlock
                url={message.mediaUrl}
                type={message.mediaType}
                onImageClick={() => window.open(message.mediaUrl, '_blank', 'noopener')}
              />
            )}
            {!deleted && message.poll && (
              <PollBubble poll={message.poll} groupId={groupId} messageId={message.id} meId={meId} />
            )}
            {!deleted && message.location && (
              <LocationBubble
                location={message.location}
                messageId={message.id}
                basePath={`/api/chat-groups/${groupId}/messages`}
                mine={isMe}
                onChange={(location) => applyGroupLocation(qc, { groupId, messageId: message.id, location })}
              />
            )}
            {deleted ? (
              <p className="text-sm italic text-muted-foreground px-3.5 py-2">This message was deleted</p>
            ) : (
              message.body && !message.poll && !message.location && (
                <p className="text-sm text-foreground leading-relaxed px-3.5 py-2 whitespace-pre-wrap break-words">
                  <LinkifiedText text={message.body} />
                </p>
              )
            )}
            <p className="text-[10px] text-muted-foreground px-3.5 pb-1.5 flex items-center justify-end gap-1">
              {isPinned && !deleted && <MapPin size={9} style={{ color: 'var(--color-accent)' }} />}
              {isStarred && !deleted && <Star size={9} className="fill-current" style={{ color: '#f59e0b' }} />}
              {message.editedAt && !deleted && <span>edited ·</span>}
              {timeAgo(message.createdAt)}
            </p>
          </div>
          {!deleted && (
            <button
              ref={menuTriggerRef}
              onClick={() => (menuOpen ? closeMenu() : openMenu())}
              className="absolute top-0 right-0 w-6 h-6 rounded-full flex items-center justify-center transition-opacity opacity-0 group-hover:opacity-100 focus:opacity-100 z-10"
              style={{
                background: 'var(--color-modal-bg)',
                border: '1px solid var(--color-border-medium)',
                color: 'var(--color-text-secondary)',
              }}
              aria-label="Message options"
            >
              <ChevronDown size={12} />
            </button>
          )}
          {menuOpen && menuPos && createPortal(
            <>
              <div className="fixed inset-0 z-[200]" onClick={closeMenu} />
              <div
                className="fixed z-[201] w-44 rounded-xl overflow-y-auto py-1"
                style={{
                  top: menuPos.top,
                  left: menuPos.left,
                  maxHeight: menuPos.maxHeight,
                  background: 'var(--color-modal-bg)',
                  border: '1px solid var(--color-border-medium)',
                  boxShadow: '0 8px 32px rgba(0,0,0,0.6)',
                }}
              >
                <button onClick={() => { closeMenu(); onReply(); }} className="w-full text-left flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground hover:text-foreground hover:bg-[var(--color-surface-overlay)]">
                  <Reply size={13} /> Reply
                </button>
                <button onClick={handleCopy} className="w-full text-left flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground hover:text-foreground hover:bg-[var(--color-surface-overlay)]">
                  <Copy size={13} /> Copy
                </button>
                <button onClick={() => { closeMenu(); setReactPickerOpen(true); }} className="w-full text-left flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground hover:text-foreground hover:bg-[var(--color-surface-overlay)]">
                  <Smile size={13} /> React
                </button>
                {message.location?.kind !== 'live' && (
                <button onClick={() => { closeMenu(); onForward(); }} className="w-full text-left flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground hover:text-foreground hover:bg-[var(--color-surface-overlay)]">
                  <Reply size={13} className="scale-x-[-1]" /> Forward
                </button>
                )}
                <button onClick={toggleStar} disabled={starMsg.isPending} className="w-full text-left flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground hover:text-foreground hover:bg-[var(--color-surface-overlay)] disabled:opacity-50">
                  <Star size={13} className={isStarred ? 'fill-current' : ''} style={isStarred ? { color: '#f59e0b' } : {}} />
                  {isStarred ? 'Unstar' : 'Star'}
                </button>
                <button onClick={togglePin} disabled={pinMsg.isPending} className="w-full text-left flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground hover:text-foreground hover:bg-[var(--color-surface-overlay)] disabled:opacity-50">
                  <MapPin size={13} className={isPinned ? 'fill-current' : ''} style={isPinned ? { color: 'var(--color-accent)' } : {}} />
                  {isPinned ? 'Unpin' : 'Pin'}
                </button>
                <button onClick={() => { closeMenu(); onInfo(); }} className="w-full text-left flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground hover:text-foreground hover:bg-[var(--color-surface-overlay)]">
                  <Info size={13} /> Info
                </button>
                {canEdit && (
                  <button onClick={() => { closeMenu(); onEdit(); }} className="w-full text-left flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground hover:text-foreground hover:bg-[var(--color-surface-overlay)]">
                    <Edit3 size={13} /> Edit
                  </button>
                )}
                <button
                  onClick={() => { closeMenu(); setConfirmDelete('me'); }}
                  className="w-full text-left flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground hover:text-foreground hover:bg-[var(--color-surface-overlay)]"
                >
                  <Trash2 size={13} /> Delete for me
                </button>
                {isMe && (
                  <button
                    onClick={() => { closeMenu(); setConfirmDelete('everyone'); }}
                    className="w-full text-left flex items-center gap-2 px-3 py-2 text-xs text-red-400 hover:text-red-300 hover:bg-[var(--color-surface-overlay)]"
                  >
                    <Trash2 size={13} /> Delete for everyone
                  </button>
                )}
              </div>
            </>,
            document.body
          )}
        </div>
        {reactPickerOpen && !deleted && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setReactPickerOpen(false)} />
            <div
              className={cn('relative z-50 mt-1 flex gap-1 px-2 py-1 rounded-full', isMe ? 'self-end' : 'self-start')}
              style={{
                background: 'var(--color-modal-bg)',
                border: '1px solid var(--color-border-medium)',
                boxShadow: '0 8px 32px rgba(0,0,0,0.6)',
              }}
              role="group"
              aria-label="Pick a reaction"
            >
              {DM_REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  onClick={() => react(emoji)}
                  className="text-lg leading-none p-1 rounded-full hover:bg-[var(--color-surface-overlay)]"
                  aria-label={`React ${emoji}`}
                >
                  {emoji}
                </button>
              ))}
            </div>
          </>
        )}
        {reactionGroups.length > 0 && !deleted && (
          <div className={cn('flex gap-1 mt-0.5 flex-wrap', isMe ? 'justify-end' : 'justify-start')}>
            {reactionGroups.map(([emoji, memberIds]) => (
              <button
                key={emoji}
                onClick={() => react(emoji)}
                disabled={reactMsg.isPending}
                title={memberIds.includes(meId) ? 'Remove your reaction' : 'React with this'}
                aria-pressed={memberIds.includes(meId)}
                className="inline-flex items-center gap-0.5 text-xs px-1.5 py-0.5 rounded-full"
                style={{
                  background: memberIds.includes(meId)
                    ? 'color-mix(in srgb, var(--color-accent) 20%, transparent)'
                    : 'var(--color-bg-surface)',
                  border: memberIds.includes(meId)
                    ? '1px solid var(--color-accent)'
                    : '1px solid var(--color-border-subtle)',
                }}
              >
                {emoji} <span className="text-muted-foreground">{memberIds.length}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {confirmDelete && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center bg-black/60 p-4"
          onClick={() => !deleteMsg.isPending && setConfirmDelete(null)}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            className="w-full max-w-sm rounded-2xl p-5 space-y-4"
            style={{ background: 'var(--color-modal-bg)', border: '1px solid var(--color-border-medium)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1.5">
              <p className="font-semibold text-sm text-foreground">
                {confirmDelete === 'everyone' ? 'Delete for everyone?' : 'Delete for me?'}
              </p>
              <p className="text-xs text-muted-foreground">
                {confirmDelete === 'everyone'
                  ? 'This message will be removed for everyone. This cannot be undone.'
                  : 'This message will be removed from your view only.'}
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setConfirmDelete(null)}
                disabled={deleteMsg.isPending}
                className="px-4 h-9 rounded-lg text-sm text-muted-foreground hover:text-foreground disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={doDelete}
                disabled={deleteMsg.isPending}
                className="px-4 h-9 rounded-lg text-sm font-semibold text-white bg-red-600 hover:bg-red-700 flex items-center gap-1.5 disabled:opacity-50"
              >
                {deleteMsg.isPending && <Loader2 size={13} className="animate-spin" />}
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
