import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

import '../app_state.dart';

/// Trust Circle: people are added in advance by handing over an invite code in person.
/// A verification request shows a one-time code only on the contact's own device; the
/// caller must read it out. A confirmation is identity evidence, never a safety guarantee.
class TrustTab extends StatefulWidget {
  const TrustTab({super.key});

  @override
  State<TrustTab> createState() => _TrustTabState();
}

class _TrustTabState extends State<TrustTab> {
  Map<String, dynamic>? _contacts;
  Map<String, dynamic>? _requests;
  String? _error;
  String? _invite;
  final _label = TextEditingController();
  final _redeem = TextEditingController();
  bool _loaded = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (!_loaded) {
      _loaded = true;
      _load();
    }
  }

  @override
  void dispose() {
    _label.dispose();
    _redeem.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final s = AppScope.of(context);
    try {
      final c = await s.api.get('/trust/contacts') as Map<String, dynamic>;
      final r = await s.api.get('/trust/requests') as Map<String, dynamic>;
      if (mounted) {
        setState(() {
          _contacts = c;
          _requests = r;
          _error = null;
        });
      }
    } catch (e) {
      if (mounted) setState(() => _error = s.errorText(e));
    }
  }

  Future<void> _act(Future<void> Function() fn) async {
    final s = AppScope.of(context);
    try {
      await fn();
      await _load();
    } catch (e) {
      if (mounted) setState(() => _error = s.errorText(e));
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = AppScope.of(context);
    final theme = Theme.of(context);
    final mine = (_contacts?['contacts'] as List? ?? []).cast<Map<String, dynamic>>();
    final trustedBy = (_contacts?['trusted_by'] as List? ?? []).cast<Map<String, dynamic>>();
    final outgoing = (_requests?['outgoing'] as List? ?? []).cast<Map<String, dynamic>>();
    final incoming = (_requests?['incoming'] as List? ?? []).cast<Map<String, dynamic>>();
    final head = theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.bold);

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(padding: const EdgeInsets.all(16), children: [
        Text(s.t('trust.title'), style: theme.textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.bold)),
        const SizedBox(height: 6),
        Text(s.t('trust.how'), style: theme.textTheme.bodySmall),
        if (_error != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(_error!, style: TextStyle(color: theme.colorScheme.error))),
        const SizedBox(height: 16),
        // Incoming: the code to read out is shown only here, on the contact's device.
        if (incoming.isNotEmpty) ...[
          Text(s.t('trust.incoming'), style: head),
          for (final r in incoming)
            Card(
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(s.t('trust.requestFrom', {'name': r['requester_display_name'] ?? '—'}), style: theme.textTheme.bodySmall),
                  const SizedBox(height: 4),
                  Text(r['summary'] as String? ?? ''),
                  if (r['status'] == 'pending' && r['challenge_code'] != null) ...[
                    const SizedBox(height: 10),
                    Text(s.t('trust.yourCode')),
                    SelectableText(r['challenge_code'] as String,
                        style: theme.textTheme.displaySmall?.copyWith(fontFeatures: const [FontFeature.tabularFigures()], letterSpacing: 6)),
                    Text(s.t('trust.codeOnlyHere'), style: theme.textTheme.bodySmall),
                    const SizedBox(height: 8),
                    Wrap(spacing: 8, children: [
                      FilledButton(onPressed: () => _act(() => s.api.post('/trust/requests/${r['id']}/respond', {'response': 'confirm'})), child: Text(s.t('trust.confirmSent'))),
                      OutlinedButton(onPressed: () => _act(() => s.api.post('/trust/requests/${r['id']}/respond', {'response': 'deny'})), child: Text(s.t('trust.denySent'))),
                    ]),
                  ] else
                    Text(s.t('result.identityStatus.${r['status']}'), style: theme.textTheme.bodySmall),
                ]),
              ),
            ),
          const SizedBox(height: 12),
        ],
        Text(s.t('trust.outgoing'), style: head),
        if (outgoing.isEmpty) Text(s.t('common.none')),
        for (final r in outgoing) _OutgoingCard(r: r, onChanged: _load),
        const SizedBox(height: 8),
        OutlinedButton.icon(
          onPressed: () async {
            await showVerifySheet(context);
            await _load();
          },
          icon: const Icon(Icons.add),
          label: Text(s.t('trust.newRequest')),
        ),
        const Divider(height: 32),
        Text(s.t('trust.contacts'), style: head),
        if (mine.isEmpty) Text(s.t('trust.noContacts')),
        for (final c in mine)
          ListTile(
            contentPadding: EdgeInsets.zero,
            title: Text([c['label'], c['person_display_name']].whereType<String>().join(' · ')),
            subtitle: Text(s.t('trust.states.${c['status']}')),
            trailing: IconButton(
              tooltip: s.t('trust.revoke'),
              icon: const Icon(Icons.person_remove_outlined),
              onPressed: () => _act(() => s.api.delete('/trust/contacts/${c['id']}')),
            ),
          ),
        const SizedBox(height: 8),
        TextField(controller: _label, maxLength: 60, decoration: InputDecoration(labelText: s.t('trust.label'))),
        FilledButton(
          onPressed: () => _act(() async {
            final r = await s.api.post('/trust/contacts', {'label': _label.text.trim()}) as Map<String, dynamic>;
            _label.clear();
            setState(() => _invite = r['invite_code'] as String?);
          }),
          child: Text(s.t('trust.createInvite')),
        ),
        if (_invite != null)
          Card(
            child: ListTile(
              title: SelectableText(_invite!, style: theme.textTheme.headlineSmall, textDirection: TextDirection.ltr),
              subtitle: Text(s.t('trust.inviteNote')),
              trailing: IconButton(
                tooltip: s.t('common.copy'),
                icon: const Icon(Icons.copy),
                onPressed: () => Clipboard.setData(ClipboardData(text: _invite!)),
              ),
            ),
          ),
        const Divider(height: 32),
        Text(s.t('trust.redeemTitle'), style: head),
        TextField(controller: _redeem, textDirection: TextDirection.ltr, decoration: InputDecoration(labelText: s.t('trust.redeemCode'))),
        const SizedBox(height: 8),
        FilledButton.tonal(
          onPressed: () => _act(() async {
            await s.api.post('/trust/contacts/redeem', {'code': _redeem.text.trim()});
            _redeem.clear();
          }),
          child: Text(s.t('trust.redeem')),
        ),
        const SizedBox(height: 12),
        Text(s.t('trust.trustedBy'), style: head),
        if (trustedBy.isEmpty) Text(s.t('common.none')),
        for (final c in trustedBy) ListTile(contentPadding: EdgeInsets.zero, title: Text(c['person_display_name'] as String? ?? '—')),
        const SizedBox(height: 12),
        Text(s.t('trust.noteSafe'), style: theme.textTheme.bodySmall),
      ]),
    );
  }
}

class _OutgoingCard extends StatefulWidget {
  const _OutgoingCard({required this.r, required this.onChanged});
  final Map<String, dynamic> r;
  final Future<void> Function() onChanged;

  @override
  State<_OutgoingCard> createState() => _OutgoingCardState();
}

class _OutgoingCardState extends State<_OutgoingCard> {
  final _code = TextEditingController();
  String? _msg;

  @override
  void dispose() {
    _code.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final s = AppScope.of(context);
    final r = widget.r;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('${r['contact_label'] ?? ''} — ${s.t('result.identityStatus.${r['status']}')}', style: const TextStyle(fontWeight: FontWeight.w600)),
          Text(r['summary'] as String? ?? ''),
          if (r['status'] == 'pending') ...[
            const SizedBox(height: 8),
            TextField(
              controller: _code,
              keyboardType: TextInputType.number,
              textDirection: TextDirection.ltr,
              decoration: InputDecoration(labelText: s.t('trust.enterCode')),
            ),
            const SizedBox(height: 8),
            Wrap(spacing: 8, children: [
              FilledButton(
                onPressed: () async {
                  try {
                    final out = await s.api.post('/trust/requests/${r['id']}/challenge', {'code': _code.text.trim()}) as Map<String, dynamic>;
                    setState(() => _msg = out['matched'] == true ? s.t('trust.match') : s.t('trust.noMatch', {'n': out['attempts_left']}));
                    await widget.onChanged();
                  } catch (e) {
                    setState(() => _msg = s.errorText(e));
                  }
                },
                child: Text(s.t('trust.check')),
              ),
              OutlinedButton(
                onPressed: () async {
                  await s.api.post('/trust/requests/${r['id']}/no-code').catchError((_) => null);
                  await widget.onChanged();
                },
                child: Text(s.t('trust.noCode')),
              ),
            ]),
          ],
          if (_msg != null) Padding(padding: const EdgeInsets.only(top: 6), child: Text(_msg!)),
        ]),
      ),
    );
  }
}

/// Bottom sheet to send a verification request to an existing, active contact
/// (never to a number found in the suspicious message itself).
Future<void> showVerifySheet(BuildContext context, {String? caseId}) async {
  final s = AppScope.of(context);
  final contacts = ((await s.api.get('/trust/contacts') as Map<String, dynamic>)['contacts'] as List)
      .cast<Map<String, dynamic>>()
      .where((c) => c['status'] == 'active')
      .toList();
  if (!context.mounted) return;
  final summary = TextEditingController();
  String? selected = contacts.isEmpty ? null : contacts.first['id'] as String;
  String? error;
  await showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (ctx) => StatefulBuilder(
      builder: (ctx, set) => Padding(
        padding: EdgeInsets.fromLTRB(20, 0, 20, MediaQuery.of(ctx).viewInsets.bottom + 24),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text(s.t('trust.newRequest'), style: Theme.of(ctx).textTheme.titleLarge),
          const SizedBox(height: 12),
          if (contacts.isEmpty)
            Text(s.t('trust.noContacts'))
          else ...[
            DropdownButtonFormField<String>(
              initialValue: selected,
              decoration: InputDecoration(labelText: s.t('trust.contacts')),
              items: [
                for (final c in contacts)
                  DropdownMenuItem(value: c['id'] as String, child: Text([c['label'], c['person_display_name']].whereType<String>().join(' · '))),
              ],
              onChanged: (v) => set(() => selected = v),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: summary,
              maxLength: 280,
              minLines: 2,
              maxLines: 4,
              decoration: InputDecoration(labelText: s.t('trust.summary'), hintText: s.t('trust.summaryPlaceholder')),
            ),
            if (error != null) Text(error!, style: TextStyle(color: Theme.of(ctx).colorScheme.error)),
            FilledButton(
              onPressed: () async {
                try {
                  await s.api.post('/trust/requests', {'contact_id': selected, 'summary': summary.text.trim(), 'case_id': ?caseId}, true);
                  if (ctx.mounted) Navigator.pop(ctx);
                } catch (e) {
                  set(() => error = s.errorText(e));
                }
              },
              child: Text(s.t('trust.send')),
            ),
          ],
        ]),
      ),
    ),
  );
  summary.dispose();
}
