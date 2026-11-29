import 'package:material_ui/material_ui.dart';

import '../app_state.dart';
import 'history.dart';
import 'scan.dart';
import 'settings.dart';
import 'trust.dart';

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  int _tab = 0;

  @override
  Widget build(BuildContext context) {
    final s = AppScope.of(context);
    final pages = [const ScanTab(), const HistoryTab(), const TrustTab(), const SettingsTab()];
    return Scaffold(
      body: SafeArea(child: IndexedStack(index: _tab, children: pages)),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _tab,
        onDestinationSelected: (i) => setState(() => _tab = i),
        destinations: [
          NavigationDestination(icon: const Icon(Icons.radar_outlined), selectedIcon: const Icon(Icons.radar), label: s.t('mobile.tabCheck')),
          NavigationDestination(icon: const Icon(Icons.history), label: s.t('mobile.tabHistory')),
          NavigationDestination(icon: const Icon(Icons.diversity_3_outlined), selectedIcon: const Icon(Icons.diversity_3), label: s.t('mobile.tabTrust')),
          NavigationDestination(icon: const Icon(Icons.settings_outlined), selectedIcon: const Icon(Icons.settings), label: s.t('mobile.tabSettings')),
        ],
      ),
    );
  }
}
