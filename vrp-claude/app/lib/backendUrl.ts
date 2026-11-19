export function pythonBackendUrl(localPort: number): string {
  const configured = process.env.PYTHON_BACKEND_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, '');
  }
  const protocol = process.env.NEXT_PUBLIC_BACKEND_PROTOCOL || 'http';
  const host = process.env.NEXT_PUBLIC_BACKEND_IP || '127.0.0.1';
  return `${protocol}://${host}:${localPort}`;
}
