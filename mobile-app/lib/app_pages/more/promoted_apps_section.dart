import 'package:flutter/material.dart';
import 'package:hugeicons/hugeicons.dart';
import 'package:moi/app_themes/index.dart';
import 'package:moi/app_utils/index.dart';

class PromotedAppsSection extends StatelessWidget {
  const PromotedAppsSection({
    super.key,
    required this.sectionTitle,
    required this.passwordManagerTitle,
    required this.passwordManagerSubtitle,
    required this.musicAppTitle,
    required this.musicAppSubtitle,
    required this.onPasswordManagerTap,
    required this.onMusicAppTap,
  });

  final String sectionTitle;
  final String passwordManagerTitle;
  final String passwordManagerSubtitle;
  final String musicAppTitle;
  final String musicAppSubtitle;
  final VoidCallback onPasswordManagerTap;
  final VoidCallback onMusicAppTap;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        MoiInfoSectionLabel(title: sectionTitle),
        const SizedBox(height: AppSpacing.sm),
        MoiInfoCard(
          children: [
            MoiInfoTile(
              icon: HugeIcons.strokeRoundedLockPassword,
              title: passwordManagerTitle,
              subtitle: passwordManagerSubtitle,
              onTap: onPasswordManagerTap,
              semanticOrder: 0,
            ),
            MoiInfoTile(
              icon: HugeIcons.strokeRoundedMusicNote01,
              title: musicAppTitle,
              subtitle: musicAppSubtitle,
              onTap: onMusicAppTap,
              semanticOrder: 1,
              showDivider: false,
            ),
          ],
        ),
      ],
    );
  }
}
