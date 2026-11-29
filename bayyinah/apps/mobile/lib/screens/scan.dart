import 'dart:io';

import 'package:file_picker/file_picker.dart';
import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../app_state.dart';
import 'result.dart';

const _kinds = ['text', 'link', 'audio', 'image', 'video'];
const _icons = {
  'text': Icons.sms_outlined,
  'link': Icons.link,
  'audio': Icons.graphic_eq,
  'image': Icons.image_outlined,
  'video': Icons.videocam_outlined,
};

class ScanTab extends StatefulWidget {
  const ScanTab({super.key});

  @override
  State<ScanTab> createState() => _ScanTabState();
}

class _ScanTabState extends State<ScanTab> {
  String _kind = 'text';
  final _value = TextEditingController();
  PlatformFile? _file;
  bool _consent = false;
  bool _busy = false;
  double? _upload;
  String? _error;

  @override
  void dispose() {
    _value.dispose();
    super.dispose();
  }

  Future<void> _pick() async {
    final type = switch (_kind) { 'audio' => FileType.audio, 'image' => FileType.image, _ => FileType.video };
    final files = await FilePicker.pickFiles(type: type);
    if (files.isNotEmpty) setState(() => _file = files.first);
  }

  Future<void> _start() async {
    final s = AppScope.of(context);
    final textual = _kind == 'text' || _kind == 'link';
    if (!_consent) return setState(() => _error = s.t('scan.consentRequired'));
    if (textual && _value.text.trim().isEmpty) return setState(() => _error = s.t('scan.textPlaceholder'));
    if (!textual && _file?.path == null) return setState(() => _error = s.t('mobile.noFile'));
    setState(() {
      _busy = true;
      _error = null;
      _upload = null;
    });
    String? caseId;
    try {
      final c = await s.api.post('/analyses', {'kind': _kind, 'consent_processing': true}, true) as Map<String, dynamic>;
      caseId = c['id'] as String;
      if (textual) {
        await s.api.post('/analyses/$caseId/content', {'kind': _kind, 'value': _value.text.trim()});
      } else {
        await s.api.upload('/analyses/$caseId/upload', File(_file!.path!), _file!.name, (p) => setState(() => _upload = p));
      }
      await s.api.post('/analyses/$caseId/start', null, true);
      if (!mounted) return;
      _value.clear();
      setState(() {
        _file = null;
        _consent = false;
      });
      await Navigator.of(context).push(MaterialPageRoute(builder: (_) => ResultScreen(caseId: caseId!)));
    } catch (e) {
      // Do not leave an orphan draft (and an uploaded file) behind on failure.
      if (caseId != null) {
        try {
          await s.api.delete('/analyses/$caseId');
        } catch (_) {}
      }
      if (mounted) setState(() => _error = s.errorText(e));
    } finally {
      if (mounted) {
        setState(() {
          _busy = false;
          _upload = null;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = AppScope.of(context);
    final textual = _kind == 'text' || _kind == 'link';
    return ListView(padding: const EdgeInsets.all(20), children: [
      Text(s.t('scan.title'), style: Theme.of(context).textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.bold)),
      const SizedBox(height: 4),
      Text(s.t('scan.choose'), style: Theme.of(context).textTheme.bodyMedium),
      const SizedBox(height: 16),
      Wrap(spacing: 8, runSpacing: 8, children: [
        for (final k in _kinds)
          ChoiceChip(
            avatar: Icon(_icons[k], size: 18),
            label: Text(s.t('kinds.$k')),
            selected: _kind == k,
            onSelected: _busy
                ? null
                : (_) => setState(() {
                      _kind = k;
                      _file = null;
                      _error = null;
                    }),
          ),
      ]),
      const SizedBox(height: 8),
      Text(s.t('scan.${_kind}Desc'), style: Theme.of(context).textTheme.bodySmall),
      const SizedBox(height: 16),
      if (textual)
        TextField(
          controller: _value,
          minLines: _kind == 'text' ? 5 : 1,
          maxLines: _kind == 'text' ? 12 : 3,
          maxLength: 20000,
          keyboardType: _kind == 'link' ? TextInputType.url : TextInputType.multiline,
          textDirection: _kind == 'link' ? TextDirection.ltr : null,
          decoration: InputDecoration(hintText: _kind == 'link' ? s.t('scan.linkPlaceholder') : s.t('scan.textPlaceholder')),
        )
      else
        Card(
          child: ListTile(
            leading: Icon(_icons[_kind]),
            title: Text(_file?.name ?? s.t('mobile.noFile'), maxLines: 2, overflow: TextOverflow.ellipsis),
            subtitle: Text(s.t('scan.limits'), style: Theme.of(context).textTheme.bodySmall),
            trailing: OutlinedButton(onPressed: _busy ? null : _pick, child: Text(s.t('mobile.pickFile'))),
          ),
        ),
      if (_kind == 'link') Text(s.t('mobile.linkSafe'), style: Theme.of(context).textTheme.bodySmall),
      if (_kind == 'audio') ...[
        Text(s.t('mobile.noRecording'), style: Theme.of(context).textTheme.bodySmall),
        Text(s.t('mobile.callNote'), style: Theme.of(context).textTheme.bodySmall),
      ],
      const SizedBox(height: 8),
      CheckboxListTile(
        value: _consent,
        onChanged: _busy ? null : (v) => setState(() => _consent = v!),
        title: Text(s.t('scan.consent'), style: Theme.of(context).textTheme.bodyMedium),
        controlAffinity: ListTileControlAffinity.leading,
        contentPadding: EdgeInsets.zero,
      ),
      if (_error != null) Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
      if (_upload != null) ...[
        const SizedBox(height: 8),
        LinearProgressIndicator(value: _upload),
        Text(s.t('scan.uploading', {'percent': (_upload! * 100).round()})),
      ],
      const SizedBox(height: 12),
      FilledButton.icon(
        onPressed: _busy ? null : _start,
        icon: _busy ? const SizedBox.square(dimension: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.play_arrow),
        label: Text(s.t('scan.start')),
      ),
    ]);
  }
}

/// Exposed for tests.
String linkPreview(String url) => defangUrl(url);
