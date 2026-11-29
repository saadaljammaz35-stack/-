import 'dart:convert';

import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'api.dart';

/// UI dictionaries are the web app's (packages/localization), copied by scripts/export_messages.py.
class Dictionary {
  Dictionary(this.locale, this._ui, this._engine);
  final String locale;
  final Map<String, dynamic> _ui;
  final Map<String, dynamic> _engine;

  static Future<Dictionary> load(String locale, {AssetBundle? bundle}) async {
    final b = bundle ?? rootBundle;
    // Decode directly: AssetBundle.loadString hands strings over 50 KB to a background
    // isolate, which is unnecessary for a one-off dictionary read.
    Future<Map<String, dynamic>> read(String path) async =>
        jsonDecode(utf8.decode((await b.load(path)).buffer.asUint8List())) as Map<String, dynamic>;
    final ui = await read('assets/i18n/$locale.json');
    final eng = await read('assets/i18n/engine-messages.json');
    return Dictionary(locale, ui, (eng['messages'] as Map<String, dynamic>?) ?? {});
  }

  /// `t('levels.high_risk')`, with `{name}` placeholders filled from [params].
  String t(String key, [Map<String, Object?> params = const {}]) {
    dynamic node = _ui;
    for (final part in key.split('.')) {
      if (node is Map<String, dynamic> && node.containsKey(part)) {
        node = node[part];
      } else {
        return key;
      }
    }
    var s = node is String ? node : key;
    params.forEach((k, v) => s = s.replaceAll('{$k}', '$v'));
    return s;
  }

  /// Bilingual engine evidence text for a code such as `language.urgency`.
  String engine(String code) {
    final m = _engine[code];
    if (m is Map<String, dynamic>) return (m[locale] ?? m['en'] ?? code) as String;
    return code;
  }

  /// Picks the right language from a {"ar": ..., "en": ...} object returned by the API.
  String bi(Object? v) {
    if (v is Map) return (v[locale] ?? v['en'] ?? '').toString();
    return v?.toString() ?? '';
  }
}

class AppState extends ChangeNotifier {
  AppState(this.api);
  final Api api;

  String locale = 'ar';
  ThemeMode themeMode = ThemeMode.system;
  Dictionary? dict;
  Map<String, dynamic>? user;
  bool ready = false;

  static const _kLocale = 'bayyinah_locale';
  static const _kTheme = 'bayyinah_theme';

  Future<void> init({AssetBundle? bundle}) async {
    try {
      final p = await SharedPreferences.getInstance();
      locale = p.getString(_kLocale) ?? locale;
      themeMode = ThemeMode.values.firstWhere((m) => m.name == p.getString(_kTheme), orElse: () => ThemeMode.system);
    } catch (_) {/* preferences unavailable: keep defaults */}
    dict = await Dictionary.load(locale, bundle: bundle);
    await api.init();
    if (api.signedIn) {
      try {
        user = await api.get('/auth/me') as Map<String, dynamic>;
      } on ApiException {
        user = null; // expired or revoked token: sign in again
      }
    }
    ready = true;
    notifyListeners();
  }

  String t(String key, [Map<String, Object?> params = const {}]) => dict?.t(key, params) ?? key;

  Future<void> setLocale(String l) async {
    locale = l;
    dict = await Dictionary.load(l);
    try {
      (await SharedPreferences.getInstance()).setString(_kLocale, l);
    } catch (_) {}
    notifyListeners();
  }

  Future<void> setTheme(ThemeMode m) async {
    themeMode = m;
    try {
      (await SharedPreferences.getInstance()).setString(_kTheme, m.name);
    } catch (_) {}
    notifyListeners();
  }

  void signedIn(Map<String, dynamic> u) {
    user = u;
    notifyListeners();
  }

  Future<void> signOut() async {
    await api.logout();
    user = null;
    notifyListeners();
  }

  /// Localised, user-facing message for an API error (never raw server text for unknown codes).
  String errorText(Object e) {
    if (e is ApiException) {
      if (e.code == 'network_error') return t('common.errorNetwork');
      final k = 'errors.${e.code}';
      final s = t(k);
      if (s != k) return s;
      final a = t('auth.errors.${e.code}');
      if (a != 'auth.errors.${e.code}') return a;
    }
    return t('common.errorGeneric');
  }
}

/// Gives widgets access to [AppState] and rebuilds them when it changes.
class AppScope extends InheritedNotifier<AppState> {
  const AppScope({super.key, required AppState state, required super.child}) : super(notifier: state);

  static AppState of(BuildContext context) => context.dependOnInheritedWidgetOfExactType<AppScope>()!.notifier!;
}

// ── Brand ────────────────────────────────────────────────────────────────────
class Brand {
  static const navy = Color(0xFF073344);
  static const deepNavy = Color(0xFF041C28);
  static const mint = Color(0xFF12DCB2);
  static const softMint = Color(0xFFA8F4E4);
  static const lightBg = Color(0xFFF6F8FA);
  static const warning = Color(0xFFF59E0B);
  static const danger = Color(0xFFDC4545);
}

ThemeData buildTheme(Brightness b) {
  final dark = b == Brightness.dark;
  final scheme = ColorScheme.fromSeed(
    seedColor: Brand.navy,
    brightness: b,
    primary: dark ? Brand.mint : Brand.navy,
    onPrimary: dark ? Brand.deepNavy : Colors.white,
    secondary: dark ? Brand.softMint : const Color(0xFF0B7A66),
    surface: dark ? const Color(0xFF0A2633) : Colors.white,
    error: Brand.danger,
  );
  return ThemeData(
    colorScheme: scheme,
    scaffoldBackgroundColor: dark ? Brand.deepNavy : Brand.lightBg,
    useMaterial3: true,
    appBarTheme: AppBarTheme(
      backgroundColor: dark ? Brand.deepNavy : Brand.lightBg,
      foregroundColor: dark ? Colors.white : Brand.navy,
      elevation: 0,
      centerTitle: false,
    ),
    cardTheme: CardThemeData(
      elevation: 0,
      color: scheme.surface,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(18),
        side: BorderSide(color: dark ? const Color(0xFF1C3D4C) : const Color(0xFFE3E8EE)),
      ),
    ),
    inputDecorationTheme: InputDecorationTheme(
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(14)),
      filled: true,
      fillColor: dark ? const Color(0xFF0E2E3D) : Colors.white,
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        minimumSize: const Size(48, 52),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
      ),
    ),
  );
}

/// Risk level presentation: always icon + label, never colour alone; low risk is not green
/// (it is not a guarantee of safety).
class LevelStyle {
  const LevelStyle(this.icon, this.light, this.dark);
  final IconData icon;
  final Color light;
  final Color dark;

  Color ink(BuildContext c) => Theme.of(c).brightness == Brightness.dark ? dark : light;

  static LevelStyle of(String? level) => switch (level) {
        'high_risk' => const LevelStyle(Icons.gpp_bad_outlined, Color(0xFFB42318), Color(0xFFFF9C94)),
        'needs_verification' => const LevelStyle(Icons.help_outline, Color(0xFF92400E), Color(0xFFFBBF24)),
        'low_risk' => const LevelStyle(Icons.shield_outlined, Color(0xFF1D5FB0), Color(0xFF8AB8FF)),
        'analysis_unavailable' => const LevelStyle(Icons.cloud_off_outlined, Color(0xFF475569), Color(0xFFCBD5E1)),
        _ => const LevelStyle(Icons.hourglass_empty, Color(0xFF475569), Color(0xFFCBD5E1)),
      };
}

class LevelBadge extends StatelessWidget {
  const LevelBadge({super.key, required this.level, this.large = false});
  final String? level;
  final bool large;

  @override
  Widget build(BuildContext context) {
    final s = LevelStyle.of(level);
    final ink = s.ink(context);
    final label = AppScope.of(context).t('levels.${level ?? 'pending'}');
    return Semantics(
      label: label,
      excludeSemantics: true,
      child: Container(
        padding: EdgeInsets.symmetric(horizontal: large ? 14 : 10, vertical: large ? 8 : 4),
        decoration: BoxDecoration(color: ink.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(999)),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          Icon(s.icon, size: large ? 22 : 16, color: ink),
          const SizedBox(width: 6),
          Text(label, style: TextStyle(color: ink, fontWeight: FontWeight.w600, fontSize: large ? 17 : 13)),
        ]),
      ),
    );
  }
}
