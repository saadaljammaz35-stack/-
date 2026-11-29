import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

/// Default API origin. Override at build time:
///   flutter build apk --dart-define=BAYYINAH_API_URL=https://api.example.org
/// The Android emulator reaches the host machine at 10.0.2.2.
const String kBuildApiUrl = String.fromEnvironment('BAYYINAH_API_URL');

String defaultApiUrl() {
  if (kBuildApiUrl.isNotEmpty) return kBuildApiUrl;
  if (!kIsWeb && Platform.isAndroid) return 'http://10.0.2.2:8000';
  return 'http://127.0.0.1:8000';
}

/// Error envelope returned by the API: {"error": {"code", "message", "request_id"}}.
class ApiException implements Exception {
  ApiException(this.status, this.code, this.message, [this.requestId]);
  final int status;
  final String code;
  final String message;
  final String? requestId;

  @override
  String toString() => 'ApiException($status, $code)';
}

/// Token storage abstraction so tests can run without platform channels.
abstract class TokenStore {
  Future<String?> read();
  Future<void> write(String? token);
}

/// Keychain (iOS) / Android Keystore-backed storage for the bearer token.
class SecureTokenStore implements TokenStore {
  static const _key = 'bayyinah_token';
  final _s = const FlutterSecureStorage();

  @override
  Future<String?> read() => _s.read(key: _key);

  @override
  Future<void> write(String? token) => token == null ? _s.delete(key: _key) : _s.write(key: _key, value: token);
}

class MemoryTokenStore implements TokenStore {
  String? token;
  @override
  Future<String?> read() async => token;
  @override
  Future<void> write(String? t) async => token = t;
}

/// Thin client for /api/v1. Mobile uses an opaque bearer token (no cookies, so no CSRF).
/// It never logs request or response bodies: they can contain the user's content.
class Api {
  Api({http.Client? client, TokenStore? tokens, String? baseUrl})
      : _client = client ?? http.Client(),
        tokens = tokens ?? SecureTokenStore(),
        baseUrl = baseUrl ?? defaultApiUrl();

  final http.Client _client;
  final TokenStore tokens;
  String baseUrl;
  String? _token;

  static const _prefsKey = 'bayyinah_api_url';

  Future<void> init() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      baseUrl = prefs.getString(_prefsKey) ?? baseUrl;
    } catch (_) {/* tests / unavailable: keep default */}
    _token = await tokens.read();
  }

  bool get signedIn => _token != null;

  Future<void> setBaseUrl(String url) async {
    final u = Uri.tryParse(url.trim());
    if (u == null || !(u.isScheme('https') || u.isScheme('http')) || u.host.isEmpty) {
      throw ApiException(0, 'invalid_url', 'invalid server address');
    }
    baseUrl = url.trim().replaceAll(RegExp(r'/+$'), '');
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_prefsKey, baseUrl);
  }

  /// True when `/api/v1/health` answers 200 at the current address (no credentials sent).
  Future<bool> ping() async {
    try {
      final res = await _client.get(_u('/health'), headers: {'Accept': 'application/json'}).timeout(const Duration(seconds: 8));
      return res.statusCode == 200;
    } catch (_) {
      return false;
    }
  }

  Future<void> setToken(String? t) async {
    _token = t;
    await tokens.write(t);
  }

  Uri _u(String path, [Map<String, String>? q]) => Uri.parse('$baseUrl/api/v1$path').replace(queryParameters: q);

  Map<String, String> _headers({bool json = false, bool idempotent = false}) => {
        'Accept': 'application/json',
        if (json) 'Content-Type': 'application/json',
        if (_token != null) 'Authorization': 'Bearer $_token',
        if (idempotent) 'Idempotency-Key': _idempotencyKey(),
      };

  static String _idempotencyKey() {
    final r = Random.secure();
    return List.generate(16, (_) => r.nextInt(256).toRadixString(16).padLeft(2, '0')).join();
  }

  dynamic _decode(http.Response res) {
    if (res.statusCode >= 200 && res.statusCode < 300) {
      if (res.statusCode == 204 || res.body.isEmpty) return null;
      return jsonDecode(utf8.decode(res.bodyBytes));
    }
    try {
      final e = (jsonDecode(utf8.decode(res.bodyBytes)) as Map<String, dynamic>)['error'] as Map<String, dynamic>;
      throw ApiException(res.statusCode, e['code'] as String? ?? 'http_error', e['message'] as String? ?? '',
          e['request_id'] as String?);
    } on ApiException {
      rethrow;
    } catch (_) {
      throw ApiException(res.statusCode, 'http_error', res.reasonPhrase ?? '');
    }
  }

  Future<T> _guard<T>(Future<T> Function() fn) async {
    try {
      return await fn();
    } on ApiException catch (e) {
      if (e.status == 401 && e.code != 'invalid_credentials' && e.code != 'invalid_mfa_code') await setToken(null);
      rethrow;
    } on SocketException {
      throw ApiException(0, 'network_error', 'network error');
    } on http.ClientException {
      throw ApiException(0, 'network_error', 'network error');
    }
  }

  Future<dynamic> get(String path, [Map<String, String>? q]) =>
      _guard(() async => _decode(await _client.get(_u(path, q), headers: _headers()).timeout(const Duration(seconds: 30))));

  Future<dynamic> post(String path, [Object? body, bool idempotent = false]) => _guard(() async => _decode(await _client
      .post(_u(path), headers: _headers(json: body != null, idempotent: idempotent), body: body == null ? null : jsonEncode(body))
      .timeout(const Duration(seconds: 30))));

  Future<dynamic> delete(String path) =>
      _guard(() async => _decode(await _client.delete(_u(path), headers: _headers()).timeout(const Duration(seconds: 30))));

  /// Streams a file as the raw request body (the API sniffs the real type; the name is a hint only).
  Future<dynamic> upload(String path, File file, String filename, void Function(double) onProgress) => _guard(() async {
        final length = await file.length();
        final req = http.StreamedRequest('POST', _u(path))
          ..headers.addAll(_headers())
          ..headers['Content-Type'] = 'application/octet-stream'
          ..headers['X-Filename'] = Uri.encodeComponent(filename)
          ..contentLength = length;
        var sent = 0;
        file.openRead().listen(
          (chunk) {
            sent += chunk.length;
            onProgress(length == 0 ? 1 : sent / length);
            req.sink.add(chunk);
          },
          onDone: req.sink.close,
          onError: req.sink.addError,
          cancelOnError: true,
        );
        final res = await http.Response.fromStream(await _client.send(req).timeout(const Duration(minutes: 10)));
        return _decode(res);
      });

  // ── auth ──────────────────────────────────────────────────────────────────
  Future<Map<String, dynamic>> login(String email, String password) async {
    final r = await post('/auth/login', {'email': email, 'password': password, 'client': 'mobile'}) as Map<String, dynamic>;
    await setToken(r['token'] as String?);
    return r;
  }

  Future<Map<String, dynamic>> register(
      {required String email, required String password, required String name, required String locale, required bool isMinor}) async {
    final r = await post('/auth/register', {
      'email': email,
      'password': password,
      'display_name': name,
      'locale': locale,
      'accept_terms': true,
      'accept_privacy_notice': true,
      'is_minor': isMinor,
      'client': 'mobile',
    }) as Map<String, dynamic>;
    await setToken(r['token'] as String?);
    return r;
  }

  Future<void> logout() async {
    try {
      await post('/auth/logout');
    } catch (_) {/* token may already be invalid */}
    await setToken(null);
  }
}

/// Shows a link without making it clickable: "https://x.y" → "hxxps://x[.]y".
String defangUrl(String url) => url.replaceFirst(RegExp(r'^http', caseSensitive: false), 'hxxp').replaceAll('.', '[.]');
