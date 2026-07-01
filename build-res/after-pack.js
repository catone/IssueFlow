/* electron-builder afterPack hook: Electron's stock Info.plist ships a generic
   NSCameraUsageDescription. IssueFlow never uses the camera (no entitlement, no
   capture path), so strip the key to keep the bundle honest. */
const { execFileSync } = require('child_process');
const path = require('path');

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const appName = context.packager.appInfo.productFilename;
  const plist = path.join(context.appOutDir, `${appName}.app`, 'Contents', 'Info.plist');
  try {
    execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Delete :NSCameraUsageDescription', plist]);
  } catch { /* key already absent — fine */ }
};
