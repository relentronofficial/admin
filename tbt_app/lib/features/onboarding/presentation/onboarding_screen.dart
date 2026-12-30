import 'package:cached_network_image/cached_network_image.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:image_picker/image_picker.dart';
import 'package:just_audio/just_audio.dart';
import 'package:lottie/lottie.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../core/constants/routes.dart';
import '../../../core/exceptions/app_exception.dart';
import '../../../shared/api/upload_service.dart';
import '../../../shared/theme/tbt_theme.dart';
import '../../../shared/theme/theme_tokens.dart';
import '../../../shared/providers/me_provider.dart';
import '../../auth/providers/auth_provider.dart';
import '../domain/onboarding_meeting.dart';
import '../domain/onboarding_state.dart';
import '../providers/onboarding_provider.dart';
import 'onboarding_video.dart';
import '../../courses/providers/courses_provider.dart';
import '../../courses/data/courses_service.dart' show PsychometricQuestion, coursesServiceProvider;

// ── Design tokens ─────────────────────────────────────────────────────────────

const _kBg = Color(0xFF080808);
const _kCard = Color(0xFF141414);
const _kSurface = Color(0xFF1C1C1C);
const _kBorder = Color(0xFF2A2A2A);
const _kAccent = Color(0xFFDC2626);
const _kGreen = Color(0xFF22C55E);
const _kAmber = Color(0xFFF59E0B);
const _kText = Color(0xFFF0F0F0);
const _kMuted = Color(0xFF808080);

// Support WhatsApp — update this number in production
const _kSupportWhatsAppUrl = 'https://wa.me/919000000000';

// ── Wizard step label helpers ─────────────────────────────────────────────────

String _contentStepLabel(int index) {
  return 'Step ${index + 1}';
}

const _requiredFields = ['firstName', 'businessName', 'productServiceType', 'city', 'state'];

const _documentTypes = [
  ('business_proof', 'Business Proof'),
  ('gst_certificate', 'GST Certificate'),
  ('id_proof', 'ID Proof'),
  ('other', 'Other'),
];

// ── Entry point ───────────────────────────────────────────────────────────────

class OnboardingScreen extends ConsumerWidget {
  const OnboardingScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final stateAsync = ref.watch(onboardingStateProvider);
    return Scaffold(
      backgroundColor: _kBg,
      body: stateAsync.when(
        loading: () => const Center(child: CircularProgressIndicator(color: _kAccent)),
        error: (_, __) => Center(
          child: Text('Something went wrong. Please try again.',
              style: TextStyle(color: _kMuted)),
        ),
        data: (state) {
          if (state.verificationStatus == 'under_review') {
            return _PendingReviewView(submittedAt: state.onboardingSubmittedAt);
          }
          if (state.verificationStatus == 'verified' || state.onboardingCompleted) {
            return const _VerifiedView();
          }
          if (state.verificationStatus == 'rejected') {
            return _RejectedView(note: state.onboardingReviewNote);
          }
          return _OnboardingWizard(state: state);
        },
      ),
    );
  }
}

// ── Terminal states ────────────────────────────────────────────────────────────

class _PendingReviewView extends ConsumerWidget {
  const _PendingReviewView({this.submittedAt});
  final String? submittedAt;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final meetingsAsync = ref.watch(onboardingMeetingsProvider);
    final meeting = meetingsAsync.valueOrNull?.where((m) => m.isJoinable).firstOrNull;

    return Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(32),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            _iconBox(Icons.hourglass_top_rounded, _kAmber),
            const SizedBox(height: 20),
            Text('Application Submitted',
                style: TextStyle(fontSize: 20, fontWeight: FontWeight.w700, color: context.tokens.textPrimary)),
            const SizedBox(height: 8),
            if (submittedAt != null)
              Text(
                'Submitted ${_formatRelativeDate(submittedAt!)}',
                style: TextStyle(color: _kAmber, fontSize: 13, fontWeight: FontWeight.w600),
              ),
            const SizedBox(height: 12),
            Text(
              "Your onboarding has been submitted successfully and is waiting for admin approval. "
              "We'll notify you as soon as it's reviewed.",
              textAlign: TextAlign.center,
              style: TextStyle(color: context.tokens.textSecondary, height: 1.5),
            ),
            if (meeting != null) ...[
              const SizedBox(height: 24),
              _MeetingCard(meeting: meeting),
            ],
          ],
        ),
      ),
    );
  }
}

class _MeetingCard extends StatelessWidget {
  const _MeetingCard({required this.meeting});
  final OnboardingMeeting meeting;

  @override
  Widget build(BuildContext context) {
    final accent = context.tbt.accent;
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: accent.withValues(alpha: 0.08),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: accent.withValues(alpha: 0.25)),
      ),
      child: Row(
        children: [
          CircleAvatar(radius: 20, backgroundColor: accent.withValues(alpha: 0.15), child: Icon(Icons.videocam, color: accent)),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(meeting.title, style: TextStyle(fontWeight: FontWeight.w700, color: context.tokens.textPrimary)),
                const SizedBox(height: 2),
                Text(
                  meeting.status == 'live' ? 'Live now' : '${meeting.scheduledAt.toLocal()}'.split('.').first,
                  style: TextStyle(fontSize: 12, color: context.tokens.textSecondary),
                ),
                if (meeting.hostAdminName != null || meeting.participantCount != null) ...[
                  const SizedBox(height: 2),
                  Text(
                    [
                      if (meeting.hostAdminName != null) 'Host: ${meeting.hostAdminName}',
                      if (meeting.participantCount != null) '${meeting.participantCount} invited',
                    ].join(' · '),
                    style: TextStyle(fontSize: 11, color: context.tokens.textMuted),
                  ),
                ],
              ],
            ),
          ),
          ElevatedButton(
            onPressed: () => context.push(AppRoutes.onboardingMeetingPath(meeting.id)),
            style: ElevatedButton.styleFrom(backgroundColor: accent),
            child: Text(meeting.status == 'live' ? 'Join' : 'View'),
          ),
        ],
      ),
    );
  }
}

class _RejectedView extends ConsumerWidget {
  const _RejectedView({required this.note});
  final String? note;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return SafeArea(
      child: Center(
        child: Padding(
          padding: const EdgeInsets.all(40),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              _iconBox(Icons.close_rounded, _kAccent),
              const SizedBox(height: 24),
              const Text('Not Approved',
                  style: TextStyle(color: _kText, fontSize: 22, fontWeight: FontWeight.w800)),
              const SizedBox(height: 12),
              Text(
                note ?? 'Your application was not approved. Please contact support.',
                textAlign: TextAlign.center,
                style: const TextStyle(color: _kMuted, fontSize: 15, height: 1.55),
              ),
              const SizedBox(height: 32),
              SizedBox(
                width: double.infinity,
                height: 48,
                child: OutlinedButton.icon(
                  onPressed: () => launchUrl(
                    Uri.parse(_kSupportWhatsAppUrl),
                    mode: LaunchMode.externalApplication,
                  ),
                  icon: const Icon(Icons.chat_outlined, size: 18),
                  label: const Text('Contact Support'),
                  style: OutlinedButton.styleFrom(
                    foregroundColor: _kText,
                    side: const BorderSide(color: _kBorder),
                    shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(10)),
                  ),
                ),
              ),
              const SizedBox(height: 12),
              TextButton(
                onPressed: () async {
                  await ref.read(authNotifierProvider.notifier).logout();
                  if (context.mounted) context.go(AppRoutes.login);
                },
                child: const Text('Sign out',
                    style: TextStyle(color: _kMuted, fontSize: 14)),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _VerifiedView extends StatelessWidget {
  const _VerifiedView();

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      child: Center(
        child: Padding(
          padding: const EdgeInsets.all(40),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              _iconBox(Icons.check_circle_outline_rounded, _kGreen),
              const SizedBox(height: 24),
              const Text(
                "You're Verified!",
                style: TextStyle(
                  color: _kGreen,
                  fontSize: 24,
                  fontWeight: FontWeight.w800,
                ),
              ),
              const SizedBox(height: 12),
              const Text(
                'Your TBT account is active. You can now access all platform features.',
                textAlign: TextAlign.center,
                style: TextStyle(color: _kMuted, fontSize: 15, height: 1.55),
              ),
              const SizedBox(height: 32),
              SizedBox(
                width: double.infinity,
                height: 48,
                child: ElevatedButton(
                  onPressed: () => context.go(AppRoutes.dashboard),
                  style: ElevatedButton.styleFrom(
                    backgroundColor: _kGreen,
                    foregroundColor: Colors.white,
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(12),
                    ),
                    elevation: 0,
                  ),
                  child: const Text(
                    'GO TO DASHBOARD',
                    style: TextStyle(
                      fontFamily: 'Rajdhani',
                      fontSize: 15,
                      fontWeight: FontWeight.w700,
                      letterSpacing: 2,
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

Widget _iconBox(IconData icon, Color color) => Container(
      width: 80,
      height: 80,
      decoration: BoxDecoration(
        color: color.withOpacity(0.12),
        borderRadius: BorderRadius.circular(24),
      ),
      child: Icon(icon, color: color, size: 36),
    );

// ── Main wizard ───────────────────────────────────────────────────────────────

class _OnboardingWizard extends ConsumerStatefulWidget {
  const _OnboardingWizard({required this.state});
  final OnboardingWizardState state;

  @override
  ConsumerState<_OnboardingWizard> createState() => _OnboardingWizardState();
}

class _OnboardingWizardState extends ConsumerState<_OnboardingWizard> {
  final _pageController = PageController();
  int _page = 0;
  late Map<String, dynamic> _profile;
  String _documentType = _documentTypes.first.$1;
  bool _uploading = false;
  bool _uploadingPhoto = false;
  bool _deleting = false;
  bool _saving = false;
  bool _submitting = false;

  // Skills step state (1–10 sliders for 6 skill areas)
  final Map<String, int> _skills = {
    'businessFoundation': 5,
    'contentCreation': 5,
    'funnels': 5,
    'ads': 5,
    'sales': 5,
    'overallMarketing': 5,
  };

  // Steps whose video the member has watched. The server refuses the final
  // submit until every active step with a video is in this list.
  late final Set<String> _watched;
  bool _watchedSaved = true;

  // Psychometric step state
  Map<String, String> _psychoAnswers = {};
  bool _psychoSubmitting = false;

  @override
  void initState() {
    super.initState();
    // Strip read-only fields (phone, email) — the backend schema is .strict()
    // and rejects unknown keys to block field-injection attacks.
    _profile = Map<String, dynamic>.from(widget.state.profile)
      ..remove('phone')
      ..remove('email');
    // Split currentChallenges array into individual challenge fields for the UI.
    final challenges = _profile['currentChallenges'];
    if (challenges is List) {
      _profile['challenge1'] = challenges.isNotEmpty ? (challenges[0]?.toString() ?? '') : '';
      _profile['challenge2'] = challenges.length > 1 ? (challenges[1]?.toString() ?? '') : '';
      _profile['challenge3'] = challenges.length > 2 ? (challenges[2]?.toString() ?? '') : '';
      _profile.remove('currentChallenges');
    }
    final watched = _profile.remove('watchedVideoSteps');
    _watched = {
      if (watched is List)
        for (final k in watched) k.toString(),
    };
    // Ensure marketingChannels is always a mutable List<String>.
    final mc = _profile['marketingChannels'];
    _profile['marketingChannels'] = mc is List ? List<String>.from(mc) : <String>[];
  }

  @override
  void dispose() {
    _pageController.dispose();
    super.dispose();
  }

  Future<void> _markWatched(String stepKey) async {
    if (!_watched.add(stepKey)) return;
    setState(() => _watchedSaved = false);
    try {
      await _saveWatched();
    } catch (_) {
      // Sent again before the final submit.
    }
  }

  Future<void> _saveWatched() async {
    final sent = _watched.toList();
    await ref
        .read(onboardingRepositoryProvider)
        .saveProgress({'watchedVideoSteps': sent});
    // A second video may have finished while this was on its way.
    if (sent.length == _watched.length) _watchedSaved = true;
  }

  void _goTo(int p) {
    setState(() => _page = p);
    _pageController.animateToPage(
      p,
      duration: const Duration(milliseconds: 380),
      curve: Curves.easeInOutCubic,
    );
  }

  Future<void> _saveAndNext() async {
    final photoUrl = _profile['profilePhotoUrl'] as String?;
    if (photoUrl == null || photoUrl.trim().isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Please upload a photo')),
      );
      return;
    }
    setState(() => _saving = true);
    try {
      // Combine challenge fields into currentChallenges array and strip them.
      final toSave = Map<String, dynamic>.from(_profile)
        ..remove('phone')
        ..remove('email');
      final challenges = [
        (toSave.remove('challenge1') as String? ?? ''),
        (toSave.remove('challenge2') as String? ?? ''),
        (toSave.remove('challenge3') as String? ?? ''),
      ].where((c) => c.isNotEmpty).toList();
      toSave['currentChallenges'] = challenges;
      // Fields never filled in come back from the server as null; don't send them.
      toSave.removeWhere((_, v) => v == null);
      await ref.read(onboardingRepositoryProvider).saveProgress(toSave);
      _goTo(_page + 1);
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text("Couldn't save. Please try again.")),
        );
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _pickAndUploadDocument() async {
    final result = await FilePicker.platform.pickFiles(type: FileType.any);
    if (result == null || result.files.isEmpty) return;
    final file = result.files.single;
    final bytes = file.bytes;
    if (bytes == null) return;

    setState(() => _uploading = true);
    try {
      final repo = ref.read(onboardingRepositoryProvider);
      final ct = _guessContentType(file.name);
      final presigned = await repo.presignDocument(
        filename: file.name,
        contentType: ct,
        documentType: _documentType,
      );
      await ref
          .read(uploadServiceProvider)
          .uploadToR2(uploadUrl: presigned.uploadUrl, bytes: bytes, contentType: ct);
      await repo.registerDocument(
          documentType: _documentType, documentUrl: presigned.publicUrl);
      ref.invalidate(onboardingStateProvider);
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(const SnackBar(content: Text('Upload failed.')));
      }
    } finally {
      if (mounted) setState(() => _uploading = false);
    }
  }

  Future<void> _pickProfilePhoto() async {
    final picked = await ImagePicker().pickImage(
      source: ImageSource.gallery,
      imageQuality: 90,
    );
    if (picked == null) return;

    setState(() => _uploadingPhoto = true);
    try {
      final bytes = await picked.readAsBytes();
      final ct = UploadService.guessContentType(picked.name);
      final repo = ref.read(onboardingRepositoryProvider);
      final presigned = await repo.presignProfilePhoto(
        filename: picked.name,
        contentType: ct,
      );
      await ref.read(uploadServiceProvider).uploadToR2(
        uploadUrl: presigned.uploadUrl,
        bytes: bytes,
        contentType: ct,
      );
      setState(() => _profile['profilePhotoUrl'] = presigned.publicUrl);
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Photo upload failed. Please try again.')));
      }
    } finally {
      if (mounted) setState(() => _uploadingPhoto = false);
    }
  }

  Future<void> _deleteDocument(String id) async {
    setState(() => _deleting = true);
    try {
      await ref.read(onboardingRepositoryProvider).deleteDocument(id);
      ref.invalidate(onboardingStateProvider);
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Could not remove document.')));
      }
    } finally {
      if (mounted) setState(() => _deleting = false);
    }
  }

  Future<void> _submit() async {
    setState(() => _submitting = true);
    try {
      if (!_watchedSaved) await _saveWatched();
      await ref.read(onboardingRepositoryProvider).submit();
      ref.invalidate(onboardingStateProvider);
      ref.invalidate(meNotifierProvider);
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
              content: Text(e is AppException
                  ? e.message
                  : 'Please fill all required fields and upload at least one document.')),
        );
      }
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  Future<void> _submitPsychometricAndAdvance() async {
    setState(() => _psychoSubmitting = true);
    try {
      await ref.read(coursesServiceProvider).submitPsychometric(_psychoAnswers);
      ref.invalidate(psychometricResultProvider);
      _goTo(_page + 1);
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Could not submit assessment. Please try again.')),
        );
      }
    } finally {
      if (mounted) setState(() => _psychoSubmitting = false);
    }
  }

  List<String> get _missingFields =>
      _requiredFields
          // A member who said at sign-up they have no business yet has no name to give.
          .where((f) => !(f == 'businessName' && _profile['hasBusiness'] == false))
          .where((f) => (_profile[f] ?? '').toString().isEmpty)
          .toList();

  @override
  Widget build(BuildContext context) {
    final contentAsync = ref.watch(onboardingContentProvider);
    final content = contentAsync.valueOrNull ?? const <OnboardingContentStep>[];

    // Only include content steps that are explicitly active (null → treat as active
    // for backwards compat with backends that don't return the isActive field).
    final activeContent = content.where((c) => c.isActive != false).toList();

    final unwatched = unwatchedVideoSteps(activeContent, _watched);
    final ready = _missingFields.isEmpty &&
        widget.state.documents.isNotEmpty &&
        unwatched.isEmpty;

    // Dynamic indices — depend on how many admin content steps are active.
    final profileIdx = 1 + activeContent.length;   // welcome + N content steps
    final skillsIdx  = profileIdx + 1;             // skills rating step
    final docsIdx    = profileIdx + 2;             // document upload step
    final psychoIdx  = profileIdx + 3;             // psychometric assessment step
    final reviewIdx  = profileIdx + 4;             // review & submit step
    final totalPages = reviewIdx + 1;

    // Show skeleton while content is loading and the user is already on a
    // content-step page (rare but possible if content fetch is slow).
    final onContentStep = _page >= 1 && _page < profileIdx;
    if (contentAsync.isLoading && onContentStep) {
      return const _ContentStepSkeleton();
    }

    final pages = <Widget>[
      const _WelcomeStep(),
      ...activeContent.asMap().entries.map(
        (e) => _ContentStep(
          content: e.value,
          stepLabel: _contentStepLabel(e.key),
          watched: _watched.contains(e.value.stepKey),
          onWatched: () => _markWatched(e.value.stepKey),
        ),
      ),
      _ProfileStep(
        profile: _profile,
        onChanged: (k, v) => setState(() => _profile[k] = v),
        onPickPhoto: _pickProfilePhoto,
        uploadingPhoto: _uploadingPhoto,
        onToggleMarketingChannel: (channel) {
          setState(() {
            final mc = (_profile['marketingChannels'] as List<String>? ?? []);
            _profile['marketingChannels'] = mc.contains(channel)
                ? mc.where((c) => c != channel).toList()
                : [...mc, channel];
          });
        },
      ),
      _SkillsStep(
        skills: _skills,
        onChanged: (k, v) => setState(() => _skills[k] = v),
      ),
      _DocumentsStep(
        documentType: _documentType,
        onTypeChanged: (v) => setState(() => _documentType = v),
        uploading: _uploading,
        onPick: _pickAndUploadDocument,
        documents: widget.state.documents,
        onDelete: _deleteDocument,
        deleting: _deleting,
      ),
      _PsychometricWizardStep(
        answers: _psychoAnswers,
        onAnswerChanged: (qId, optId) => setState(() => _psychoAnswers[qId] = optId),
      ),
      _ReviewStep(
        profile: _profile,
        documentCount: widget.state.documents.length,
        missingFields: _missingFields,
        unwatchedVideos: [for (final c in unwatched) c.title],
        ready: ready,
      ),
    ];

    VoidCallback? onNext;
    if (_page == profileIdx) {
      onNext = _saving ? null : _saveAndNext;
    } else if (_page == skillsIdx) {
      onNext = () => _goTo(_page + 1);
    } else if (_page == docsIdx) {
      onNext = () => _goTo(_page + 1);
    } else if (_page == psychoIdx) {
      final psycAsync = ref.read(psychometricQuestionsProvider);
      final questions = psycAsync.valueOrNull ?? <PsychometricQuestion>[];
      final allAnswered = questions.isEmpty || questions.every((q) => _psychoAnswers.containsKey(q.id));
      onNext = allAnswered && !_psychoSubmitting ? _submitPsychometricAndAdvance : null;
    } else if (_page == reviewIdx) {
      onNext = (ready && !_submitting) ? _submit : null;
    } else if (onContentStep && unwatched.contains(activeContent[_page - 1])) {
      onNext = null;
    } else {
      onNext = () => _goTo(_page + 1);
    }

    String nextLabel;
    if (_page == 0) {
      nextLabel = 'Get Started';
    } else if (_page == profileIdx) {
      nextLabel = _saving ? 'Saving…' : 'Continue';
    } else if (_page == psychoIdx) {
      nextLabel = _psychoSubmitting ? 'Submitting…' : 'Submit Assessment';
    } else if (_page == reviewIdx) {
      nextLabel = _submitting ? 'Submitting…' : 'Submit Application';
    } else {
      nextLabel = 'Continue';
    }

    return SafeArea(
      child: Column(
        children: [
          if (widget.state.verificationStatus == 'changes_requested')
            _ChangesBanner(note: widget.state.onboardingReviewNote),
          Expanded(
            child: PageView(
              controller: _pageController,
              physics: const NeverScrollableScrollPhysics(),
              children: pages,
            ),
          ),
          _BottomNav(
            currentPage: _page,
            total: totalPages,
            onBack: _page > 0 ? () => _goTo(_page - 1) : null,
            onNext: onNext,
            nextLabel: nextLabel,
          ),
        ],
      ),
    );
  }
}

// ── Step 1: Welcome ────────────────────────────────────────────────────────────

class _WelcomeStep extends StatefulWidget {
  const _WelcomeStep();

  @override
  State<_WelcomeStep> createState() => _WelcomeStepState();
}

class _WelcomeStepState extends State<_WelcomeStep>
    with SingleTickerProviderStateMixin {
  late final AnimationController _pulse;

  @override
  void initState() {
    super.initState();
    _pulse = AnimationController(
      vsync: this,
      duration: const Duration(seconds: 2),
    )..repeat();
  }

  @override
  void dispose() {
    _pulse.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(builder: (context, constraints) {
      final heroH = constraints.maxHeight * 0.50;
      return Column(
        children: [
          // Hero zone — animated TBT mark with pulse rings
          SizedBox(
            height: heroH,
            child: Stack(
              alignment: Alignment.center,
              children: [
                Container(
                  decoration: BoxDecoration(
                    gradient: RadialGradient(
                      colors: [_kAccent.withOpacity(0.18), _kBg],
                    ),
                  ),
                ),
                AnimatedBuilder(
                  animation: _pulse,
                  builder: (_, __) => CustomPaint(
                    size: Size(constraints.maxWidth, heroH),
                    painter: _PulsePainter(_pulse.value),
                  ),
                ),
                Container(
                  width: 92,
                  height: 92,
                  decoration: BoxDecoration(
                    color: _kAccent,
                    borderRadius: BorderRadius.circular(26),
                    boxShadow: [
                      BoxShadow(
                        color: _kAccent.withOpacity(0.45),
                        blurRadius: 28,
                        spreadRadius: 0,
                      ),
                    ],
                  ),
                  child: const Center(
                    child: Text(
                      'TBT',
                      style: TextStyle(
                        color: Colors.white,
                        fontSize: 28,
                        fontWeight: FontWeight.w900,
                        letterSpacing: 2.5,
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),

          // Content zone
          Expanded(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(28, 24, 28, 8),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text(
                    'Welcome to\nTamil Business Tribe',
                    style: TextStyle(
                      color: _kText,
                      fontSize: 28,
                      fontWeight: FontWeight.w800,
                      height: 1.2,
                    ),
                  ),
                  const SizedBox(height: 14),
                  const Text(
                    'Set up your profile in 5 minutes. Answer a few questions about your business and upload a document to get started.',
                    style: TextStyle(color: _kMuted, fontSize: 15, height: 1.6),
                  ),
                  const SizedBox(height: 24),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: const [
                      _Pill(icon: Icons.business_center_outlined, label: 'Business Profile'),
                      _Pill(icon: Icons.verified_outlined, label: 'Verification'),
                      _Pill(icon: Icons.school_outlined, label: 'Learning Access'),
                    ],
                  ),
                ],
              ),
            ),
          ),
        ],
      );
    });
  }
}

class _Pill extends StatelessWidget {
  const _Pill({required this.icon, required this.label});
  final IconData icon;
  final String label;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      decoration: BoxDecoration(
        color: _kSurface,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: _kBorder),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, color: _kAccent, size: 14),
          const SizedBox(width: 6),
          Text(label,
              style: const TextStyle(
                  color: _kText, fontSize: 12, fontWeight: FontWeight.w600)),
        ],
      ),
    );
  }
}

class _PulsePainter extends CustomPainter {
  const _PulsePainter(this.progress);
  final double progress;

  @override
  void paint(Canvas canvas, Size size) {
    final center = Offset(size.width / 2, size.height / 2);
    final paint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1;
    for (var i = 0; i < 3; i++) {
      final t = ((progress + i / 3) % 1.0);
      paint.color = _kAccent.withOpacity((1 - t) * 0.22);
      canvas.drawCircle(center, 50 + t * 130, paint);
    }
  }

  @override
  bool shouldRepaint(_PulsePainter old) => old.progress != progress;
}

// ── Step 2 / 5: Rich admin content (education / guided media) ─────────────────

class _ContentStep extends StatelessWidget {
  const _ContentStep({
    this.content,
    required this.stepLabel,
    required this.watched,
    required this.onWatched,
  });
  final OnboardingContentStep? content;
  final String stepLabel;
  final bool watched;
  final VoidCallback onWatched;

  @override
  Widget build(BuildContext context) {
    final c = content;
    final hasHero = c != null && (c.lottieUrl != null || c.imageUrl != null);

    return LayoutBuilder(builder: (context, constraints) {
      return Column(
        children: [
          if (hasHero)
            SizedBox(
              height: constraints.maxHeight * 0.42,
              child: _HeroZone(content: c),
            ),
          Expanded(
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(24, 24, 24, 8),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  // Step label chip
                  Container(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 12, vertical: 5),
                    decoration: BoxDecoration(
                      color: _kAccent.withOpacity(0.12),
                      borderRadius: BorderRadius.circular(20),
                    ),
                    child: Text(
                      stepLabel.toUpperCase(),
                      style: const TextStyle(
                        color: _kAccent,
                        fontSize: 11,
                        fontWeight: FontWeight.w800,
                        letterSpacing: 1.5,
                      ),
                    ),
                  ),
                  const SizedBox(height: 14),
                  Text(
                    c?.title ?? 'Getting Ready',
                    style: const TextStyle(
                      color: _kText,
                      fontSize: 22,
                      fontWeight: FontWeight.w700,
                      height: 1.3,
                    ),
                  ),
                  if (c?.textBody != null) ...[
                    const SizedBox(height: 14),
                    Text(c!.textBody!,
                        style: const TextStyle(
                            color: _kMuted, fontSize: 14, height: 1.75)),
                  ] else if (c == null)
                    const Padding(
                      padding: EdgeInsets.only(top: 14),
                      child: Text(
                        "We'll ask you for some business details and a document to verify your account. "
                        'Once submitted, our team reviews it and you\'ll be notified when approved.',
                        style: TextStyle(color: _kMuted, fontSize: 14, height: 1.75),
                      ),
                    ),
                  if (c != null && c.hasVideo) ...[
                    const SizedBox(height: 20),
                    OnboardingVideo(url: c.videoUrl!, onWatched: onWatched),
                    const SizedBox(height: 8),
                    Text(
                      watched
                          ? 'Video watched. You can continue.'
                          : 'Watch the video to continue.',
                      style: TextStyle(
                        color: watched ? _kGreen : _kMuted,
                        fontSize: 13,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ],
                  if (c?.audioUrl != null) ...[
                    const SizedBox(height: 16),
                    _InlineAudio(url: c!.audioUrl!),
                  ],
                  if (c?.quizData != null) _QuizWidget(quizData: c!.quizData!),
                  const SizedBox(height: 8),
                ],
              ),
            ),
          ),
        ],
      );
    });
  }
}

// ── Hero zone: Lottie → image → gradient fallback ─────────────────────────────

class _HeroZone extends StatelessWidget {
  const _HeroZone({required this.content});
  final OnboardingContentStep content;

  @override
  Widget build(BuildContext context) {
    Widget hero;
    if (content.lottieUrl != null) {
      hero = Lottie.network(
        content.lottieUrl!,
        fit: BoxFit.contain,
        errorBuilder: (_, __, ___) => _FallbackHero(),
      );
    } else if (content.imageUrl != null) {
      hero = CachedNetworkImage(
        imageUrl: content.imageUrl!,
        fit: BoxFit.cover,
        errorWidget: (_, __, ___) => _FallbackHero(),
        placeholder: (_, __) => Container(color: _kCard),
      );
    } else {
      hero = _FallbackHero();
    }

    return ClipRect(
      child: Stack(
        fit: StackFit.expand,
        children: [
          hero,
          Positioned(
            bottom: 0,
            left: 0,
            right: 0,
            height: 80,
            child: DecoratedBox(
              decoration: BoxDecoration(
                gradient: LinearGradient(
                  begin: Alignment.topCenter,
                  end: Alignment.bottomCenter,
                  colors: [Colors.transparent, _kBg],
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _FallbackHero extends StatelessWidget {
  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [_kAccent.withOpacity(0.15), _kCard],
        ),
      ),
      child: Center(
        child: Icon(Icons.business_center_rounded,
            color: _kAccent.withOpacity(0.35), size: 72),
      ),
    );
  }
}

// ── Step 3: Profile form (grouped) ────────────────────────────────────────────

class _ProfileStep extends StatelessWidget {
  const _ProfileStep({
    required this.profile,
    required this.onChanged,
    required this.onPickPhoto,
    required this.uploadingPhoto,
    required this.onToggleMarketingChannel,
  });
  final Map<String, dynamic> profile;
  final void Function(String key, dynamic value) onChanged;
  final VoidCallback onPickPhoto;
  final bool uploadingPhoto;
  final void Function(String channel) onToggleMarketingChannel;

  @override
  Widget build(BuildContext context) {
    final photoUrl = (profile['profilePhotoUrl'] as String?)?.isNotEmpty == true
        ? profile['profilePhotoUrl'] as String
        : null;
    final phone = (profile['phone'] as String?) ?? '';
    final email = (profile['email'] as String?) ?? '';

    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(20, 20, 20, 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // Avatar picker
          Center(
            child: Padding(
              padding: const EdgeInsets.only(bottom: 24),
              child: GestureDetector(
                onTap: uploadingPhoto ? null : onPickPhoto,
                child: Stack(
                  children: [
                    CircleAvatar(
                      radius: 44,
                      backgroundColor: _kSurface,
                      backgroundImage:
                          photoUrl != null ? NetworkImage(photoUrl) : null,
                      child: uploadingPhoto
                          ? const SizedBox(
                              width: 24,
                              height: 24,
                              child: CircularProgressIndicator(
                                  color: _kAccent, strokeWidth: 2),
                            )
                          : photoUrl == null
                              ? const Icon(Icons.person_outline_rounded,
                                  color: _kMuted, size: 38)
                              : null,
                    ),
                    Positioned(
                      bottom: 0,
                      right: 0,
                      child: Container(
                        decoration: const BoxDecoration(
                          color: _kAccent,
                          shape: BoxShape.circle,
                        ),
                        padding: const EdgeInsets.all(6),
                        child: const Icon(Icons.camera_alt_rounded,
                            color: Colors.white, size: 14),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),

          // Personal Information
          _sectionHeader(Icons.person_outline_rounded, 'Personal Information'),
          const SizedBox(height: 14),
          if (phone.isNotEmpty) _readonlyField(phone, 'Phone'),
          if (email.isNotEmpty) _readonlyField(email, 'Email'),
          _field(profile, onChanged, 'firstName', 'First Name *'),
          _field(profile, onChanged, 'lastName', 'Last Name'),
          Row(children: [
            Expanded(child: _field(profile, onChanged, 'dob', 'Date of Birth (YYYY-MM-DD)')),
            const SizedBox(width: 12),
            Expanded(child: _dropdown(
              profile: profile,
              onChanged: onChanged,
              key: 'gender',
              label: 'Gender',
              options: const ['male', 'female', 'other', 'prefer_not_to_say'],
              displayLabels: const ['Male', 'Female', 'Other', 'Prefer not to say'],
            )),
          ]),
          Row(children: [
            Expanded(child: _field(profile, onChanged, 'city', 'City *')),
            const SizedBox(width: 12),
            Expanded(child: _field(profile, onChanged, 'state', 'State *')),
            const SizedBox(width: 12),
            Expanded(child: _field(profile, onChanged, 'pincode', 'Pincode')),
          ]),

          const SizedBox(height: 22),

          // Business Details
          _sectionHeader(Icons.business_outlined, 'Business Details'),
          const SizedBox(height: 14),
          Row(children: [
            Expanded(child: _field(profile, onChanged, 'businessName', 'Business Name *')),
            const SizedBox(width: 12),
            Expanded(child: _field(profile, onChanged, 'businessEstablishedOn', 'Established On (YYYY-MM-DD)')),
          ]),
          _dropdown(
            profile: profile,
            onChanged: onChanged,
            key: 'productServiceType',
            label: 'Business Type *',
            options: const ['Product-based', 'Service-based', 'Coaching'],
          ),
          Row(children: [
            Expanded(child: _field(profile, onChanged, 'businessStartedFrom', 'Business Started From')),
            const SizedBox(width: 12),
            Expanded(child: _field(profile, onChanged, 'teamSize', 'Total Team Members')),
          ]),
          _sessionModeToggle(profile, onChanged),

          const SizedBox(height: 22),

          // Social & Online Presence
          _sectionHeader(Icons.language_outlined, 'Social & Online Presence'),
          const SizedBox(height: 14),
          _field(profile, onChanged, 'instagramLink', 'Instagram Link'),
          Row(children: [
            Expanded(child: _field(profile, onChanged, 'instagramStats', 'Instagram Posts & Followers')),
            const SizedBox(width: 12),
            Expanded(child: _field(profile, onChanged, 'facebookStats', 'Facebook Posts & Followers')),
          ]),
          _field(profile, onChanged, 'websiteUrl', 'Website Link'),

          const SizedBox(height: 22),

          // Financial & Goals
          _sectionHeader(Icons.trending_up_outlined, 'Financial & Goals'),
          const SizedBox(height: 14),
          Row(children: [
            Expanded(child: _dropdown(
              profile: profile,
              onChanged: onChanged,
              key: 'annualTurnover',
              label: 'Revenue Until Now',
              options: const ['No Revenue', 'Under 1 Lakh', 'Under 5 Lakhs', 'Under 10L', '10L - 25L', '25L - 50L', '50L - 1Cr', '1Cr - 5Cr', '5Cr+'],
            )),
            const SizedBox(width: 12),
            Expanded(child: _field(profile, onChanged, 'revenueGoalAfterTbt', 'Revenue Goal After TBT')),
          ]),
          _field(profile, onChanged, 'goalAfter90Days', 'Learning Goals'),
          _field(profile, onChanged, 'gstNumber', 'GST Number'),

          const SizedBox(height: 22),

          // Marketing
          _sectionHeader(Icons.campaign_outlined, 'Marketing Channels'),
          const SizedBox(height: 14),
          _marketingChannelChips(profile, onToggleMarketingChannel),
          _field(profile, onChanged, 'marketingChannelName', 'Name of Marketing Channel'),
          _field(profile, onChanged, 'domainHostingDetails', 'Domain & Hosting Details'),
          _multilineField(profile, onChanged, 'businessAddress', 'Business Address'),

          const SizedBox(height: 22),

          // Key Challenges
          _sectionHeader(Icons.flag_outlined, 'Key Challenges'),
          const SizedBox(height: 14),
          _field(profile, onChanged, 'challenge1', 'Challenge 1 (Primary obstacle)'),
          _field(profile, onChanged, 'challenge2', 'Challenge 2 (Secondary concern)'),
          _field(profile, onChanged, 'challenge3', 'Challenge 3 (Other support needed)'),

          const SizedBox(height: 22),

          // Support & Operations
          _sectionHeader(Icons.support_agent_outlined, 'Support & Operations'),
          const SizedBox(height: 14),
          _toggleWithDetail(
            profile: profile,
            onChanged: onChanged,
            key: 'hasMarketingTeam',
            label: 'Social Media Handling — In-house?',
            detailKey: 'marketingTeamDetails',
            detailHint: 'Describe your team or agency',
          ),
          _toggleWithDetail(
            profile: profile,
            onChanged: onChanged,
            key: 'hasVideoEditing',
            label: 'Video Editing — In-house?',
            detailKey: 'videoEditingDetails',
            detailHint: 'In-house, outsourced, or tools used',
          ),

          const SizedBox(height: 8),
        ],
      ),
    );
  }
}

Widget _sectionHeader(IconData icon, String label) {
  return Row(children: [
    Container(
      width: 34,
      height: 34,
      decoration: BoxDecoration(
        color: _kAccent.withOpacity(0.12),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Icon(icon, color: _kAccent, size: 17),
    ),
    const SizedBox(width: 10),
    Text(label,
        style: const TextStyle(
            color: _kText, fontSize: 15, fontWeight: FontWeight.w700)),
  ]);
}

Widget _field(
  Map<String, dynamic> profile,
  void Function(String, dynamic) onChanged,
  String key,
  String label,
) {
  return Padding(
    padding: const EdgeInsets.only(bottom: 14),
    child: TextFormField(
      initialValue: (profile[key] ?? '').toString(),
      style: const TextStyle(color: _kText, fontSize: 15),
      onChanged: (v) => onChanged(key, v),
      decoration: InputDecoration(
        labelText: label,
        labelStyle: const TextStyle(color: _kMuted, fontSize: 13),
        filled: true,
        fillColor: _kSurface,
        contentPadding:
            const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
        border:
            OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: _kBorder)),
        enabledBorder:
            OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: _kBorder)),
        focusedBorder:
            OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: _kAccent)),
      ),
    ),
  );
}

Widget _multilineField(
  Map<String, dynamic> profile,
  void Function(String, dynamic) onChanged,
  String key,
  String label,
) {
  return Padding(
    padding: const EdgeInsets.only(bottom: 14),
    child: TextFormField(
      initialValue: (profile[key] ?? '').toString(),
      style: const TextStyle(color: _kText, fontSize: 15),
      maxLines: 3,
      onChanged: (v) => onChanged(key, v),
      decoration: InputDecoration(
        labelText: label,
        labelStyle: const TextStyle(color: _kMuted, fontSize: 13),
        filled: true,
        fillColor: _kSurface,
        contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
        border: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: _kBorder)),
        enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: _kBorder)),
        focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: _kAccent)),
      ),
    ),
  );
}

const _kMarketingChannels = ['SEO', 'Paid Ads', 'Social Media', 'Email', 'Referral', 'Offline', 'None'];

Widget _marketingChannelChips(
  Map<String, dynamic> profile,
  void Function(String channel) onToggle,
) {
  final selected = List<String>.from(profile['marketingChannels'] as List? ?? []);
  return Padding(
    padding: const EdgeInsets.only(bottom: 14),
    child: Wrap(
      spacing: 8,
      runSpacing: 8,
      children: _kMarketingChannels.map((ch) {
        final active = selected.contains(ch);
        return GestureDetector(
          onTap: () => onToggle(ch),
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
            decoration: BoxDecoration(
              color: active ? _kAccent : _kSurface,
              borderRadius: BorderRadius.circular(20),
              border: Border.all(color: active ? _kAccent : _kBorder),
            ),
            child: Text(
              ch,
              style: TextStyle(
                color: active ? Colors.white : _kMuted,
                fontSize: 13,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        );
      }).toList(),
    ),
  );
}

Widget _toggleWithDetail({
  required Map<String, dynamic> profile,
  required void Function(String, dynamic) onChanged,
  required String key,
  required String label,
  required String detailKey,
  required String detailHint,
}) {
  final isOn = profile[key] == true;
  return Padding(
    padding: const EdgeInsets.only(bottom: 14),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        GestureDetector(
          onTap: () => onChanged(key, !isOn),
          child: Row(
            children: [
              Text(label, style: const TextStyle(color: _kMuted, fontSize: 13)),
              const Spacer(),
              Container(
                width: 44,
                height: 24,
                decoration: BoxDecoration(
                  color: isOn ? _kAccent : const Color(0xFF444444),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: AnimatedAlign(
                  duration: const Duration(milliseconds: 200),
                  alignment: isOn ? Alignment.centerRight : Alignment.centerLeft,
                  child: Container(
                    width: 18,
                    height: 18,
                    margin: const EdgeInsets.symmetric(horizontal: 3),
                    decoration: const BoxDecoration(color: Colors.white, shape: BoxShape.circle),
                  ),
                ),
              ),
            ],
          ),
        ),
        if (isOn) ...[
          const SizedBox(height: 8),
          TextFormField(
            initialValue: (profile[detailKey] ?? '').toString(),
            style: const TextStyle(color: _kText, fontSize: 14),
            onChanged: (v) => onChanged(detailKey, v),
            decoration: InputDecoration(
              hintText: detailHint,
              hintStyle: const TextStyle(color: _kMuted, fontSize: 13),
              filled: true,
              fillColor: _kSurface,
              contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
              border: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: _kBorder)),
              enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: _kBorder)),
              focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: _kAccent)),
            ),
          ),
        ],
      ],
    ),
  );
}

Widget _readonlyField(String value, String label) => Padding(
      padding: const EdgeInsets.only(bottom: 14),
      child: InputDecorator(
        decoration: InputDecoration(
          labelText: label,
          labelStyle: const TextStyle(color: _kMuted, fontSize: 13),
          filled: true,
          fillColor: const Color(0xFF101010),
          contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
          border: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: _kBorder)),
          enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: _kBorder)),
        ),
        child: Text(value, style: const TextStyle(color: Color(0xFF606060), fontSize: 15)),
      ),
    );

Widget _dropdown({
  required Map<String, dynamic> profile,
  required void Function(String, dynamic) onChanged,
  required String key,
  required String label,
  required List<String> options,
  List<String>? displayLabels,
}) {
  final raw = (profile[key] as String?) ?? '';
  final value = options.contains(raw) ? raw : null;
  return Padding(
    padding: const EdgeInsets.only(bottom: 14),
    child: DropdownButtonFormField<String>(
      value: value,
      decoration: InputDecoration(
        labelText: label,
        labelStyle: const TextStyle(color: _kMuted, fontSize: 13),
        filled: true,
        fillColor: _kSurface,
        contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
        border: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: _kBorder)),
        enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: _kBorder)),
        focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: _kAccent)),
      ),
      dropdownColor: _kCard,
      style: const TextStyle(color: _kText, fontSize: 15),
      hint: const Text('Select…', style: TextStyle(color: _kMuted, fontSize: 15)),
      items: options.asMap().entries.map((e) => DropdownMenuItem(
        value: e.value,
        child: Text(displayLabels != null ? displayLabels[e.key] : e.value),
      )).toList(),
      onChanged: (v) { if (v != null) onChanged(key, v); },
    ),
  );
}

Widget _sessionModeToggle(Map<String, dynamic> profile, void Function(String, dynamic) onChanged) {
  const modes = ['offline', 'online', 'both'];
  const labels = ['Offline', 'Online', 'Both'];
  final current = (profile['preferredSessionMode'] as String?) ?? '';
  return Padding(
    padding: const EdgeInsets.only(bottom: 14),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Text('Preferred Session Mode', style: TextStyle(color: _kMuted, fontSize: 13)),
        const SizedBox(height: 8),
        Row(
          children: List.generate(modes.length, (i) {
            final selected = current == modes[i];
            return Expanded(
              child: Padding(
                padding: EdgeInsets.only(right: i < modes.length - 1 ? 8 : 0),
                child: GestureDetector(
                  onTap: () => onChanged('preferredSessionMode', modes[i]),
                  child: Container(
                    height: 44,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: selected ? _kAccent : _kSurface,
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: selected ? _kAccent : _kBorder),
                    ),
                    child: Text(
                      labels[i],
                      style: TextStyle(
                        color: selected ? Colors.white : _kMuted,
                        fontSize: 14,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                ),
              ),
            );
          }),
        ),
      ],
    ),
  );
}

// ── Step 4: Document upload ────────────────────────────────────────────────────

class _DocumentsStep extends StatelessWidget {
  const _DocumentsStep({
    required this.documentType,
    required this.onTypeChanged,
    required this.uploading,
    required this.onPick,
    required this.documents,
    required this.onDelete,
    required this.deleting,
  });
  final String documentType;
  final void Function(String) onTypeChanged;
  final bool uploading;
  final VoidCallback onPick;
  final List<OnboardingDocument> documents;
  final Future<void> Function(String docId) onDelete;
  final bool deleting;

  @override
  Widget build(BuildContext context) {
    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(20, 20, 20, 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          _sectionHeader(Icons.upload_file_outlined, 'Upload Documents'),
          const SizedBox(height: 8),
          const Text(
            'Upload at least one document to verify your business.',
            style: TextStyle(color: _kMuted, fontSize: 13, height: 1.5),
          ),
          const SizedBox(height: 20),

          // Document type dropdown
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
            decoration: BoxDecoration(
              color: _kSurface,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: _kBorder),
            ),
            child: DropdownButtonHideUnderline(
              child: DropdownButton<String>(
                value: documentType,
                isExpanded: true,
                dropdownColor: _kCard,
                style: const TextStyle(color: _kText, fontSize: 14),
                items: _documentTypes
                    .map((d) => DropdownMenuItem(value: d.$1, child: Text(d.$2)))
                    .toList(),
                onChanged: (v) {
                  if (v != null) onTypeChanged(v);
                },
              ),
            ),
          ),
          const SizedBox(height: 12),

          // Upload drop zone
          GestureDetector(
            onTap: uploading ? null : onPick,
            child: Container(
              width: double.infinity,
              padding: const EdgeInsets.symmetric(vertical: 32),
              decoration: BoxDecoration(
                color: _kSurface,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(
                  color: uploading ? _kAccent.withOpacity(0.4) : _kBorder,
                ),
              ),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  uploading
                      ? const CircularProgressIndicator(
                          color: _kAccent, strokeWidth: 2)
                      : Icon(Icons.cloud_upload_outlined,
                          color: _kAccent.withOpacity(0.75), size: 38),
                  const SizedBox(height: 12),
                  Text(
                    uploading ? 'Uploading…' : 'Tap to choose file',
                    style: TextStyle(
                      color: uploading ? _kAccent : _kMuted,
                      fontSize: 14,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  if (!uploading)
                    const Padding(
                      padding: EdgeInsets.only(top: 4),
                      child: Text('PDF, image, or any document',
                          style: TextStyle(color: Color(0xFF555555), fontSize: 12)),
                    ),
                ],
              ),
            ),
          ),

          // Uploaded document list
          if (documents.isNotEmpty) ...[
            const SizedBox(height: 22),
            Text('Uploaded (${documents.length})',
                style: const TextStyle(
                    color: _kMuted, fontSize: 13, fontWeight: FontWeight.w600)),
            const SizedBox(height: 10),
            ...documents.map((d) => Container(
                  margin: const EdgeInsets.only(bottom: 8),
                  padding:
                      const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                  decoration: BoxDecoration(
                    color: _kCard,
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: _kBorder),
                  ),
                  child: Row(children: [
                    const Icon(Icons.insert_drive_file_outlined,
                        color: _kAccent, size: 18),
                    const SizedBox(width: 10),
                    Expanded(
                        child: Text(d.documentType,
                            style: const TextStyle(
                                color: _kText,
                                fontSize: 13,
                                fontWeight: FontWeight.w500))),
                    Container(
                      padding: const EdgeInsets.symmetric(
                          horizontal: 8, vertical: 3),
                      decoration: BoxDecoration(
                        color: _kGreen.withOpacity(0.12),
                        borderRadius: BorderRadius.circular(8),
                      ),
                      child: Text(d.status,
                          style: const TextStyle(
                              color: _kGreen,
                              fontSize: 11,
                              fontWeight: FontWeight.w700)),
                    ),
                    if (d.status != 'verified') ...[
                      const SizedBox(width: 6),
                      GestureDetector(
                        onTap: deleting ? null : () => onDelete(d.id),
                        child: Icon(
                          Icons.delete_outline_rounded,
                          color: deleting ? _kBorder : _kMuted,
                          size: 20,
                        ),
                      ),
                    ],
                  ]),
                )),
          ],
          const SizedBox(height: 8),
        ],
      ),
    );
  }
}

// ── Step 6: Review & Submit ───────────────────────────────────────────────────

class _ReviewStep extends StatelessWidget {
  const _ReviewStep({
    required this.profile,
    required this.documentCount,
    required this.missingFields,
    required this.unwatchedVideos,
    required this.ready,
  });
  final Map<String, dynamic> profile;
  final int documentCount;
  final List<String> missingFields;
  final List<String> unwatchedVideos;
  final bool ready;

  @override
  Widget build(BuildContext context) {
    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(20, 20, 20, 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // Status header
          Center(
            child: Column(
              children: [
                Container(
                  width: 74,
                  height: 74,
                  decoration: BoxDecoration(
                    color:
                        (ready ? _kGreen : _kAccent).withOpacity(0.12),
                    borderRadius: BorderRadius.circular(24),
                  ),
                  child: Icon(
                    ready
                        ? Icons.check_circle_outline_rounded
                        : Icons.pending_actions_outlined,
                    color: ready ? _kGreen : _kAccent,
                    size: 36,
                  ),
                ),
                const SizedBox(height: 16),
                Text(
                  ready ? 'Ready to Submit!' : 'Almost There',
                  style: TextStyle(
                    color: ready ? _kGreen : _kText,
                    fontSize: 22,
                    fontWeight: FontWeight.w800,
                  ),
                ),
                const SizedBox(height: 8),
                Text(
                  ready
                      ? 'Your profile is complete. Tap Submit to send it for admin review.'
                      : 'Complete the checklist below before submitting.',
                  textAlign: TextAlign.center,
                  style: const TextStyle(
                      color: _kMuted, fontSize: 14, height: 1.5),
                ),
              ],
            ),
          ),
          const SizedBox(height: 24),

          // Checklist
          _checkItem(
            icon: Icons.person_outline_rounded,
            label: 'Profile information',
            done: missingFields.isEmpty,
            note: missingFields.isEmpty
                ? null
                : 'Missing: ${missingFields.join(", ")}',
          ),
          _checkItem(
            icon: Icons.insert_drive_file_outlined,
            label: 'Document uploaded',
            done: documentCount > 0,
            note: documentCount > 0 ? '$documentCount document(s)' : 'Required',
          ),
          if (unwatchedVideos.isNotEmpty)
            _checkItem(
              icon: Icons.play_circle_outline,
              label: 'Videos watched',
              done: false,
              note: 'Go back and watch: ${unwatchedVideos.join(", ")}',
            ),

          // Profile summary
          if (profile.isNotEmpty) ...[
            const SizedBox(height: 24),
            const Text('Your Profile',
                style: TextStyle(
                    color: _kMuted,
                    fontSize: 13,
                    fontWeight: FontWeight.w600)),
            const SizedBox(height: 10),
            Container(
              decoration: BoxDecoration(
                color: _kCard,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: _kBorder),
              ),
              child: Column(
                children: () {
                  final entries = profile.entries
                      .where((e) => (e.value ?? '').toString().isNotEmpty)
                      .toList();
                  return entries.asMap().entries.map((entry) {
                    final e = entry.value;
                    final isLast = entry.key == entries.length - 1;
                    return Container(
                      padding: const EdgeInsets.symmetric(
                          horizontal: 16, vertical: 11),
                      decoration: isLast
                          ? null
                          : BoxDecoration(
                              border: Border(
                                  bottom:
                                      BorderSide(color: _kBorder))),
                      child: Row(children: [
                        Expanded(
                            child: Text(e.key,
                                style: const TextStyle(
                                    color: _kMuted, fontSize: 13))),
                        Flexible(
                            child: Text(e.value.toString(),
                                style: const TextStyle(
                                    color: _kText, fontSize: 13),
                                textAlign: TextAlign.end)),
                      ]),
                    );
                  }).toList();
                }(),
              ),
            ),
          ],
          const SizedBox(height: 8),
        ],
      ),
    );
  }

  Widget _checkItem({
    required IconData icon,
    required String label,
    required bool done,
    String? note,
  }) {
    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
      decoration: BoxDecoration(
        color: _kCard,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(
            color: done ? _kGreen.withOpacity(0.3) : _kBorder),
      ),
      child: Row(children: [
        Icon(icon, color: done ? _kGreen : _kMuted, size: 20),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(label,
                style: const TextStyle(
                    color: _kText,
                    fontSize: 14,
                    fontWeight: FontWeight.w600)),
            if (note != null)
              Text(note,
                  style: TextStyle(
                      color: done ? _kGreen : _kAmber, fontSize: 12)),
          ]),
        ),
        Icon(
          done
              ? Icons.check_circle_rounded
              : Icons.radio_button_unchecked_rounded,
          color: done ? _kGreen : _kMuted,
          size: 22,
        ),
      ]),
    );
  }
}

// ── Quiz widget ───────────────────────────────────────────────────────────────

class _QuizWidget extends StatefulWidget {
  const _QuizWidget({required this.quizData});
  final Map<String, dynamic> quizData;

  @override
  State<_QuizWidget> createState() => _QuizWidgetState();
}

class _QuizWidgetState extends State<_QuizWidget> {
  int _qIdx = 0;
  String? _selected;
  bool _checked = false;

  List<Map<String, dynamic>> get _qs =>
      ((widget.quizData['questions'] as List?) ?? [])
          .cast<Map<String, dynamic>>();

  @override
  Widget build(BuildContext context) {
    if (_qs.isEmpty) return const SizedBox.shrink();
    final q = _qs[_qIdx];
    final opts = ((q['options'] as List?) ?? []).cast<Map<String, dynamic>>();
    final correctId = opts
        .where((o) => o['correct'] == true)
        .map((o) => o['id'] as String?)
        .firstOrNull;
    final isCorrect = _selected == correctId;

    return Container(
      margin: const EdgeInsets.only(top: 20),
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: _kCard,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: _kBorder),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // Quiz badge
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
            decoration: BoxDecoration(
              color: _kAccent.withOpacity(0.12),
              borderRadius: BorderRadius.circular(20),
            ),
            child: Text(
              'QUIZ  ${_qIdx + 1} / ${_qs.length}',
              style: const TextStyle(
                  color: _kAccent,
                  fontSize: 11,
                  fontWeight: FontWeight.w800,
                  letterSpacing: 1),
            ),
          ),
          const SizedBox(height: 14),
          Text(
            q['question'] as String? ?? '',
            style: const TextStyle(
                color: _kText,
                fontSize: 16,
                fontWeight: FontWeight.w600,
                height: 1.4),
          ),
          const SizedBox(height: 16),

          // Options
          ...opts.map((opt) {
            final oid = opt['id'] as String? ?? '';
            final isSel = _selected == oid;
            final isCorrectOpt = opt['correct'] == true;

            Color border = _kBorder, bg = _kSurface, fg = _kText;
            Widget? trail;

            if (_checked && isSel && isCorrect) {
              border = _kGreen;
              bg = _kGreen.withOpacity(0.10);
              fg = _kGreen;
              trail = const Icon(Icons.check_circle, color: _kGreen, size: 18);
            } else if (_checked && isSel) {
              border = _kAccent;
              bg = _kAccent.withOpacity(0.10);
              fg = _kAccent;
              trail = const Icon(Icons.cancel, color: _kAccent, size: 18);
            } else if (_checked && isCorrectOpt) {
              border = _kGreen;
              bg = _kGreen.withOpacity(0.06);
              fg = _kGreen;
            } else if (isSel) {
              border = _kAccent;
              bg = _kAccent.withOpacity(0.08);
            }

            return GestureDetector(
              onTap: _checked ? null : () => setState(() => _selected = oid),
              child: Container(
                margin: const EdgeInsets.only(bottom: 10),
                padding: const EdgeInsets.symmetric(
                    horizontal: 16, vertical: 14),
                decoration: BoxDecoration(
                  color: bg,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: border),
                ),
                child: Row(children: [
                  Expanded(
                      child: Text(opt['text'] as String? ?? '',
                          style: TextStyle(color: fg, fontSize: 14))),
                  if (trail != null) ...[const SizedBox(width: 8), trail],
                ]),
              ),
            );
          }),

          // Explanation
          if (_checked &&
              q['explanation'] != null &&
              (q['explanation'] as String).isNotEmpty) ...[
            const SizedBox(height: 8),
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: (isCorrect ? _kGreen : _kAccent).withOpacity(0.08),
                borderRadius: BorderRadius.circular(10),
                border: Border.all(
                    color:
                        (isCorrect ? _kGreen : _kAccent).withOpacity(0.25)),
              ),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Icon(
                      isCorrect
                          ? Icons.lightbulb_outline
                          : Icons.info_outline,
                      color: isCorrect ? _kGreen : _kAccent,
                      size: 15),
                  const SizedBox(width: 8),
                  Expanded(
                      child: Text(q['explanation'] as String,
                          style: TextStyle(
                              color: _kText.withOpacity(0.85),
                              fontSize: 13,
                              height: 1.4))),
                ],
              ),
            ),
          ],
          const SizedBox(height: 14),

          // Action button
          SizedBox(
            width: double.infinity,
            child: _checked
                ? (_qIdx < _qs.length - 1
                    ? ElevatedButton(
                        onPressed: () => setState(() {
                          _qIdx++;
                          _selected = null;
                          _checked = false;
                        }),
                        style: _btnStyle(_kAccent),
                        child: const Text('Next Question'),
                      )
                    : ElevatedButton(
                        onPressed: null,
                        style: _btnStyle(_kGreen),
                        child: const Text('Quiz Complete ✓'),
                      ))
                : ElevatedButton(
                    onPressed: _selected == null
                        ? null
                        : () => setState(() => _checked = true),
                    style: _btnStyle(_kAccent),
                    child: const Text('Check Answer'),
                  ),
          ),
        ],
      ),
    );
  }

  ButtonStyle _btnStyle(Color color) => ElevatedButton.styleFrom(
        backgroundColor: color,
        foregroundColor: Colors.white,
        disabledBackgroundColor: _kSurface,
        disabledForegroundColor: _kMuted,
        padding: const EdgeInsets.symmetric(vertical: 14),
        textStyle:
            const TextStyle(fontWeight: FontWeight.w700, fontSize: 14),
        shape:
            RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      );
}

// ── Bottom navigation bar ─────────────────────────────────────────────────────

class _BottomNav extends StatelessWidget {
  const _BottomNav({
    required this.currentPage,
    required this.total,
    required this.onBack,
    required this.onNext,
    required this.nextLabel,
  });
  final int currentPage;
  final int total;
  final VoidCallback? onBack;
  final VoidCallback? onNext;
  final String nextLabel;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(20, 12, 20, 16),
      decoration: BoxDecoration(
        color: _kBg,
        border: Border(top: BorderSide(color: _kBorder.withOpacity(0.6))),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          // Dot indicators
          Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: List.generate(total, (i) {
              final active = i == currentPage;
              return AnimatedContainer(
                duration: const Duration(milliseconds: 250),
                margin: const EdgeInsets.symmetric(horizontal: 3),
                width: active ? 24 : 6,
                height: 6,
                decoration: BoxDecoration(
                  color: active ? _kAccent : _kBorder,
                  borderRadius: BorderRadius.circular(3),
                ),
              );
            }),
          ),
          const SizedBox(height: 14),
          // Back / Continue buttons
          Row(
            children: [
              if (onBack != null) ...[
                Expanded(
                  flex: 1,
                  child: OutlinedButton(
                    onPressed: onBack,
                    style: OutlinedButton.styleFrom(
                      foregroundColor: _kText,
                      side: const BorderSide(color: _kBorder),
                      padding: const EdgeInsets.symmetric(vertical: 14),
                      shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(12)),
                    ),
                    child: const Text('Back',
                        style: TextStyle(fontWeight: FontWeight.w600)),
                  ),
                ),
                const SizedBox(width: 12),
              ],
              Expanded(
                flex: onBack != null ? 2 : 1,
                child: ElevatedButton(
                  onPressed: onNext,
                  style: ElevatedButton.styleFrom(
                    backgroundColor: _kAccent,
                    foregroundColor: Colors.white,
                    disabledBackgroundColor: _kSurface,
                    disabledForegroundColor: _kMuted,
                    padding: const EdgeInsets.symmetric(vertical: 14),
                    textStyle: const TextStyle(
                        fontWeight: FontWeight.w700, fontSize: 15),
                    shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(12)),
                  ),
                  child: Text(nextLabel),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

// ── Changes requested banner ──────────────────────────────────────────────────

class _ChangesBanner extends StatelessWidget {
  const _ChangesBanner({this.note});
  final String? note;

  @override
  Widget build(BuildContext context) {
    return Container(
      margin: const EdgeInsets.fromLTRB(16, 12, 16, 0),
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      decoration: BoxDecoration(
        color: _kAmber.withOpacity(0.10),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: _kAmber.withOpacity(0.30)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Icon(Icons.warning_amber_rounded, color: _kAmber, size: 18),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text('Changes Requested',
                    style: TextStyle(
                        color: _kAmber,
                        fontSize: 12,
                        fontWeight: FontWeight.w700)),
                if (note != null && note!.isNotEmpty)
                  Text(note!,
                      style: TextStyle(
                          color: _kText.withOpacity(0.8),
                          fontSize: 12,
                          height: 1.4)),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

// ── Inline audio player ───────────────────────────────────────────────────────

class _InlineAudio extends StatefulWidget {
  const _InlineAudio({required this.url});
  final String url;

  @override
  State<_InlineAudio> createState() => _InlineAudioState();
}

class _InlineAudioState extends State<_InlineAudio> {
  final _player = AudioPlayer();
  bool _loaded = false;
  bool _playing = false;

  Future<void> _toggle() async {
    if (!_loaded) {
      await _player.setUrl(widget.url);
      _loaded = true;
    }
    if (_playing) {
      await _player.pause();
    } else {
      await _player.play();
    }
    setState(() => _playing = !_playing);
  }

  @override
  void dispose() {
    _player.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
      decoration: BoxDecoration(
        color: _kSurface,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: _kBorder),
      ),
      child: Row(children: [
        GestureDetector(
          onTap: _toggle,
          child: Container(
            width: 40,
            height: 40,
            decoration: const BoxDecoration(color: _kAccent, shape: BoxShape.circle),
            child: Icon(_playing ? Icons.pause : Icons.play_arrow,
                color: Colors.white, size: 20),
          ),
        ),
        const SizedBox(width: 12),
        Text(
          _playing ? 'Playing audio…' : 'Audio guide',
          style: const TextStyle(
              color: _kText, fontSize: 14, fontWeight: FontWeight.w500),
        ),
      ]),
    );
  }
}

// ── Content step skeleton (F-11) ──────────────────────────────────────────────

class _ContentStepSkeleton extends StatelessWidget {
  const _ContentStepSkeleton();

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.all(24),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          _shimmer(height: 160, radius: 16),
          const SizedBox(height: 24),
          _shimmer(height: 20, width: 100),
          const SizedBox(height: 16),
          _shimmer(height: 28, width: 240),
          const SizedBox(height: 12),
          _shimmer(height: 14),
          _shimmer(height: 14),
          _shimmer(height: 14, width: 180),
        ],
      ),
    );
  }
}

Widget _shimmer({double? width, double height = 16, double radius = 8}) =>
    Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Container(
        width: width ?? double.infinity,
        height: height,
        decoration: BoxDecoration(
          color: _kSurface,
          borderRadius: BorderRadius.circular(radius),
        ),
      ),
    );

// ── Step: Skills self-rating ──────────────────────────────────────────────────

class _SkillsStep extends StatelessWidget {
  const _SkillsStep({
    required this.skills,
    required this.onChanged,
  });
  final Map<String, int> skills;
  final void Function(String key, int value) onChanged;

  static const _skillLabels = <String, String>{
    'businessFoundation': 'Business Foundation',
    'contentCreation': 'Content Creation',
    'funnels': 'Funnels',
    'ads': 'Ads & Marketing',
    'sales': 'Sales',
    'overallMarketing': 'Overall Marketing',
  };

  @override
  Widget build(BuildContext context) {
    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(20, 20, 20, 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          _sectionHeader(Icons.bar_chart_rounded, 'Rate Your Skills (1–10)'),
          const SizedBox(height: 8),
          const Text(
            'Be honest — this helps us personalize your experience.',
            style: TextStyle(color: _kMuted, fontSize: 13, height: 1.5),
          ),
          const SizedBox(height: 24),
          ..._skillLabels.entries.map((entry) {
            final key = entry.key;
            final label = entry.value;
            final value = skills[key] ?? 5;
            return Padding(
              padding: const EdgeInsets.only(bottom: 20),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Text(
                        label,
                        style: const TextStyle(
                          color: _kText,
                          fontSize: 14,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      Container(
                        width: 36,
                        height: 36,
                        alignment: Alignment.center,
                        decoration: BoxDecoration(
                          color: _kAccent.withOpacity(0.15),
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(color: _kAccent.withOpacity(0.35)),
                        ),
                        child: Text(
                          '$value',
                          style: const TextStyle(
                            color: _kAccent,
                            fontSize: 15,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  SliderTheme(
                    data: SliderTheme.of(context).copyWith(
                      activeTrackColor: _kAccent,
                      inactiveTrackColor: _kBorder,
                      thumbColor: _kAccent,
                      overlayColor: _kAccent.withOpacity(0.12),
                      trackHeight: 4,
                      thumbShape: const RoundSliderThumbShape(enabledThumbRadius: 10),
                    ),
                    child: Slider(
                      value: value.toDouble(),
                      min: 1,
                      max: 10,
                      divisions: 9,
                      onChanged: (v) => onChanged(key, v.round()),
                    ),
                  ),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: const [
                      Text('1', style: TextStyle(color: _kMuted, fontSize: 11)),
                      Text('10', style: TextStyle(color: _kMuted, fontSize: 11)),
                    ],
                  ),
                ],
              ),
            );
          }),
          const SizedBox(height: 8),
        ],
      ),
    );
  }
}

// ── Step: Psychometric assessment (inline) ────────────────────────────────────

class _PsychometricWizardStep extends ConsumerWidget {
  const _PsychometricWizardStep({
    required this.answers,
    required this.onAnswerChanged,
  });
  final Map<String, String> answers;
  final void Function(String qId, String optId) onAnswerChanged;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final questionsAsync = ref.watch(psychometricQuestionsProvider);

    return questionsAsync.when(
      loading: () => const Center(
        child: CircularProgressIndicator(color: _kAccent),
      ),
      error: (_, __) => const Center(
        child: Padding(
          padding: EdgeInsets.all(32),
          child: Text(
            'Could not load assessment questions.\nPlease try again.',
            textAlign: TextAlign.center,
            style: TextStyle(color: _kMuted, fontSize: 14, height: 1.5),
          ),
        ),
      ),
      data: (questions) {
        final answeredCount = questions.where((q) => answers.containsKey(q.id)).length;
        return SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(20, 20, 20, 8),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              _sectionHeader(Icons.psychology_outlined, 'Psychometric Assessment'),
              const SizedBox(height: 8),
              if (questions.isNotEmpty) ...[
                Row(
                  children: [
                    Text(
                      '$answeredCount of ${questions.length} answered',
                      style: TextStyle(
                        color: answeredCount == questions.length ? _kGreen : _kAmber,
                        fontSize: 13,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: ClipRRect(
                        borderRadius: BorderRadius.circular(4),
                        child: LinearProgressIndicator(
                          value: questions.isEmpty ? 0 : answeredCount / questions.length,
                          backgroundColor: _kBorder,
                          valueColor: AlwaysStoppedAnimation<Color>(
                            answeredCount == questions.length ? _kGreen : _kAccent,
                          ),
                          minHeight: 6,
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 20),
              ],
              ...questions.asMap().entries.map((entry) {
                final idx = entry.key;
                final q = entry.value;
                final selectedOpt = answers[q.id];
                return Container(
                  margin: const EdgeInsets.only(bottom: 16),
                  padding: const EdgeInsets.all(16),
                  decoration: BoxDecoration(
                    color: _kCard,
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(
                      color: selectedOpt != null
                          ? _kAccent.withOpacity(0.35)
                          : _kBorder,
                    ),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      // Question number + text
                      Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Container(
                            width: 26,
                            height: 26,
                            alignment: Alignment.center,
                            decoration: BoxDecoration(
                              color: _kAccent.withOpacity(0.12),
                              borderRadius: BorderRadius.circular(8),
                            ),
                            child: Text(
                              '${idx + 1}',
                              style: const TextStyle(
                                color: _kAccent,
                                fontSize: 12,
                                fontWeight: FontWeight.w800,
                              ),
                            ),
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Text(
                              q.questionText,
                              style: const TextStyle(
                                color: _kText,
                                fontSize: 14,
                                fontWeight: FontWeight.w600,
                                height: 1.4,
                              ),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 14),
                      // Options
                      ...q.options.map((opt) {
                        final isSelected = selectedOpt == opt.id;
                        return GestureDetector(
                          onTap: () => onAnswerChanged(q.id, opt.id),
                          child: Container(
                            margin: const EdgeInsets.only(bottom: 8),
                            padding: const EdgeInsets.symmetric(
                                horizontal: 14, vertical: 12),
                            decoration: BoxDecoration(
                              color: isSelected
                                  ? _kAccent.withOpacity(0.10)
                                  : _kSurface,
                              borderRadius: BorderRadius.circular(10),
                              border: Border.all(
                                color: isSelected
                                    ? _kAccent.withOpacity(0.60)
                                    : _kBorder,
                              ),
                            ),
                            child: Row(
                              children: [
                                Container(
                                  width: 18,
                                  height: 18,
                                  decoration: BoxDecoration(
                                    shape: BoxShape.circle,
                                    color: isSelected
                                        ? _kAccent
                                        : Colors.transparent,
                                    border: Border.all(
                                      color: isSelected ? _kAccent : _kMuted,
                                      width: 2,
                                    ),
                                  ),
                                  child: isSelected
                                      ? const Icon(Icons.check,
                                          color: Colors.white, size: 11)
                                      : null,
                                ),
                                const SizedBox(width: 10),
                                Expanded(
                                  child: Text(
                                    opt.text,
                                    style: TextStyle(
                                      color: isSelected ? _kText : _kMuted,
                                      fontSize: 13,
                                      fontWeight: isSelected
                                          ? FontWeight.w600
                                          : FontWeight.normal,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                        );
                      }),
                    ],
                  ),
                );
              }),
              const SizedBox(height: 8),
            ],
          ),
        );
      },
    );
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

String _formatRelativeDate(String iso) {
  final dt = DateTime.tryParse(iso);
  if (dt == null) return iso;
  final diff = DateTime.now().difference(dt);
  if (diff.inDays == 0) return 'today';
  if (diff.inDays == 1) return 'yesterday';
  if (diff.inDays < 7) return '${diff.inDays} days ago';
  return '${(diff.inDays / 7).floor()} week(s) ago';
}

String _guessContentType(String filename) {
  final ext = filename.split('.').last.toLowerCase();
  return switch (ext) {
    'pdf' => 'application/pdf',
    'png' => 'image/png',
    'jpg' || 'jpeg' => 'image/jpeg',
    _ => 'application/octet-stream',
  };
}
