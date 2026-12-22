export function showWindowsSettings(window) {
  if (!window || window.isDestroyed()) return;
  if (window.isMinimized()) window.restore();
  window.show();
  if (!window.isVisible()) window.show();
  window.focus();
}
