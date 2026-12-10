import 'dart:io';

import 'package:cached_network_image/cached_network_image.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:path_provider/path_provider.dart';
import 'package:share_plus/share_plus.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../core/exceptions/app_exception.dart';
import '../../../shared/theme/design_constants.dart';
import '../../../shared/theme/theme_tokens.dart';
import '../data/planner_service.dart';

// Member calendar — mirrors the web /calendar page:
//  • "Your line-up ahead": swipeable cards for events in the member's plan or requested.
//  • "Upcoming events": month-by-month timeline, or a month grid.
//  • "Past events": replays and photos for events the member was part of.
// Paid add-ons and seat payments open the web calendar (store-fee-free checkout,
// same as course payments).

const _months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const _monthsLong = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const _green = Color(0xFF16A34A);
const _amber = Color(0xFFF59E0B);
const _red = Color(0xFFDC2626);

String _rangeLabel(String start, String end, int todayYear) {
  final a = DateTime.parse(start), b = DateTime.parse(end);
  String yr(int y) => y != todayYear ? ' $y' : '';
  if (start == end) return '${a.day} ${_months[a.month - 1]}${yr(a.year)}';
  if (a.year == b.year && a.month == b.month) return '${a.day}–${b.day} ${_months[a.month - 1]}${yr(a.year)}';
  if (a.year == b.year) return '${a.day} ${_months[a.month - 1]} – ${b.day} ${_months[b.month - 1]}${yr(a.year)}';
  return '${a.day} ${_months[a.month - 1]}${yr(a.year)} – ${b.day} ${_months[b.month - 1]}${yr(b.year)}';
}

String _time12(String hhmm) {
  final p = hhmm.split(':').map(int.parse).toList();
  final h = p[0], m = p[1];
  return '${((h + 11) % 12) + 1}:${m.toString().padLeft(2, '0')} ${h < 12 ? 'AM' : 'PM'}';
}

String _inr(double v) => '₹${v == v.roundToDouble() ? v.toInt() : v.toStringAsFixed(2)}';

String _iso(DateTime d) =>
    '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

String _when(PlannerEvent e) => e.ongoing
    ? 'On now'
    : e.daysUntil == 0
        ? 'Today'
        : e.daysUntil == 1
            ? 'Tomorrow'
            : 'in ${e.daysUntil}d';

(String, Color) _statusLabel(String s) => switch (s) {
      'included' => ('Included', _green),
      'confirmed' => ('Confirmed', _green),
      'pending' => ('Pending', _amber),
      'waitlisted' => ('Waitlisted', _amber),
      'awaiting_payment' => ('Payment due', _amber),
      'offered' => ('Seat offered', _amber),
      'declined' => ('Not approved', _red),
      _ => ('Add-on available', const Color(0xFF808080)),
    };

Future<void> _open(BuildContext context, String url) async {
  final ok = await launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication);
  if (!ok && context.mounted) {
    ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Could not open the link')));
  }
}

class CalendarScreen extends ConsumerStatefulWidget {
  const CalendarScreen({super.key, this.initialEventId});
  final String? initialEventId;

  @override
  ConsumerState<CalendarScreen> createState() => _CalendarScreenState();
}

class _CalendarScreenState extends ConsumerState<CalendarScreen> {
  String? _openId;
  bool _month = false;
  bool _deepLinked = false;
  final _keys = <String, GlobalKey>{};

  GlobalKey _keyFor(String id) => _keys.putIfAbsent(id, GlobalKey.new);

  void _jumpTo(String id) {
    setState(() {
      _month = false;
      _openId = id;
    });
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final ctx = _keys[id]?.currentContext;
      if (ctx != null) Scrollable.ensureVisible(ctx, duration: const Duration(milliseconds: 350), alignment: 0.05);
    });
  }

  @override
  Widget build(BuildContext context) {
    final async = ref.watch(plannerProvider);
    final t = context.tokens;
    return Scaffold(
      backgroundColor: t.bgPage,
      appBar: AppBar(
        backgroundColor: t.bgSurface,
        elevation: 0,
        scrolledUnderElevation: 0,
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('Calendar', style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800, color: t.textPrimary)),
            if (async.valueOrNull != null)
              Text('${async.value!.events.length} upcoming', style: TextStyle(fontSize: 12, color: t.textSecondary)),
          ],
        ),
        actions: [
          IconButton(
            tooltip: _month ? 'Timeline' : 'Month',
            icon: Icon(_month ? Icons.view_agenda_outlined : Icons.calendar_month_outlined, color: t.textPrimary),
            onPressed: () => setState(() => _month = !_month),
          ),
        ],
      ),
      body: async.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => Center(
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Text(e is AppException ? e.message : 'Could not load your calendar.', style: TextStyle(color: t.textSecondary)),
            TextButton(onPressed: () => ref.invalidate(plannerProvider), child: const Text('Try again')),
          ]),
        ),
        data: (data) {
          if (!_deepLinked) {
            _deepLinked = true;
            final id = widget.initialEventId;
            if (id != null) {
              final top = [...data.events, ...data.past]
                  .where((e) => e.id == id || e.children.any((c) => c.id == id))
                  .firstOrNull;
              if (top != null) WidgetsBinding.instance.addPostFrameCallback((_) => _jumpTo(top.id));
            }
          }
          final todayYear = DateTime.parse(data.today).year;
          return RefreshIndicator(
            onRefresh: () async => ref.invalidate(plannerProvider),
            child: SingleChildScrollView(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 48),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  _Lineup(data: data, todayYear: todayYear, onTap: _jumpTo),
                  const SizedBox(height: 28),
                  Row(children: [
                    Expanded(
                      child: Text('Upcoming events',
                          style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800, color: t.textPrimary)),
                    ),
                    Text('${data.events.length} total', style: TextStyle(fontSize: 12, color: t.textSecondary)),
                  ]),
                  const SizedBox(height: 4),
                  Text('Every gathering on your horizon, in order. Tap any event to expand the details.',
                      style: TextStyle(fontSize: 13, color: t.textSecondary)),
                  const SizedBox(height: 16),
                  if (_month)
                    _MonthGrid(events: data.events, today: data.today, todayYear: todayYear, onPick: _jumpTo)
                  else
                    _Timeline(
                      data: data,
                      todayYear: todayYear,
                      openId: _openId,
                      keyFor: _keyFor,
                      onToggle: (id) => setState(() => _openId = _openId == id ? null : id),
                    ),
                  if (data.past.isNotEmpty) ...[
                    const SizedBox(height: 32),
                    Text('Past events', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800, color: t.textPrimary)),
                    const SizedBox(height: 4),
                    Text('Missed something? Catch the replay and photos.', style: TextStyle(fontSize: 13, color: t.textSecondary)),
                    const SizedBox(height: 12),
                    for (final e in data.past)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 14),
                        child: _EventCard(
                          key: _keyFor(e.id),
                          e: e,
                          todayYear: todayYear,
                          past: true,
                          open: _openId == e.id,
                          onToggle: () => setState(() => _openId = _openId == e.id ? null : e.id),
                        ),
                      ),
                  ],
                ],
              ),
            ),
          );
        },
      ),
    );
  }
}

// ── Line-up carousel ────────────────────────────────────────────────

class _Lineup extends StatelessWidget {
  const _Lineup({required this.data, required this.todayYear, required this.onTap});
  final MemberPlanner data;
  final int todayYear;
  final void Function(String id) onTap;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text('FOR YOU', style: TextStyle(fontSize: 11, letterSpacing: 2, fontWeight: FontWeight.w700, color: t.textMuted)),
        Row(children: [
          Expanded(
            child: Text('Your line-up ahead', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800, color: t.textPrimary)),
          ),
          Text('${data.lineup.length} curated', style: TextStyle(fontSize: 12, color: t.textSecondary)),
        ]),
        const SizedBox(height: 10),
        if (data.lineup.isEmpty)
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(20),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: t.borderCard),
            ),
            child: Text('Nothing in your line-up yet. Request an add-on below to add it here.',
                textAlign: TextAlign.center, style: TextStyle(fontSize: 13, color: t.textSecondary)),
          )
        else
          SizedBox(
            height: 250,
            child: ListView.separated(
              scrollDirection: Axis.horizontal,
              itemCount: data.lineup.length,
              separatorBuilder: (_, __) => const SizedBox(width: 12),
              itemBuilder: (_, i) {
                final e = data.lineup[i];
                final s = e.start, en = e.end;
                final big = e.startDate == e.endDate ? '${s.day}' : '${s.day} - ${en.day}';
                final mon = s.month == en.month ? _months[s.month - 1] : '${_months[s.month - 1]} – ${_months[en.month - 1]}';
                final (label, color) = e.children.isNotEmpty && e.status == 'addon'
                    ? ('${e.forYouCount} of ${e.children.length} for you', _green)
                    : _statusLabel(e.status);
                return GestureDetector(
                  onTap: () => onTap(e.id),
                  child: Container(
                    width: 236,
                    clipBehavior: Clip.antiAlias,
                    decoration: BoxDecoration(
                      color: t.bgSurface,
                      borderRadius: BorderRadius.circular(16),
                      border: Border.all(color: t.borderCard),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        SizedBox(
                          height: 128,
                          child: Stack(fit: StackFit.expand, children: [
                            if (e.coverImageUrl != null)
                              CachedNetworkImage(imageUrl: e.coverImageUrl!, fit: BoxFit.cover)
                            else
                              Container(color: const Color(0xFF404040)),
                            const DecoratedBox(
                              decoration: BoxDecoration(
                                gradient: LinearGradient(
                                  begin: Alignment.topCenter,
                                  end: Alignment.bottomCenter,
                                  colors: [Color(0x73000000), Color(0x4D000000), Color(0xA6000000)],
                                ),
                              ),
                            ),
                            Padding(
                              padding: const EdgeInsets.all(12),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                                children: [
                                  Row(children: [
                                    Expanded(
                                      child: Text(e.tagLabel ?? '',
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: const TextStyle(color: Colors.white, fontSize: 10, fontWeight: FontWeight.w600)),
                                    ),
                                    Container(
                                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                                      decoration: BoxDecoration(
                                          color: Colors.white.withValues(alpha: 0.2), borderRadius: BorderRadius.circular(99)),
                                      child: Text(_when(e),
                                          style: const TextStyle(color: Colors.white, fontSize: 10, fontWeight: FontWeight.w600)),
                                    ),
                                  ]),
                                  Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                                    Text(big,
                                        style: const TextStyle(
                                            color: Colors.white, fontSize: 34, fontWeight: FontWeight.w900, height: 1)),
                                    const SizedBox(height: 4),
                                    Text(mon.toUpperCase(),
                                        style: const TextStyle(
                                            color: Colors.white, fontSize: 11, letterSpacing: 2.2, fontWeight: FontWeight.w700)),
                                  ]),
                                ],
                              ),
                            ),
                          ]),
                        ),
                        Padding(
                          padding: const EdgeInsets.all(12),
                          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                            Text(e.title,
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(fontSize: 14, fontWeight: FontWeight.w800, color: t.textPrimary)),
                            const SizedBox(height: 4),
                            Text(
                                '${_rangeLabel(e.startDate, e.endDate, todayYear)}${e.startTime != null ? ' · ${_time12(e.startTime!)}' : ''}',
                                style: TextStyle(fontSize: 12, color: t.textSecondary)),
                            const SizedBox(height: 6),
                            Row(children: [
                              Expanded(
                                child: Text(e.city ?? '',
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: TextStyle(fontSize: 12, color: t.textSecondary)),
                              ),
                              _Pill(label: label, color: color),
                            ]),
                          ]),
                        ),
                      ],
                    ),
                  ),
                );
              },
            ),
          ),
      ],
    );
  }
}

// ── Timeline ────────────────────────────────────────────────────────

class _Timeline extends StatelessWidget {
  const _Timeline({required this.data, required this.todayYear, required this.openId, required this.keyFor, required this.onToggle});
  final MemberPlanner data;
  final int todayYear;
  final String? openId;
  final GlobalKey Function(String id) keyFor;
  final void Function(String id) onToggle;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final today = DateTime.parse(data.today);
    final groups = <(String, String, List<PlannerEvent>)>[];
    for (final e in data.events) {
      final anchor = e.ongoing ? today : e.start;
      final key = '${anchor.year}-${anchor.month}';
      if (groups.isEmpty || groups.last.$1 != key) {
        groups.add((key, '${_monthsLong[anchor.month - 1]}${anchor.year != todayYear ? ' ${anchor.year}' : ''}', []));
      }
      groups.last.$3.add(e);
    }
    return Container(
      padding: const EdgeInsets.only(left: 22),
      decoration: BoxDecoration(border: Border(left: BorderSide(color: t.borderCard))),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('TODAY · ${today.day} ${_months[today.month - 1].toUpperCase()}',
              style: const TextStyle(fontSize: 11, letterSpacing: 2, fontWeight: FontWeight.w800, color: kColorAccent)),
          const SizedBox(height: 14),
          if (groups.isEmpty)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 24),
              child: Text('No upcoming events yet. New gatherings will show up here.', style: TextStyle(color: t.textSecondary)),
            ),
          for (final g in groups) ...[
            Text(g.$2.toUpperCase(),
                style: TextStyle(fontSize: 11, letterSpacing: 2, fontWeight: FontWeight.w800, color: t.textPrimary)),
            const SizedBox(height: 10),
            for (final e in g.$3)
              Padding(
                padding: const EdgeInsets.only(bottom: 14),
                child: _EventCard(
                  key: keyFor(e.id),
                  e: e,
                  todayYear: todayYear,
                  open: openId == e.id,
                  onToggle: () => onToggle(e.id),
                ),
              ),
          ],
        ],
      ),
    );
  }
}

// ── Month grid ──────────────────────────────────────────────────────

class _MonthGrid extends StatefulWidget {
  const _MonthGrid({required this.events, required this.today, required this.todayYear, required this.onPick});
  final List<PlannerEvent> events;
  final String today;
  final int todayYear;
  final void Function(String id) onPick;

  @override
  State<_MonthGrid> createState() => _MonthGridState();
}

class _MonthGridState extends State<_MonthGrid> {
  late DateTime _cursor;
  late String _day;

  @override
  void initState() {
    super.initState();
    final d = DateTime.parse(widget.today);
    _cursor = DateTime(d.year, d.month);
    _day = widget.today;
  }

  List<PlannerEvent> _on(String d) =>
      widget.events.where((e) => e.startDate.compareTo(d) <= 0 && d.compareTo(e.endDate) <= 0).toList();

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final lead = (DateTime(_cursor.year, _cursor.month, 1).weekday + 6) % 7;
    final daysIn = DateTime(_cursor.year, _cursor.month + 1, 0).day;
    final cells = <String?>[
      ...List<String?>.filled(lead, null),
      for (var i = 1; i <= daysIn; i++) _iso(DateTime(_cursor.year, _cursor.month, i)),
    ];
    while (cells.length % 7 != 0) {
      cells.add(null);
    }
    final dayEvents = _on(_day);
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: t.bgSurface,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: t.borderCard),
      ),
      child: Column(children: [
        Row(children: [
          IconButton(
            icon: Icon(Icons.chevron_left, color: t.textPrimary),
            onPressed: () => setState(() => _cursor = DateTime(_cursor.year, _cursor.month - 1)),
          ),
          Expanded(
            child: Text('${_monthsLong[_cursor.month - 1]} ${_cursor.year}',
                textAlign: TextAlign.center, style: TextStyle(fontWeight: FontWeight.w800, color: t.textPrimary)),
          ),
          IconButton(
            icon: Icon(Icons.chevron_right, color: t.textPrimary),
            onPressed: () => setState(() => _cursor = DateTime(_cursor.year, _cursor.month + 1)),
          ),
        ]),
        GridView.count(
          crossAxisCount: 7,
          shrinkWrap: true,
          physics: const NeverScrollableScrollPhysics(),
          childAspectRatio: 1.05,
          children: [
            for (final w in const ['M', 'T', 'W', 'T', 'F', 'S', 'S'])
              Center(child: Text(w, style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: t.textMuted))),
            for (final d in cells)
              if (d == null)
                const SizedBox.shrink()
              else
                Builder(builder: (_) {
                  final list = _on(d);
                  final mine = list.any((e) => e.inPlan || e.children.any((c) => c.inPlan));
                  final sel = d == _day;
                  final isToday = d == widget.today;
                  return GestureDetector(
                    onTap: () => setState(() => _day = d),
                    child: Container(
                      margin: const EdgeInsets.all(2),
                      decoration: BoxDecoration(
                        color: sel ? t.textPrimary : Colors.transparent,
                        borderRadius: BorderRadius.circular(10),
                      ),
                      child: Stack(alignment: Alignment.center, children: [
                        Text('${DateTime.parse(d).day}',
                            style: TextStyle(
                              fontWeight: isToday ? FontWeight.w900 : FontWeight.w500,
                              color: sel ? t.bgPage : (isToday ? kColorAccent : t.textPrimary),
                            )),
                        if (list.isNotEmpty)
                          Positioned(
                            bottom: 4,
                            child: Container(
                              width: 5,
                              height: 5,
                              decoration: BoxDecoration(
                                shape: BoxShape.circle,
                                color: mine ? kColorAccent : (sel ? t.bgPage : t.textMuted),
                              ),
                            ),
                          ),
                      ]),
                    ),
                  );
                }),
          ],
        ),
        Divider(color: t.borderCard),
        Align(
          alignment: Alignment.centerLeft,
          child: Text(_rangeLabel(_day, _day, widget.todayYear).toUpperCase(),
              style: TextStyle(fontSize: 11, letterSpacing: 2, fontWeight: FontWeight.w800, color: t.textMuted)),
        ),
        const SizedBox(height: 8),
        if (dayEvents.isEmpty)
          Align(
            alignment: Alignment.centerLeft,
            child: Text('No events on this day.', style: TextStyle(fontSize: 13, color: t.textSecondary)),
          ),
        for (final e in dayEvents)
          ListTile(
            contentPadding: EdgeInsets.zero,
            onTap: () => widget.onPick(e.id),
            leading: ClipRRect(
              borderRadius: BorderRadius.circular(8),
              child: SizedBox(
                width: 56,
                height: 44,
                child: e.coverImageUrl != null
                    ? CachedNetworkImage(imageUrl: e.coverImageUrl!, fit: BoxFit.cover)
                    : Container(color: t.bgInput, child: Icon(Icons.event, color: t.textMuted, size: 18)),
              ),
            ),
            title: Text(e.title,
                maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontWeight: FontWeight.w700, color: t.textPrimary)),
            subtitle: Text(
              [
                _rangeLabel(e.startDate, e.endDate, widget.todayYear),
                if (e.startTime != null) _time12(e.startTime!),
                if (e.city != null) e.city!,
              ].join(' · '),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(fontSize: 12, color: t.textSecondary),
            ),
            trailing: Builder(builder: (_) {
              final (l, c) = _statusLabel(e.status);
              return _Pill(label: l, color: c);
            }),
          ),
      ]),
    );
  }
}

// ── Event card ──────────────────────────────────────────────────────

class _EventCard extends ConsumerWidget {
  const _EventCard({super.key, required this.e, required this.todayYear, required this.open, required this.onToggle, this.past = false});
  final PlannerEvent e;
  final int todayYear;
  final bool open;
  final bool past;
  final VoidCallback onToggle;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = context.tokens;
    final muted = e.status == 'addon' && e.children.isEmpty;
    return GestureDetector(
      onTap: onToggle,
      child: Container(
        clipBehavior: Clip.antiAlias,
        decoration: BoxDecoration(
          color: t.bgSurface,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: open ? kColorAccent.withValues(alpha: 0.5) : t.borderCard),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (e.coverImageUrl != null)
              CachedNetworkImage(imageUrl: e.coverImageUrl!, height: past ? 130 : 170, width: double.infinity, fit: BoxFit.cover)
            else
              Container(
                height: 80,
                color: kColorAccent.withValues(alpha: 0.12),
                child: const Center(child: Icon(Icons.event, color: kColorAccent)),
              ),
            Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Wrap(spacing: 6, runSpacing: 6, children: [
                    if (e.children.isNotEmpty) _Pill(label: '${e.children.length} events inside', color: kColorAccent),
                    if (e.tagLabel != null) _Pill(label: e.tagLabel!, color: t.textSecondary),
                    if (e.attended) const _Pill(label: 'Attended', color: _green),
                    if (e.children.isEmpty && !past) _StatusPill(status: e.status),
                  ]),
                  const SizedBox(height: 8),
                  Text(e.title,
                      style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800, color: muted ? t.textSecondary : t.textPrimary)),
                  const SizedBox(height: 4),
                  Text.rich(TextSpan(children: [
                    TextSpan(
                        text: _rangeLabel(e.startDate, e.endDate, todayYear),
                        style: TextStyle(fontWeight: FontWeight.w700, color: t.textPrimary)),
                    if (e.startTime != null) TextSpan(text: ' · ${_time12(e.startTime!)}'),
                    if (e.city != null) TextSpan(text: ' · ${e.city}'),
                    if (!past)
                      TextSpan(text: ' · ${_when(e)}', style: const TextStyle(fontWeight: FontWeight.w700, color: kColorAccent)),
                  ]), style: TextStyle(fontSize: 13, color: t.textSecondary)),
                  if (!past) _Facts(e: e, todayYear: todayYear),
                  if (e.description != null) ...[
                    const SizedBox(height: 8),
                    Text(e.description!,
                        maxLines: open ? null : 2,
                        overflow: open ? null : TextOverflow.ellipsis,
                        style: TextStyle(fontSize: 13, color: t.textSecondary, height: 1.4)),
                  ],
                  if (open && e.audienceNote != null) ...[
                    const SizedBox(height: 8),
                    Text.rich(TextSpan(children: [
                      TextSpan(text: 'Who can attend: ', style: TextStyle(fontWeight: FontWeight.w700, color: t.textPrimary)),
                      TextSpan(text: e.audienceNote),
                    ]), style: TextStyle(fontSize: 13, color: t.textSecondary)),
                  ],
                  if (open && e.venueAddress != null) ...[
                    const SizedBox(height: 8),
                    Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Icon(Icons.place_outlined, size: 16, color: t.textSecondary),
                      const SizedBox(width: 4),
                      Expanded(child: Text(e.venueAddress!, style: TextStyle(fontSize: 13, color: t.textSecondary))),
                    ]),
                  ],
                  if (past && (e.recordingUrl != null || e.photoUrls.isNotEmpty)) _PastMedia(e: e, open: open),
                  if (!past && e.children.isNotEmpty && (open || e.forYouCount > 0)) ...[
                    Divider(height: 24, color: t.borderCard),
                    Row(children: [
                      Expanded(
                        child: Text("WHAT'S INCLUDED",
                            style: TextStyle(fontSize: 11, letterSpacing: 2, fontWeight: FontWeight.w800, color: t.textMuted)),
                      ),
                      Text('${e.forYouCount} of ${e.children.length} for you', style: TextStyle(fontSize: 11, color: t.textMuted)),
                    ]),
                    const SizedBox(height: 8),
                    for (var i = 0; i < e.children.length; i++)
                      _ChildRow(index: i, c: e.children[i], parent: e, todayYear: todayYear, open: open),
                  ],
                  if (!past && e.children.isEmpty && (e.status != 'addon' || open || e.canRequest) && e.status != 'included') ...[
                    const SizedBox(height: 10),
                    _RequestActions(e: e),
                  ],
                  if (open && !past) ...[
                    const SizedBox(height: 12),
                    _EventLinks(e: e, todayYear: todayYear),
                  ],
                  if (open)
                    TextButton(
                      onPressed: onToggle,
                      style: TextButton.styleFrom(padding: EdgeInsets.zero, minimumSize: const Size(0, 32)),
                      child: Text('Show less', style: TextStyle(fontSize: 12, color: t.textSecondary)),
                    ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _ChildRow extends StatelessWidget {
  const _ChildRow({required this.index, required this.c, required this.parent, required this.todayYear, required this.open});
  final int index;
  final PlannerEvent c;
  final PlannerEvent parent;
  final int todayYear;
  final bool open;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final sub = [
      if (c.tagLabel != null) c.tagLabel!,
      if (c.startDate != parent.startDate || c.endDate != parent.endDate) _rangeLabel(c.startDate, c.endDate, todayYear),
      if (c.startTime != null) _time12(c.startTime!),
      if (c.city != null && c.city != parent.city) c.city!,
    ].join(' · ');
    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: t.bgPage.withValues(alpha: 0.6),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: t.borderCard),
      ),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Container(
          width: 24,
          height: 24,
          alignment: Alignment.center,
          decoration: BoxDecoration(color: kColorAccent.withValues(alpha: 0.14), borderRadius: BorderRadius.circular(6)),
          child: Text('${index + 1}', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: kColorAccent)),
        ),
        const SizedBox(width: 10),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            if (c.status == 'addon') const _Pill(label: 'Add-on available', color: Color(0xFF808080)),
            if (c.status == 'addon') const SizedBox(height: 4),
            Text(c.title,
                style: TextStyle(fontWeight: FontWeight.w700, color: c.status == 'addon' ? t.textSecondary : t.textPrimary)),
            if (sub.isNotEmpty) Text(sub, style: TextStyle(fontSize: 12, color: t.textSecondary)),
            if (open && c.description != null)
              Padding(
                padding: const EdgeInsets.only(top: 4),
                child: Text(c.description!, style: TextStyle(fontSize: 12, color: t.textSecondary)),
              ),
            if (open) _Facts(e: c, todayYear: todayYear),
            if (c.status != 'addon') ...[const SizedBox(height: 6), _StatusPill(status: c.status)],
            if (open) ...[const SizedBox(height: 8), _RequestActions(e: c)],
          ]),
        ),
      ]),
    );
  }
}

class _Facts extends StatelessWidget {
  const _Facts({required this.e, required this.todayYear});
  final PlannerEvent e;
  final int todayYear;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final chips = <Widget>[
      if (e.isPaid && !e.inPlan) _Pill(label: _inr(e.priceInr!), color: t.textSecondary, icon: Icons.confirmation_number_outlined),
      if (e.seatsLeft != null && !e.inPlan)
        _Pill(label: e.full ? 'Full' : '${e.seatsLeft} seats left', color: e.full ? _red : t.textSecondary, icon: Icons.group_outlined),
      if (e.requestDeadline != null && !e.requestsClosed && (e.status == 'addon' || e.status == 'declined'))
        _Pill(
            label: 'Request by ${_rangeLabel(e.requestDeadline!, e.requestDeadline!, todayYear)}',
            color: t.textSecondary,
            icon: Icons.schedule),
      if (e.points > 0) _Pill(label: 'Earn ${e.points} coins for attending', color: t.textSecondary, icon: Icons.toll_outlined),
    ];
    if (chips.isEmpty) return const SizedBox.shrink();
    return Padding(padding: const EdgeInsets.only(top: 8), child: Wrap(spacing: 6, runSpacing: 6, children: chips));
  }
}

class _RequestActions extends ConsumerStatefulWidget {
  const _RequestActions({required this.e});
  final PlannerEvent e;

  @override
  ConsumerState<_RequestActions> createState() => _RequestActionsState();
}

class _RequestActionsState extends ConsumerState<_RequestActions> {
  bool _busy = false;

  void _toast(String msg, {Color? color}) =>
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg), backgroundColor: color));

  Future<void> _run(Future<void> Function() fn) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await fn();
    } on AppException catch (err) {
      _toast(err.message);
    } catch (_) {
      _toast('Something went wrong. Try again.');
    } finally {
      if (mounted) setState(() => _busy = false);
      ref.invalidate(plannerProvider);
    }
  }

  // Paid seats are paid on the web calendar (no app-store fee), then confirmed automatically.
  Future<void> _payOnWeb() => _open(context, '$kPlannerWebBase/calendar?event=${widget.e.id}');

  @override
  Widget build(BuildContext context) {
    final e = widget.e;
    final t = context.tokens;
    final price = e.isPaid ? _inr(e.priceInr!) : null;
    String hold() => e.holdUntil == null
        ? ''
        : '${((e.holdUntil!.hour + 11) % 12) + 1}:${e.holdUntil!.minute.toString().padLeft(2, '0')} ${e.holdUntil!.hour < 12 ? 'AM' : 'PM'}';
    Widget note(String text, Color color) => Padding(
          padding: const EdgeInsets.only(bottom: 6),
          child: Text(text, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: color)),
        );
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      if (e.status == 'pending') note("We've received your request. You'll receive an update shortly.", _amber),
      if (e.status == 'waitlisted') note("You're on the waitlist. We'll let you know as soon as a seat opens.", _amber),
      if (e.status == 'awaiting_payment' && e.canPay) note('A seat is held for you until ${hold()}. Pay to confirm it.', _amber),
      if (e.status == 'offered' && e.canPay) note('A seat opened up for you! Pay by ${hold()} to confirm it.', _amber),
      if (e.status == 'confirmed') note("You're confirmed. See you there!", _green),
      if (e.status == 'declined') note("Your request wasn't approved this time.", _red),
      if (e.adminNote != null && (e.status == 'confirmed' || e.status == 'declined'))
        Padding(
          padding: const EdgeInsets.only(bottom: 6),
          child: Text(e.adminNote!, style: TextStyle(fontSize: 12, color: t.textSecondary)),
        ),
      Wrap(spacing: 10, runSpacing: 6, crossAxisAlignment: WrapCrossAlignment.center, children: [
        if (e.canPay && price != null)
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: kColorAccent),
            onPressed: _busy ? null : _payOnWeb,
            child: Text('Pay $price to confirm'),
          ),
        if (e.canRequest)
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: t.textPrimary, foregroundColor: t.bgPage),
            onPressed: _busy
                ? null
                : () => _run(() async {
                      if (e.isPaid && !e.full) {
                        await _payOnWeb();
                        return;
                      }
                      final s = await ref.read(plannerServiceProvider).request(e.id);
                      if (!mounted) return;
                      _toast(s == 'waitlisted'
                          ? "You're on the waitlist. We'll let you know if a seat opens."
                          : "Request sent. We'll update you shortly.");
                    }),
            child: _busy
                ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2))
                : Text(e.full
                    ? 'Join waitlist'
                    : e.status == 'declined'
                        ? 'Request again'
                        : price != null
                            ? 'Book · $price'
                            : 'Request Add-on'),
          ),
        if (!e.canRequest && e.requestsClosed && (e.status == 'addon' || e.status == 'declined'))
          Text('Requests closed', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: t.textSecondary)),
        if (e.canWithdraw)
          TextButton(
            onPressed: _busy ? null : () => _run(() => ref.read(plannerServiceProvider).cancel(e.id)),
            child: Text(
              e.status == 'waitlisted'
                  ? 'Leave waitlist'
                  : e.status == 'pending'
                      ? 'Withdraw request'
                      : 'Release seat',
              style: TextStyle(fontSize: 12, color: t.textSecondary, decoration: TextDecoration.underline),
            ),
          ),
      ]),
    ]);
  }
}

class _EventLinks extends ConsumerWidget {
  const _EventLinks({required this.e, required this.todayYear});
  final PlannerEvent e;
  final int todayYear;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = context.tokens;
    final place = [e.venueAddress, e.city].whereType<String>().join(', ');
    final map = e.mapUrl ?? (place.isNotEmpty ? 'https://www.google.com/maps/search/?api=1&query=${Uri.encodeComponent(place)}' : null);
    final link = '$kPlannerWebBase/calendar?event=${e.id}';
    Widget btn(IconData icon, String label, VoidCallback onTap) => OutlinedButton.icon(
          onPressed: onTap,
          icon: Icon(icon, size: 16, color: t.textPrimary),
          label: Text(label, style: TextStyle(fontSize: 12, color: t.textPrimary)),
          style: OutlinedButton.styleFrom(
            side: BorderSide(color: t.borderCard),
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            minimumSize: const Size(0, 34),
          ),
        );
    Future<void> addToCalendar() async {
      try {
        final (name, content) = await ref.read(plannerServiceProvider).ics(e.id);
        final dir = await getTemporaryDirectory();
        final file = File('${dir.path}/$name');
        await file.writeAsString(content);
        await Share.shareXFiles([XFile(file.path, mimeType: 'text/calendar')], subject: e.title);
      } catch (_) {
        if (!context.mounted) return;
        final end = e.end.add(const Duration(days: 1));
        String ymd(DateTime d) => _iso(d).replaceAll('-', '');
        await _open(
          context,
          'https://calendar.google.com/calendar/render?action=TEMPLATE&text=${Uri.encodeComponent(e.title)}'
          '&dates=${ymd(e.start)}/${ymd(end)}${place.isNotEmpty ? '&location=${Uri.encodeComponent(place)}' : ''}'
          '&details=${Uri.encodeComponent(link)}',
        );
      }
    }

    return Wrap(spacing: 8, runSpacing: 8, children: [
      if (map != null) btn(Icons.directions_outlined, 'Directions', () => _open(context, map)),
      btn(Icons.event_available_outlined, 'Add to calendar', addToCalendar),
      btn(Icons.share_outlined, 'Share', () {
        Share.share('Join me at ${e.title} (${_rangeLabel(e.startDate, e.endDate, todayYear)}) — TBT\n$link', subject: e.title);
      }),
    ]);
  }
}

class _PastMedia extends StatelessWidget {
  const _PastMedia({required this.e, required this.open});
  final PlannerEvent e;
  final bool open;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final photos = open ? e.photoUrls : e.photoUrls.take(4).toList();
    return Padding(
      padding: const EdgeInsets.only(top: 10),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        if (e.recordingUrl != null)
          FilledButton.icon(
            style: FilledButton.styleFrom(backgroundColor: kColorAccent),
            onPressed: () => _open(context, e.recordingUrl!),
            icon: const Icon(Icons.play_circle_outline, size: 18),
            label: const Text('Watch the replay'),
          ),
        if (photos.isNotEmpty) ...[
          const SizedBox(height: 10),
          Text('PHOTOS', style: TextStyle(fontSize: 11, letterSpacing: 2, fontWeight: FontWeight.w800, color: t.textMuted)),
          const SizedBox(height: 6),
          GridView.count(
            crossAxisCount: 4,
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            mainAxisSpacing: 6,
            crossAxisSpacing: 6,
            children: [
              for (final p in photos)
                GestureDetector(
                  onTap: () => _open(context, p),
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(8),
                    child: CachedNetworkImage(imageUrl: p, fit: BoxFit.cover),
                  ),
                ),
            ],
          ),
        ],
      ]),
    );
  }
}

class _StatusPill extends StatelessWidget {
  const _StatusPill({required this.status});
  final String status;

  @override
  Widget build(BuildContext context) {
    final (label, color) = _statusLabel(status);
    return _Pill(label: label, color: color);
  }
}

class _Pill extends StatelessWidget {
  const _Pill({required this.label, required this.color, this.icon});
  final String label;
  final Color color;
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(99),
        border: Border.all(color: color.withValues(alpha: 0.3)),
      ),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        if (icon != null) ...[Icon(icon, size: 11, color: color), const SizedBox(width: 3)],
        Text(label, style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: color)),
      ]),
    );
  }
}
