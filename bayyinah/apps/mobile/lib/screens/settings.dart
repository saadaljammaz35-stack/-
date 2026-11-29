import 'package:material_ui/material_ui.dart';

import '../app_state.dart';

class SettingsTab extends StatefulWidget {
  const SettingsTab({super.key});

  @override
  State<SettingsTab> createState() => _SettingsTabState();
}

class _SettingsTabState extends State<SettingsTab> {
  TextEditingController? _server;
  String? _msg;

  @override
  void dispose() {
    _server?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final s = AppScope.of(context);
    final theme = Theme.of(context);
    _server ??= TextEditingController(text: s.api.baseUrl);
    final insecure = Uri.tryParse(s.api.baseUrl)?.isScheme('http') ?? false;
    return ListView(padding: const EdgeInsets.all(16), children: [
      Text(s.t('settings.title'), style: theme.textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.bold)),
      const SizedBox(height: 12),
      Card(
        child: Column(children: [
          ListTile(
            leading: const Icon(Icons.person_outline),
            title: Text(s.user?['display_name'] as String? ?? ''),
            subtitle: Text(s.user?['email'] as String? ?? '', textDirection: TextDirection.ltr),
          ),
          ListTile(
            leading: const Icon(Icons.translate),
            title: Text(s.t('settings.language')),
            trailing: SegmentedButton<String>(
              segments: const [ButtonSegment(value: 'ar', label: Text('العربية')), ButtonSegment(value: 'en', label: Text('English'))],
              selected: {s.locale},
              onSelectionChanged: (v) => s.setLocale(v.first),
            ),
          ),
          ListTile(
            leading: const Icon(Icons.contrast),
            title: Text(s.t('settings.theme')),
            subtitle: Padding(
              padding: const EdgeInsets.only(top: 8),
              child: SegmentedButton<ThemeMode>(
                segments: [
                  ButtonSegment(value: ThemeMode.system, label: Text(s.t('nav.themeSystem'))),
                  ButtonSegment(value: ThemeMode.light, label: Text(s.t('nav.themeLight'))),
                  ButtonSegment(value: ThemeMode.dark, label: Text(s.t('nav.themeDark'))),
                ],
                selected: {s.themeMode},
                onSelectionChanged: (v) => s.setTheme(v.first),
              ),
            ),
          ),
        ]),
      ),
      Card(
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            TextField(
              controller: _server,
              keyboardType: TextInputType.url,
              textDirection: TextDirection.ltr,
              decoration: InputDecoration(labelText: s.t('mobile.server'), helperText: s.t('mobile.serverHint'), helperMaxLines: 2),
            ),
            if (insecure) Padding(padding: const EdgeInsets.only(top: 6), child: Text(s.t('mobile.insecure'), style: TextStyle(color: LevelStyle.of('needs_verification').ink(context)))),
            const SizedBox(height: 8),
            FilledButton.tonal(
              onPressed: () async {
                try {
                  await s.api.setBaseUrl(_server!.text);
                  setState(() => _msg = s.t('common.saved'));
                } catch (e) {
                  setState(() => _msg = s.errorText(e));
                }
              },
              child: Text(s.t('common.save')),
            ),
            if (_msg != null) Padding(padding: const EdgeInsets.only(top: 6), child: Text(_msg!)),
          ]),
        ),
      ),
      Card(
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(s.t('mobile.about'), style: theme.textTheme.titleMedium),
            const SizedBox(height: 6),
            Text(s.t('mobile.aboutText')),
            const SizedBox(height: 6),
            Text(s.t('mobile.callNote'), style: theme.textTheme.bodySmall),
            const SizedBox(height: 6),
            Text('${s.t('mobile.version')} 1.0.0', style: theme.textTheme.bodySmall),
          ]),
        ),
      ),
      const SizedBox(height: 8),
      OutlinedButton.icon(onPressed: s.signOut, icon: const Icon(Icons.logout), label: Text(s.t('nav.logout'))),
    ]);
  }
}
