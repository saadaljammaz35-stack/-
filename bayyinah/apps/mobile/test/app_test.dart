@Timeout(Duration(seconds: 90))
library;

import 'dart:convert';

import 'package:bayyinah/api.dart';
import 'package:bayyinah/app_state.dart';
import 'package:bayyinah/main.dart';
import 'package:bayyinah/screens/result.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

http.Response _json(int status, Object body) =>
    http.Response.bytes(utf8.encode(jsonEncode(body)), status, headers: {'content-type': 'application/json'});

Map<String, dynamic> _fusion() => {
      'decision': {'level': 'high_risk', 'indicator': 0.82, 'indicator_is_probability': false},
      'media_authenticity_risk': {'status': 'insufficient_evidence', 'score': null},
      'fraud_intent_risk': {'status': 'ok', 'score': 0.91},
      'identity_verification': {'status': 'not_requested'},
      'evidence_coverage': {'score': 0.7, 'missing': []},
      'analysis_uncertainty': {'score': 0.3},
      'reasons': [
        {'code': 'language.urgency', 'text': {'ar': 'سبب تجريبي', 'en': 'Test reason'}},
      ],
      'recommended_actions': [
        {'code': 'verify', 'text': {'ar': 'تحقق عبر قناة مستقلة', 'en': 'Verify independently'}},
      ],
    };

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  group('Api', () {
    test('sends the bearer token and parses the error envelope', () async {
      late http.Request seen;
      final api = Api(
        baseUrl: 'https://api.test',
        tokens: MemoryTokenStore()..token = 'tok-1',
        client: MockClient((req) async {
          seen = req;
          return _json(422, {
            'error': {'code': 'weak_password', 'message': 'nope', 'request_id': 'rid-1'}
          });
        }),
      );
      await api.init();
      await expectLater(
        api.post('/auth/password', {'x': 1}),
        throwsA(isA<ApiException>().having((e) => e.code, 'code', 'weak_password').having((e) => e.requestId, 'rid', 'rid-1')),
      );
      expect(seen.url.toString(), 'https://api.test/api/v1/auth/password');
      expect(seen.headers['Authorization'], 'Bearer tok-1');
    });

    test('a 401 on an authenticated call clears the stored token', () async {
      final store = MemoryTokenStore()..token = 'expired';
      final api = Api(baseUrl: 'https://api.test', tokens: store, client: MockClient((_) async => _json(401, {'error': {'code': 'unauthorized', 'message': ''}})));
      await api.init();
      await expectLater(api.get('/auth/me'), throwsA(isA<ApiException>()));
      expect(store.token, isNull);
      expect(api.signedIn, isFalse);
    });

    test('login stores the returned token', () async {
      final store = MemoryTokenStore();
      final api = Api(
        baseUrl: 'https://api.test',
        tokens: store,
        client: MockClient((req) async {
          expect(jsonDecode(req.body)['client'], 'mobile');
          return _json(200, {'user': {'id': 'u1'}, 'token': 'new-token', 'mfa_required': false});
        }),
      );
      await api.init();
      await api.login('a@b.org', 'pw');
      expect(store.token, 'new-token');
    });

    test('rejects malformed server addresses', () async {
      final api = Api(baseUrl: 'https://api.test', tokens: MemoryTokenStore(), client: MockClient((_) async => _json(200, {})));
      await expectLater(api.setBaseUrl('javascript:alert(1)'), throwsA(isA<ApiException>()));
      await api.setBaseUrl('https://example.org/');
      expect(api.baseUrl, 'https://example.org');
    });

    test('ping reports whether the server is reachable, without credentials', () async {
      final up = Api(baseUrl: 'https://api.test', tokens: MemoryTokenStore()..token = 'secret', client: MockClient((req) async {
        expect(req.url.path, '/api/v1/health');
        expect(req.headers.containsKey('Authorization'), isFalse);
        return _json(200, {'status': 'ok'});
      }));
      await up.init();
      expect(await up.ping(), isTrue);
      final down = Api(baseUrl: 'http://10.0.2.2:8000', tokens: MemoryTokenStore(), client: MockClient((_) async => throw http.ClientException('unreachable')));
      expect(await down.ping(), isFalse);
    });

    test('links are shown defanged, never clickable', () {
      expect(defangUrl('https://evil.example.com/x'), 'hxxps://evil[.]example[.]com/x');
    });
  });

  group('Dictionary', () {
    test('shared web dictionaries load with placeholders and engine messages', () async {
      final ar = await Dictionary.load('ar');
      final en = await Dictionary.load('en');
      expect(ar.t('levels.high_risk'), isNot('levels.high_risk'));
      expect(en.t('levels.high_risk'), 'High risk');
      expect(en.t('scan.uploading', {'percent': 40}), contains('40'));
      expect(en.engine('language.urgency'), contains('Urgency'));
      expect(en.t('no.such.key'), 'no.such.key');
      expect(ar.bi({'ar': 'نص', 'en': 'text'}), 'نص');
    });
  });

  testWidgets('signed-out app shows Arabic RTL sign-in and can switch to English', (tester) async {
    final state = AppState(Api(baseUrl: 'https://api.test', tokens: MemoryTokenStore(), client: MockClient((_) async => _json(401, {}))));
    await tester.pumpWidget(BayyinahApp(state: state));
    await tester.runAsync(state.init);
    await tester.pumpAndSettle();
    final ar = await Dictionary.load('ar');
    expect(find.text(ar.t('auth.loginTitle')), findsWidgets);
    expect(Directionality.of(tester.element(find.byType(TextFormField).first)), TextDirection.rtl);

    await tester.tap(find.byIcon(Icons.translate));
    // Asset I/O completes on the real event loop.
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 300)));
    await tester.pumpAndSettle();
    expect(find.text('Sign in'), findsWidgets);
    expect(Directionality.of(tester.element(find.byType(TextFormField).first)), TextDirection.ltr);
  });

  testWidgets('result view keeps the five measures separate and says the indicator is not a probability', (tester) async {
    final state = AppState(Api(baseUrl: 'https://api.test', tokens: MemoryTokenStore(), client: MockClient((_) async => _json(401, {}))));
    await tester.runAsync(state.init);
    await tester.runAsync(() => state.setLocale('en'));
    await tester.pumpWidget(AppScope(
      state: state,
      child: MaterialApp(home: Scaffold(body: ResultBody(analysis: {'id': 'c1', 'risk_level': 'high_risk', 'summary': _fusion()}))),
    ));
    await tester.pumpAndSettle();
    final en = state.dict!;
    for (final k in ['result.authenticity', 'result.fraud', 'result.identity', 'result.coverage', 'result.uncertainty']) {
      expect(find.text(en.t(k)), findsOneWidget, reason: k);
    }
    expect(find.text('High risk'), findsOneWidget);
    expect(find.text(en.t('result.notProbability')), findsOneWidget);
    expect(find.text('91 / 100'), findsOneWidget); // fraud intent score
    expect(find.text(en.t('status.insufficient_evidence')), findsOneWidget); // authenticity has no evidence: no fake number
    expect(find.text('Test reason'), findsOneWidget);
    expect(find.text('Verify independently'), findsOneWidget);
  });
}
