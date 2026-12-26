// Managed app-server only. The P0 offline catalog and historical work orders keep their own version.
export const supportedCodex = Object.freeze([
  '0.179.0-alpha.5.1',
  '0.180.0-alpha.5',
  '0.180.0-alpha.5.1',
]);
export function codexVersion(text) {
  if (typeof text !== 'string') return null;
  return text.match(/^(?:codex-cli\s+|[^\s/]+\/)(\d+\.\d+\.\d+(?:-[\w.]+)?)(?=\s|$)/)?.[1] ?? null;
}
export function codexCompatibility(text) {
  const version = codexVersion(text);
  return {
    version,
    supported: supportedCodex.includes(version),
    message: 'Codex ' + (version ?? '版本未知') + '，已验证版本为 ' + supportedCodex.join('、'),
  };
}
