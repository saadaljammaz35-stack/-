import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../app_state.dart';

class AuthScreen extends StatefulWidget {
  const AuthScreen({super.key});

  @override
  State<AuthScreen> createState() => _AuthScreenState();
}

class _AuthScreenState extends State<AuthScreen> {
  final _form = GlobalKey<FormState>();
  final _email = TextEditingController();
  final _password = TextEditingController();
  final _name = TextEditingController();
  bool _register = false;
  bool _terms = false;
  bool _privacy = false;
  bool _minor = false;
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _email.dispose();
    _password.dispose();
    _name.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final s = AppScope.of(context);
    if (!_form.currentState!.validate()) return;
    if (_register && !(_terms && _privacy)) {
      setState(() => _error = s.t('scan.consentRequired'));
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final r = _register
          ? await s.api.register(
              email: _email.text.trim(), password: _password.text, name: _name.text.trim(), locale: s.locale, isMinor: _minor)
          : await s.api.login(_email.text.trim(), _password.text);
      if (r['mfa_required'] == true && mounted) {
        final ok = await _mfa();
        if (!ok) {
          await s.api.setToken(null);
          return;
        }
      }
      s.signedIn(r['user'] as Map<String, dynamic>);
    } catch (e) {
      setState(() => _error = e is ApiException && e.code == 'network_error'
          ? '${s.errorText(e)}\n${s.t('mobile.needServer')}\n${s.t('mobile.triedAddress')}: ${s.api.baseUrl}'
          : s.errorText(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _serverDialog() async {
    final s = AppScope.of(context);
    final ctrl = TextEditingController(text: s.api.baseUrl);
    String? status;
    await showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, set) => AlertDialog(
          title: Text(s.t('mobile.serverSettings')),
          content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            TextField(
              controller: ctrl,
              keyboardType: TextInputType.url,
              textDirection: TextDirection.ltr,
              decoration: InputDecoration(labelText: s.t('mobile.server'), helperText: s.t('mobile.serverHint'), helperMaxLines: 3),
            ),
            if (status != null) Padding(padding: const EdgeInsets.only(top: 10), child: Text(status!)),
          ]),
          actions: [
            TextButton(
              onPressed: () async {
                try {
                  await s.api.setBaseUrl(ctrl.text);
                  final ok = await s.api.ping();
                  set(() => status = ok ? s.t('mobile.connectionOk') : s.t('mobile.connectionFail'));
                } catch (e) {
                  set(() => status = s.errorText(e));
                }
              },
              child: Text(s.t('mobile.testConnection')),
            ),
            FilledButton(
              onPressed: () async {
                try {
                  await s.api.setBaseUrl(ctrl.text);
                  if (ctx.mounted) Navigator.pop(ctx);
                } catch (e) {
                  set(() => status = s.errorText(e));
                }
              },
              child: Text(s.t('common.save')),
            ),
          ],
        ),
      ),
    );
    ctrl.dispose();
    if (mounted) setState(() => _error = null);
  }

  Future<bool> _mfa() async {
    final s = AppScope.of(context);
    final code = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) {
        String? err;
        return StatefulBuilder(
          builder: (ctx, set) => AlertDialog(
            title: Text(s.t('auth.mfaTitle')),
            content: TextField(
              controller: code,
              keyboardType: TextInputType.number,
              maxLength: 6,
              autofillHints: const [AutofillHints.oneTimeCode],
              decoration: InputDecoration(labelText: s.t('auth.mfaCode'), errorText: err),
            ),
            actions: [
              TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(s.t('common.cancel'))),
              FilledButton(
                onPressed: () async {
                  try {
                    await s.api.post('/auth/mfa/verify', {'code': code.text.trim()});
                    if (ctx.mounted) Navigator.pop(ctx, true);
                  } on ApiException catch (e) {
                    set(() => err = s.errorText(e));
                  }
                },
                child: Text(s.t('auth.mfaSubmit')),
              ),
            ],
          ),
        );
      },
    );
    code.dispose();
    return ok ?? false;
  }

  @override
  Widget build(BuildContext context) {
    final s = AppScope.of(context);
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 460),
              child: Form(
                key: _form,
                child: AutofillGroup(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                    Center(
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
                        decoration: BoxDecoration(color: const Color(0xFFF9FBFD), borderRadius: BorderRadius.circular(16)),
                        child: Row(mainAxisSize: MainAxisSize.min, children: [
                          Image.asset('assets/brand/bayyinah-mark.png', height: 44, semanticLabel: 'BAYYINAH'),
                          const SizedBox(width: 8),
                          Image.asset('assets/brand/bayyinah-wordmark.png', height: 38, excludeFromSemantics: true),
                        ]),
                      ),
                    ),
                    const SizedBox(height: 12),
                    Text(s.locale == 'ar' ? 'الحقيقة قبل الثقة' : 'Truth Before Trust',
                        textAlign: TextAlign.center, style: Theme.of(context).textTheme.titleMedium),
                    const SizedBox(height: 28),
                    Text(_register ? s.t('auth.registerTitle') : s.t('auth.loginTitle'),
                        style: Theme.of(context).textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.bold)),
                    const SizedBox(height: 16),
                    if (_register) ...[
                      TextFormField(
                        controller: _name,
                        decoration: InputDecoration(labelText: s.t('auth.displayName')),
                        autofillHints: const [AutofillHints.name],
                        validator: (v) => (v == null || v.trim().isEmpty) ? s.t('scan.consentRequired') : null,
                      ),
                      const SizedBox(height: 12),
                    ],
                    TextFormField(
                      controller: _email,
                      keyboardType: TextInputType.emailAddress,
                      textDirection: TextDirection.ltr,
                      autofillHints: const [AutofillHints.email],
                      decoration: InputDecoration(labelText: s.t('auth.email')),
                      validator: (v) => (v == null || !v.contains('@')) ? s.t('auth.email') : null,
                    ),
                    const SizedBox(height: 12),
                    TextFormField(
                      controller: _password,
                      obscureText: true,
                      textDirection: TextDirection.ltr,
                      autofillHints: [_register ? AutofillHints.newPassword : AutofillHints.password],
                      decoration: InputDecoration(labelText: s.t('auth.password'), helperText: _register ? s.t('auth.passwordHint') : null, helperMaxLines: 3),
                      validator: (v) => (v == null || v.length < (_register ? 10 : 1)) ? s.t('auth.passwordHint') : null,
                    ),
                    if (_register) ...[
                      CheckboxListTile(value: _terms, onChanged: (v) => setState(() => _terms = v!), title: Text(s.t('auth.acceptTerms')), controlAffinity: ListTileControlAffinity.leading, contentPadding: EdgeInsets.zero),
                      CheckboxListTile(value: _privacy, onChanged: (v) => setState(() => _privacy = v!), title: Text(s.t('auth.acceptPrivacy')), controlAffinity: ListTileControlAffinity.leading, contentPadding: EdgeInsets.zero),
                      CheckboxListTile(value: _minor, onChanged: (v) => setState(() => _minor = v!), title: Text(s.t('auth.isMinor')), controlAffinity: ListTileControlAffinity.leading, contentPadding: EdgeInsets.zero),
                      if (_minor) Text(s.t('mobile.minorNote'), style: Theme.of(context).textTheme.bodySmall),
                    ],
                    if (_error != null)
                      Padding(
                        padding: const EdgeInsets.only(top: 12),
                        child: Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
                      ),
                    const SizedBox(height: 20),
                    FilledButton(
                      onPressed: _busy ? null : _submit,
                      child: _busy
                          ? const SizedBox.square(dimension: 22, child: CircularProgressIndicator(strokeWidth: 2.4))
                          : Text(_register ? s.t('auth.submitRegister') : s.t('auth.submitLogin')),
                    ),
                    TextButton(
                      onPressed: () => setState(() {
                        _register = !_register;
                        _error = null;
                      }),
                      child: Text(_register ? s.t('auth.haveAccount') : s.t('auth.noAccount')),
                    ),
                    TextButton.icon(
                      onPressed: () => s.setLocale(s.locale == 'ar' ? 'en' : 'ar'),
                      icon: const Icon(Icons.translate),
                      label: Text(s.t('nav.language')),
                    ),
                    TextButton.icon(
                      onPressed: _serverDialog,
                      icon: const Icon(Icons.dns_outlined),
                      label: Text(s.t('mobile.serverSettings')),
                    ),
                  ]),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
