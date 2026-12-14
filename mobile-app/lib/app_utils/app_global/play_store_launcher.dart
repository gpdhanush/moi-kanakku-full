import 'dart:io' show Platform;

import 'package:flutter/services.dart' show PlatformException;
import 'package:moi/app_configs/app_variables.dart';
import 'package:url_launcher/url_launcher.dart';

Future<void> openAppPlayStoreListing() async {
  await openPlayStoreListing(appPackageName);
}

Future<bool> openPlayStoreListing(String packageId) async {
  if (Platform.isAndroid) {
    final marketUri = Uri.parse('market://details?id=$packageId');
    try {
      final openedInPlayStore = await launchUrl(
        marketUri,
        mode: LaunchMode.externalNonBrowserApplication,
      );
      if (openedInPlayStore) return true;
    } on PlatformException {
      // Fall back to the web listing if the Play Store cannot handle the URI.
    }
  }

  final playStoreUri = Uri.https('play.google.com', '/store/apps/details', {
    'id': packageId,
  });

  return launchUrl(
    playStoreUri,
    mode: LaunchMode.externalNonBrowserApplication,
  );
}
