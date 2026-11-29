import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../app_state.dart';
import 'trust.dart';

const _terminal = {'completed', 'failed', 'cancelled'};

class ResultScreen extends StatefulWidget {
  const ResultScreen({super.key, required this.caseId});
  final String caseId;

  @override
  State<ResultScreen> createState() => _ResultScreenState();
}

class _ResultScreenState extends State<ResultScreen> {
  Map<String, dynamic>? _case;
  Map<String, dynamic>? _evidence;
  String? _error;
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _poll());
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Future<void> _poll() async {
    final s = AppScope.of(context);
    try {
      final c = await s.api.get('/analyses/${widget.caseId}') as Map<String, dynamic>;
      Map<String, dynamic>? ev;
      if (_terminal.contains(c['status'])) {
        ev = await s.api.get('/analyses/${widget.caseId}/evidence') as Map<String, dynamic>;
      } else {
        _timer = Timer(const Duration(milliseconds: 1500), _poll);
      }
      if (mounted) {
        setState(() {
          _case = c;
          _evidence = ev ?? _evidence;
          _error = null;
        });
      }
    } catch (e) {
      if (mounted) setState(() => _error = s.errorText(e));
    }
  }

  Future<void> _delete() async {
    final s = AppScope.of(context);
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(s.t('result.deleteAnalysis')),
        content: Text(s.t('result.deleteConfirm')),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(s.t('common.cancel'))),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: Brand.danger, foregroundColor: Colors.white),
            onPressed: () => Navigator.pop(ctx, true),
            child: Text(s.t('common.delete')),
          ),
        ],
      ),
    );
    if (ok != true) return;
    try {
      await s.api.delete('/analyses/${widget.caseId}');
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.t('result.deleted'))));
        Navigator.of(context).pop();
      }
    } catch (e) {
      if (mounted) setState(() => _error = s.errorText(e));
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = AppScope.of(context);
    final c = _case;
    return Scaffold(
      appBar: AppBar(
        title: Text(s.t('result.title')),
        actions: [
          if (c != null && _terminal.contains(c['status']))
            IconButton(tooltip: s.t('result.deleteAnalysis'), onPressed: _delete, icon: const Icon(Icons.delete_outline)),
        ],
      ),
      body: _error != null && c == null
          ? Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(_error!)))
          : c == null
              ? const Center(child: CircularProgressIndicator())
              : !_terminal.contains(c['status'])
                  ? _Progress(c: c)
                  : ResultBody(analysis: c, evidence: _evidence, onVerify: () => showVerifySheet(context, caseId: widget.caseId)),
    );
  }
}

class _Progress extends StatelessWidget {
  const _Progress({required this.c});
  final Map<String, dynamic> c;

  @override
  Widget build(BuildContext context) {
    final s = AppScope.of(context);
    final jobs = (c['jobs'] as List? ?? []).cast<Map<String, dynamic>>();
    final running = jobs.where((j) => j['status'] != 'succeeded').toList();
    final job = running.isNotEmpty ? running.first : (jobs.isNotEmpty ? jobs.last : null);
    final progress = job == null ? null : ((job['progress'] as num?) ?? 0) / 100;
    final stage = job?['stage'] as String?;
    return Padding(
      padding: const EdgeInsets.all(24),
      child: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text(s.t('scan.progressTitle'), textAlign: TextAlign.center, style: Theme.of(context).textTheme.titleLarge),
        const SizedBox(height: 20),
        Semantics(
          label: s.t('scan.progressTitle'),
          value: progress == null ? null : '${(progress * 100).round()}%',
          child: LinearProgressIndicator(value: progress, minHeight: 8, borderRadius: BorderRadius.circular(8)),
        ),
        const SizedBox(height: 12),
        if (stage != null) Text(s.t('scan.stages.$stage'), textAlign: TextAlign.center),
        const SizedBox(height: 24),
        OutlinedButton(
          onPressed: () => s.api.post('/analyses/${c['id']}/cancel').catchError((_) => null),
          child: Text(s.t('scan.cancelAnalysis')),
        ),
      ]),
    );
  }
}

/// Renders a completed analysis: decision, the five separate measures, reasons, actions, evidence.
class ResultBody extends StatelessWidget {
  const ResultBody({super.key, required this.analysis, this.evidence, this.onVerify});
  final Map<String, dynamic> analysis;
  final Map<String, dynamic>? evidence;
  final VoidCallback? onVerify;

  @override
  Widget build(BuildContext context) {
    final s = AppScope.of(context);
    final d = s.dict!;
    final sum = analysis['summary'] as Map<String, dynamic>?;
    final decision = sum?['decision'] as Map<String, dynamic>?;
    final level = (decision?['level'] ?? analysis['risk_level'] ?? 'analysis_unavailable') as String;
    final indicator = decision?['indicator'] as num?;
    final isProb = decision?['indicator_is_probability'] == true;
    final reasons = (sum?['reasons'] as List? ?? []).cast<Map<String, dynamic>>();
    final actions = (sum?['recommended_actions'] as List? ?? []).cast<Map<String, dynamic>>();
    final missing = ((sum?['evidence_coverage'] as Map?)?['missing'] as List? ?? []).cast<Map<String, dynamic>>();
    final items = (evidence?['evidence'] as List? ?? []).cast<Map<String, dynamic>>();
    final theme = Theme.of(context);

    Widget section(String title, List<Widget> children) => Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(title, style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.bold)),
              const SizedBox(height: 10),
              ...children,
            ]),
          ),
        );

    return ListView(padding: const EdgeInsets.all(16), children: [
      Card(
        child: Padding(
          padding: const EdgeInsets.all(18),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            LevelBadge(level: level, large: true),
            if (level == 'low_risk') ...[const SizedBox(height: 6), Text(s.t('levels.low_risk_note'), style: theme.textTheme.bodySmall)],
            if (indicator != null) ...[
              const SizedBox(height: 14),
              Text('${s.t('result.indicator')}: ${(indicator * 100).round()} / 100', style: theme.textTheme.titleMedium),
              if (!isProb) Text(s.t('result.notProbability'), style: theme.textTheme.bodySmall),
            ],
          ]),
        ),
      ),
      if (sum != null)
        section(s.t('result.measures'), [
          _Measure(label: s.t('result.authenticity'), dim: sum['media_authenticity_risk'] as Map<String, dynamic>?),
          _Measure(label: s.t('result.fraud'), dim: sum['fraud_intent_risk'] as Map<String, dynamic>?),
          _Row(label: s.t('result.identity'),
              value: s.t('result.identityStatus.${(sum['identity_verification'] as Map?)?['status'] ?? 'not_requested'}')),
          _Row(label: s.t('result.coverage'), value: _pct((sum['evidence_coverage'] as Map?)?['score'] as num?)),
          _Row(label: s.t('result.uncertainty'), value: _pct((sum['analysis_uncertainty'] as Map?)?['score'] as num?)),
        ]),
      if (reasons.isNotEmpty) section(s.t('result.reasons'), [for (final r in reasons) _Bullet(d.bi(r['text']))]),
      if (actions.isNotEmpty) section(s.t('result.actions'), [for (final a in actions) _Bullet(d.bi(a['text']))]),
      if (onVerify != null)
        Padding(
          padding: const EdgeInsets.symmetric(vertical: 8),
          child: OutlinedButton.icon(onPressed: onVerify, icon: const Icon(Icons.diversity_3_outlined), label: Text(s.t('result.verifyCta'))),
        ),
      if (items.isNotEmpty)
        section(s.t('result.evidence'), [
          for (final e in items)
            ListTile(
              contentPadding: EdgeInsets.zero,
              leading: Icon(e['severity'] == 'high' ? Icons.error_outline : Icons.info_outline),
              title: Text(d.engine(e['code'] as String)),
              subtitle: Text(_where(e), textDirection: TextDirection.ltr),
            ),
        ]),
      section(s.t('result.missing'), [
        if (missing.isEmpty) Text(s.t('result.missingNone'))
        else
          for (final m in missing)
            _Bullet('${m['engine']} · ${(m['reasons'] as List? ?? []).map((c) => d.engine('$c')).join('، ')}'),
      ]),
      Padding(
        padding: const EdgeInsets.all(8),
        child: Text(s.t('common.notAProbability'), style: theme.textTheme.bodySmall),
      ),
    ]);
  }

  static String _pct(num? v) => v == null ? '—' : '${(v * 100).round()}%';

  static String _where(Map<String, dynamic> e) {
    final parts = <String>[e['engine'] as String? ?? ''];
    if (e['start_ms'] != null) parts.add('${((e['start_ms'] as num) / 1000).toStringAsFixed(1)}–${(((e['end_ms'] ?? e['start_ms']) as num) / 1000).toStringAsFixed(1)} s');
    if (e['span_start'] != null) parts.add('[${e['span_start']}–${e['span_end']}]');
    if (e['score'] != null) parts.add('score ${((e['score'] as num) * 100).round()}');
    return parts.join(' · ');
  }
}

class _Measure extends StatelessWidget {
  const _Measure({required this.label, required this.dim});
  final String label;
  final Map<String, dynamic>? dim;

  @override
  Widget build(BuildContext context) {
    final s = AppScope.of(context);
    final status = dim?['status'] as String? ?? 'unavailable';
    final score = dim?['score'] as num?;
    final value = status == 'ok' && score != null ? '${(score * 100).round()} / 100' : s.t('status.$status');
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        _Row(label: label, value: value),
        if (status == 'ok' && score != null)
          Semantics(
            excludeSemantics: true,
            child: LinearProgressIndicator(value: score.toDouble().clamp(0, 1), minHeight: 6, borderRadius: BorderRadius.circular(6)),
          ),
      ]),
    );
  }
}

class _Row extends StatelessWidget {
  const _Row({required this.label, required this.value});
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 4),
        child: Row(children: [
          Expanded(child: Text(label)),
          const SizedBox(width: 12),
          Flexible(child: Text(value, textAlign: TextAlign.end, style: const TextStyle(fontWeight: FontWeight.w600))),
        ]),
      );
}

class _Bullet extends StatelessWidget {
  const _Bullet(this.text);
  final String text;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 4),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Padding(padding: EdgeInsets.only(top: 7), child: Icon(Icons.circle, size: 6)),
          const SizedBox(width: 10),
          Expanded(child: Text(text)),
        ]),
      );
}
