import 'package:material_ui/material_ui.dart';

import '../app_state.dart';
import 'result.dart';

class HistoryTab extends StatefulWidget {
  const HistoryTab({super.key});

  @override
  State<HistoryTab> createState() => _HistoryTabState();
}

class _HistoryTabState extends State<HistoryTab> {
  final List<Map<String, dynamic>> _items = [];
  String? _cursor;
  bool _loading = false;
  bool _loaded = false;
  String? _error;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (!_loaded) {
      _loaded = true;
      _load(reset: true);
    }
  }

  Future<void> _load({bool reset = false}) async {
    final s = AppScope.of(context);
    setState(() => _loading = true);
    try {
      final r = await s.api.get('/analyses', {'limit': '20', if (!reset && _cursor != null) 'cursor': _cursor!}) as Map<String, dynamic>;
      setState(() {
        if (reset) _items.clear();
        _items.addAll((r['items'] as List).cast<Map<String, dynamic>>());
        _cursor = r['next_cursor'] as String?;
        _error = null;
      });
    } catch (e) {
      setState(() => _error = s.errorText(e));
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = AppScope.of(context);
    final loc = MaterialLocalizations.of(context);
    return RefreshIndicator(
      onRefresh: () => _load(reset: true),
      child: ListView(padding: const EdgeInsets.all(16), children: [
        Text(s.t('history.title'), style: Theme.of(context).textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.bold)),
        const SizedBox(height: 12),
        if (_error != null) Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
        if (!_loading && _items.isEmpty && _error == null) Text(s.t('app.noAnalyses')),
        for (final a in _items)
          Card(
            child: ListTile(
              title: Text(a['title'] as String? ?? s.t('kinds.${a['kind']}')),
              subtitle: Text(
                '${s.t('status.${a['status']}')} · ${loc.formatShortDate(DateTime.parse(a['created_at'] as String).toLocal())}',
              ),
              trailing: a['risk_level'] == null ? null : LevelBadge(level: a['risk_level'] as String),
              onTap: () async {
                await Navigator.of(context).push(MaterialPageRoute(builder: (_) => ResultScreen(caseId: a['id'] as String)));
                if (mounted) _load(reset: true);
              },
            ),
          ),
        if (_loading) const Padding(padding: EdgeInsets.all(16), child: Center(child: CircularProgressIndicator())),
        if (!_loading && _cursor != null) TextButton(onPressed: _load, child: Text(s.t('history.loadMore'))),
      ]),
    );
  }
}
