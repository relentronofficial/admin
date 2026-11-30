// Plain-data models for the group chat feature (WhatsApp-inspired).
// Hand-written to match community/ and support/ — no Freezed / codegen.

import '../../chat_location/chat_location.dart';

class ChatGroup {
  const ChatGroup({
    required this.id,
    required this.name,
    required this.createdAt,
    required this.updatedAt,
    required this.lastMessageAt,
    this.avatarUrl,
    this.description,
    this.unreadCount = 0,
    this.lastMessage,
  });

  final String id;
  final String name;
  final String? avatarUrl;
  final String? description;
  final DateTime createdAt;
  final DateTime updatedAt;
  final DateTime lastMessageAt;
  final int unreadCount;
  final ChatGroupLastMessage? lastMessage;

  factory ChatGroup.fromJson(Map<String, dynamic> j) => ChatGroup(
        id: j['id'] as String,
        name: j['name'] as String,
        avatarUrl: j['avatarUrl'] as String?,
        description: j['description'] as String?,
        createdAt: DateTime.parse(j['createdAt'] as String),
        updatedAt: DateTime.parse(j['updatedAt'] as String),
        lastMessageAt: DateTime.parse(j['lastMessageAt'] as String),
        unreadCount: (j['unreadCount'] as int?) ?? 0,
        lastMessage: j['lastMessage'] != null
            ? ChatGroupLastMessage.fromJson(j['lastMessage'] as Map<String, dynamic>)
            : null,
      );
}

class ChatGroupLastMessage {
  const ChatGroupLastMessage({
    required this.body,
    required this.createdAt,
    this.senderName,
  });
  final String body;
  final DateTime createdAt;
  final String? senderName;
  factory ChatGroupLastMessage.fromJson(Map<String, dynamic> j) => ChatGroupLastMessage(
        body: j['body'] as String,
        createdAt: DateTime.parse(j['createdAt'] as String),
        senderName: j['senderName'] as String?,
      );
}

class ChatGroupMember {
  const ChatGroupMember({
    required this.id,
    this.firstName,
    this.lastName,
    this.profilePhotoUrl,
    this.businessName,
    this.role,
    this.joinedAt,
  });

  final String id;
  final String? firstName;
  final String? lastName;
  final String? profilePhotoUrl;
  final String? businessName;
  final String? role;
  final DateTime? joinedAt;

  String get displayName {
    final joined = [firstName, lastName]
        .whereType<String>()
        .where((s) => s.isNotEmpty)
        .join(' ')
        .trim();
    return joined.isEmpty ? 'Member' : joined;
  }

  factory ChatGroupMember.fromJson(Map<String, dynamic> j) => ChatGroupMember(
        id: j['id'] as String,
        firstName: j['firstName'] as String?,
        lastName: j['lastName'] as String?,
        profilePhotoUrl: j['profilePhotoUrl'] as String?,
        businessName: j['businessName'] as String?,
        role: j['role'] as String?,
        joinedAt: j['joinedAt'] != null ? DateTime.tryParse(j['joinedAt'] as String) : null,
      );
}

class ChatGroupDetail {
  const ChatGroupDetail({
    required this.id,
    required this.name,
    required this.createdAt,
    required this.updatedAt,
    required this.lastMessageAt,
    required this.members,
    this.avatarUrl,
    this.description,
    this.disappearingDurationSeconds,
  });

  final String id;
  final String name;
  final String? avatarUrl;
  final String? description;
  final DateTime createdAt;
  final DateTime updatedAt;
  final DateTime lastMessageAt;
  final List<ChatGroupMember> members;
  /// Null = disabled. Positive int = seconds after which messages auto-delete.
  final int? disappearingDurationSeconds;

  factory ChatGroupDetail.fromJson(Map<String, dynamic> j) => ChatGroupDetail(
        id: j['id'] as String,
        name: j['name'] as String,
        avatarUrl: j['avatarUrl'] as String?,
        description: j['description'] as String?,
        createdAt: DateTime.parse(j['createdAt'] as String),
        updatedAt: DateTime.parse(j['updatedAt'] as String),
        lastMessageAt: DateTime.parse(j['lastMessageAt'] as String),
        members: ((j['members'] as List<dynamic>?) ?? const [])
            .cast<Map<String, dynamic>>()
            .map(ChatGroupMember.fromJson)
            .toList(),
        disappearingDurationSeconds: j['disappearingDurationSeconds'] as int?,
      );
}

/// Open-Graph / meta-tag preview scraped from the first URL in a message body.
class ChatGroupLinkPreview {
  const ChatGroupLinkPreview({
    required this.url,
    this.title,
    this.description,
    this.imageUrl,
    this.siteName,
  });
  final String url;
  final String? title;
  final String? description;
  final String? imageUrl;
  final String? siteName;

  factory ChatGroupLinkPreview.fromJson(Map<String, dynamic> j) => ChatGroupLinkPreview(
        url: j['url'] as String,
        title: j['title'] as String?,
        description: j['description'] as String?,
        imageUrl: j['imageUrl'] as String?,
        siteName: j['siteName'] as String?,
      );
}

class ChatGroupPollVoter {
  const ChatGroupPollVoter({required this.memberId, required this.name});
  final String memberId;
  final String name;

  factory ChatGroupPollVoter.fromJson(Map<String, dynamic> j) =>
      ChatGroupPollVoter(
        memberId: j['memberId'] as String,
        name: j['name'] as String? ?? 'Member',
      );
}

class ChatGroupPollOption {
  const ChatGroupPollOption({
    required this.id,
    required this.text,
    this.voters = const [],
  });
  final String id;
  final String text;
  final List<ChatGroupPollVoter> voters;

  factory ChatGroupPollOption.fromJson(Map<String, dynamic> j) =>
      ChatGroupPollOption(
        id: j['id'] as String,
        text: j['text'] as String,
        voters: ((j['voters'] as List<dynamic>?) ?? const [])
            .map((v) => ChatGroupPollVoter.fromJson(
                (v as Map<dynamic, dynamic>).cast<String, dynamic>()))
            .toList(),
      );
}

/// A poll on a message, with its current votes.
class ChatGroupPoll {
  const ChatGroupPoll({
    required this.question,
    required this.allowMultiple,
    required this.totalVoters,
    required this.options,
  });
  final String question;
  final bool allowMultiple;

  /// People who voted (not answers given).
  final int totalVoters;
  final List<ChatGroupPollOption> options;

  /// Ids of the options [memberId] chose.
  List<String> votesOf(String? memberId) => [
        for (final o in options)
          if (o.voters.any((v) => v.memberId == memberId)) o.id,
      ];

  factory ChatGroupPoll.fromJson(Map<String, dynamic> j) => ChatGroupPoll(
        question: j['question'] as String,
        allowMultiple: (j['allowMultiple'] as bool?) ?? true,
        totalVoters: (j['totalVoters'] as int?) ?? 0,
        options: (j['options'] as List<dynamic>)
            .map((o) => ChatGroupPollOption.fromJson(
                (o as Map<dynamic, dynamic>).cast<String, dynamic>()))
            .toList(),
      );
}

/// Compact preview of a message this one is replying to.
class ChatGroupReplyPreview {
  const ChatGroupReplyPreview({
    required this.id,
    required this.deletedForEveryone,
    this.body,
    this.mediaType,
    this.senderName,
  });
  final String id;
  final String? body;
  final String? mediaType;
  final String? senderName;
  final bool deletedForEveryone;

  factory ChatGroupReplyPreview.fromJson(Map<String, dynamic> j) => ChatGroupReplyPreview(
        id: j['id'] as String,
        body: j['body'] as String?,
        mediaType: j['mediaType'] as String?,
        senderName: j['senderName'] as String?,
        deletedForEveryone: (j['deletedForEveryone'] as bool?) ?? false,
      );
}

class ChatGroupReaction {
  const ChatGroupReaction({
    required this.emoji,
    required this.memberId,
    this.memberName,
    this.profilePhotoUrl,
  });
  final String emoji;
  final String memberId;
  /// Reactor's display name — null when the member was deleted OR when the
  /// payload comes from an older backend that didn't include it.
  final String? memberName;
  final String? profilePhotoUrl;
  factory ChatGroupReaction.fromJson(Map<String, dynamic> j) => ChatGroupReaction(
        emoji: j['emoji'] as String,
        memberId: j['memberId'] as String,
        memberName: j['memberName'] as String?,
        profilePhotoUrl: j['profilePhotoUrl'] as String?,
      );
}

class ChatGroupMessage {
  const ChatGroupMessage({
    required this.id,
    required this.groupId,
    required this.createdAt,
    required this.deletedForEveryone,
    required this.isSystem,
    this.senderMemberId,
    this.senderAdminId,
    this.body,
    this.mediaUrl,
    this.mediaType,
    this.replyToId,
    this.replyTo,
    this.editedAt,
    this.deletedAt,
    this.sender,
    this.reactions = const [],
    this.readByCount = 0,
    this.readByMemberIds = const [],
    this.mentionedMemberIds = const [],
    this.pinnedAt,
    this.forwardedFromMessageId,
    this.linkPreview,
    this.poll,
    this.location,
  });

  final String id;
  final String groupId;
  final String? senderMemberId;
  final String? senderAdminId;
  final String? body;
  final String? mediaUrl;
  final String? mediaType;
  final String? replyToId;
  final ChatGroupReplyPreview? replyTo;
  final bool isSystem;
  final DateTime createdAt;
  final DateTime? editedAt;
  final DateTime? deletedAt;
  final bool deletedForEveryone;
  final ChatGroupMember? sender;
  final List<ChatGroupReaction> reactions;
  final int readByCount;
  final List<String> readByMemberIds;
  final List<String> mentionedMemberIds;
  final DateTime? pinnedAt;
  final String? forwardedFromMessageId;
  final ChatGroupLinkPreview? linkPreview;
  final ChatGroupPoll? poll;
  final ChatLocation? location;

  bool get isDeleted => deletedForEveryone || deletedAt != null;
  bool get isPinned => pinnedAt != null;
  bool get isForwarded => forwardedFromMessageId != null;

  ChatGroupMessage copyWith({
    String? body,
    DateTime? editedAt,
    DateTime? deletedAt,
    bool? deletedForEveryone,
    List<ChatGroupReaction>? reactions,
    int? readByCount,
    List<String>? readByMemberIds,
    DateTime? pinnedAt,
    bool clearPinnedAt = false,
    ChatGroupLinkPreview? linkPreview,
    bool clearLinkPreview = false,
    ChatGroupPoll? poll,
    ChatLocation? location,
  }) {
    return ChatGroupMessage(
      id: id,
      groupId: groupId,
      senderMemberId: senderMemberId,
      senderAdminId: senderAdminId,
      body: body ?? this.body,
      mediaUrl: mediaUrl,
      mediaType: mediaType,
      replyToId: replyToId,
      replyTo: replyTo,
      isSystem: isSystem,
      createdAt: createdAt,
      editedAt: editedAt ?? this.editedAt,
      deletedAt: deletedAt ?? this.deletedAt,
      deletedForEveryone: deletedForEveryone ?? this.deletedForEveryone,
      sender: sender,
      reactions: reactions ?? this.reactions,
      readByCount: readByCount ?? this.readByCount,
      readByMemberIds: readByMemberIds ?? this.readByMemberIds,
      mentionedMemberIds: mentionedMemberIds,
      pinnedAt: clearPinnedAt ? null : (pinnedAt ?? this.pinnedAt),
      forwardedFromMessageId: forwardedFromMessageId,
      linkPreview: clearLinkPreview ? null : (linkPreview ?? this.linkPreview),
      poll: poll ?? this.poll,
      location: location ?? this.location,
    );
  }

  factory ChatGroupMessage.fromJson(Map<String, dynamic> j) => ChatGroupMessage(
        id: j['id'] as String,
        groupId: j['groupId'] as String,
        senderMemberId: j['senderMemberId'] as String?,
        senderAdminId: j['senderAdminId'] as String?,
        body: j['body'] as String?,
        mediaUrl: j['mediaUrl'] as String?,
        mediaType: j['mediaType'] as String?,
        replyToId: j['replyToId'] as String?,
        replyTo: j['replyTo'] != null
            ? ChatGroupReplyPreview.fromJson(j['replyTo'] as Map<String, dynamic>)
            : null,
        isSystem: (j['isSystem'] as bool?) ?? false,
        createdAt: DateTime.parse(j['createdAt'] as String),
        editedAt: j['editedAt'] != null ? DateTime.tryParse(j['editedAt'] as String) : null,
        deletedAt: j['deletedAt'] != null ? DateTime.tryParse(j['deletedAt'] as String) : null,
        deletedForEveryone: (j['deletedForEveryone'] as bool?) ?? false,
        sender: j['sender'] != null
            ? ChatGroupMember.fromJson(j['sender'] as Map<String, dynamic>)
            : null,
        reactions: ((j['reactions'] as List<dynamic>?) ?? const [])
            .cast<Map<String, dynamic>>()
            .map(ChatGroupReaction.fromJson)
            .toList(),
        readByCount: (j['readByCount'] as int?) ?? 0,
        readByMemberIds: ((j['readByMemberIds'] as List<dynamic>?) ?? const [])
            .whereType<String>()
            .toList(),
        mentionedMemberIds: ((j['mentionedMemberIds'] as List<dynamic>?) ?? const [])
            .whereType<String>()
            .toList(),
        pinnedAt: j['pinnedAt'] != null
            ? DateTime.tryParse(j['pinnedAt'] as String)
            : null,
        forwardedFromMessageId: j['forwardedFromMessageId'] as String?,
        linkPreview: j['linkPreview'] != null
            ? ChatGroupLinkPreview.fromJson(j['linkPreview'] as Map<String, dynamic>)
            : null,
        poll: j['poll'] != null
            ? ChatGroupPoll.fromJson(
                (j['poll'] as Map<dynamic, dynamic>).cast<String, dynamic>())
            : null,
        location: ChatLocation.maybe(j['location']),
      );
}

/// Read receipt detail returned by GET /api/chat-groups/:id/messages/:messageId/info.
class MessageReadInfo {
  const MessageReadInfo({
    required this.memberId,
    required this.name,
    required this.readAt,
    this.profilePhotoUrl,
  });
  final String memberId;
  final String name;
  final String? profilePhotoUrl;
  final DateTime readAt;

  factory MessageReadInfo.fromJson(Map<String, dynamic> j) => MessageReadInfo(
        memberId: j['memberId'] as String,
        name: j['name'] as String? ?? 'Member',
        profilePhotoUrl: j['profilePhotoUrl'] as String?,
        readAt: DateTime.parse(j['readAt'] as String),
      );
}

/// A starred message returned by GET /api/chat-groups/starred.
/// Wraps a [ChatGroupMessage] with the parent group's name for display.
class StarredMessage {
  const StarredMessage({
    required this.message,
    required this.groupName,
  });
  final ChatGroupMessage message;
  final String groupName;

  factory StarredMessage.fromJson(Map<String, dynamic> j) {
    // Backend may nest the message under `message` or return flat + `group`.
    final msgMap = (j['message'] as Map<String, dynamic>?) ?? j;
    final groupMap = j['group'] as Map<String, dynamic>?;
    return StarredMessage(
      message: ChatGroupMessage.fromJson(msgMap),
      groupName: (groupMap?['name'] as String?) ??
          (j['groupName'] as String?) ??
          'Group',
    );
  }
}

/// A single media attachment returned by GET /api/chat-groups/:id/media.
class ChatGroupMediaItem {
  const ChatGroupMediaItem({
    required this.id,
    required this.mediaUrl,
    required this.mediaType,
    required this.createdAt,
    this.senderMemberId,
  });

  final String id;
  final String mediaUrl;
  final String mediaType;
  final DateTime createdAt;
  final String? senderMemberId;

  factory ChatGroupMediaItem.fromJson(Map<String, dynamic> j) =>
      ChatGroupMediaItem(
        id: j['id'] as String,
        mediaUrl: j['mediaUrl'] as String,
        mediaType: j['mediaType'] as String,
        createdAt: DateTime.parse(j['createdAt'] as String),
        senderMemberId: j['senderMemberId'] as String?,
      );
}

class ChatGroupPresence {
  const ChatGroupPresence({
    required this.memberId,
    required this.online,
    this.lastSeenAt,
  });
  final String memberId;
  final bool online;
  final DateTime? lastSeenAt;
  factory ChatGroupPresence.fromJson(Map<String, dynamic> j) => ChatGroupPresence(
        memberId: j['memberId'] as String,
        online: (j['online'] as bool?) ?? false,
        lastSeenAt: j['lastSeenAt'] != null ? DateTime.tryParse(j['lastSeenAt'] as String) : null,
      );
}
