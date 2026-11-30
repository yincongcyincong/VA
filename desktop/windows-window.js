// A launcher may set STARTUPINFO/SW_HIDE. Windows can consume the first
// normal ShowWindow call without showing the settings window.
export function showWindowsSettings(window) {
  if (!window || window.isDestroyed()) return;
  if (window.isMinimized()) window.restore();
  window.show();
  if (!window.isVisible()) window.show();
  window.focus();
}
