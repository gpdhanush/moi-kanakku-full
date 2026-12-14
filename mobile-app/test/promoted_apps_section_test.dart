import 'package:flutter/material.dart';
import 'package:flutter/semantics.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:moi/app_pages/more/promoted_apps_section.dart';
import 'package:moi/app_themes/app_themes.dart';

void main() {
  testWidgets('shows both apps and opens each selected listing', (
    tester,
  ) async {
    var passwordManagerOpened = false;
    var musicAppOpened = false;

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemes.lightTheme,
        home: Scaffold(
          body: PromotedAppsSection(
            sectionTitle: 'Our Apps',
            passwordManagerTitle: 'Password Manager',
            passwordManagerSubtitle: 'Keep passwords safe',
            musicAppTitle: 'Music Player',
            musicAppSubtitle: 'Discover music',
            onPasswordManagerTap: () => passwordManagerOpened = true,
            onMusicAppTap: () => musicAppOpened = true,
          ),
        ),
      ),
    );

    expect(find.text('OUR APPS'), findsOneWidget);
    expect(find.text('Password Manager'), findsOneWidget);
    expect(find.text('Music Player'), findsOneWidget);

    await tester.tap(find.text('Password Manager'));
    await tester.pump();
    await tester.tap(find.text('Music Player'));
    await tester.pump();

    expect(passwordManagerOpened, isTrue);
    expect(musicAppOpened, isTrue);
  });

  testWidgets('promoted app actions expose button semantics in visual order', (
    tester,
  ) async {
    final semantics = tester.ensureSemantics();

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemes.darkTheme,
        home: Scaffold(
          body: PromotedAppsSection(
            sectionTitle: 'Our Apps',
            passwordManagerTitle: 'Password Manager',
            passwordManagerSubtitle: 'Keep passwords safe',
            musicAppTitle: 'Music Player',
            musicAppSubtitle: 'Discover music',
            onPasswordManagerTap: () {},
            onMusicAppTap: () {},
          ),
        ),
      ),
    );

    final buttons = tester.getSemantics(find.text('Password Manager'));
    expect(
      buttons,
      matchesSemantics(
        isButton: true,
        hasTapAction: true,
        label: 'Password Manager',
        hint: 'Keep passwords safe',
      ),
    );
    expect(
      buttons.sortKey,
      isA<OrdinalSortKey>().having((key) => key.order, 'order', 0),
    );
    expect(
      tester.getSemantics(find.text('Music Player')).sortKey,
      isA<OrdinalSortKey>().having((key) => key.order, 'order', 1),
    );
    semantics.dispose();
  });
}
