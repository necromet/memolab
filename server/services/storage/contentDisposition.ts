export function contentDisposition(filename: string, attachment: boolean) {
  const cleaned = Buffer.from(filename).toString('utf8').replace(/[\x00-\x1f\x7f/\\]/g, '_');
  const safe = cleaned.trim() && !['.', '..'].includes(cleaned.trim()) ? cleaned : 'download';
  const ascii = safe.replace(/[^\x20-\x7e]|"/g, '_');
  const encoded = encodeURIComponent(safe).replace(/['()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${attachment ? 'attachment' : 'inline'}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
