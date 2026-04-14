/**
 * Generate a unique share code
 */
export function generateShareCode(): string {
  // Generate a short, readable code (8 characters)
  return crypto.randomUUID().replace(/-/g, '').substring(0, 8).toUpperCase();
}

/**
 * Format bytes to human readable string
 */
export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 Bytes';
  
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

/**
 * Format transfer speed
 */
export function formatSpeed(bytesPerSecond: number): string {
  return formatBytes(bytesPerSecond) + '/s';
}

/**
 * Calculate estimated time remaining
 */
export function formatTimeRemaining(seconds: number): string {
  if (seconds < 60) return `${Math.ceil(seconds)}s`;
  if (seconds < 3600) return `${Math.ceil(seconds / 60)}m`;
  return `${Math.floor(seconds / 3600)}h ${Math.ceil((seconds % 3600) / 60)}m`;
}

/**
 * Generate the share URL with encoded metadata
 */
export function generateShareUrl(code: string, metadata?: any, hasPassword?: boolean): string {
  const base = typeof window !== 'undefined' ? window.location.origin : '';
  let url = `${base}/receive?code=${code}`;
  
  // Encode metadata in URL if provided
  if (metadata) {
    // Include password flag in metadata (but not the actual password)
    const metaWithPasswordFlag = { ...metadata, requiresPassword: !!hasPassword };
    const encoded = btoa(JSON.stringify(metaWithPasswordFlag));
    url += `&m=${encodeURIComponent(encoded)}`;
  }
  
  return url;
}

/**
 * Decode metadata from URL parameter
 */
export function decodeMetadataFromUrl(encoded: string): any | null {
  try {
    return JSON.parse(atob(decodeURIComponent(encoded)));
  } catch {
    return null;
  }
}

/**
 * Copy text to clipboard
 */
export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fallback for older browsers
    const textArea = document.createElement('textarea');
    textArea.value = text;
    textArea.style.position = 'fixed';
    textArea.style.left = '-9999px';
    document.body.appendChild(textArea);
    textArea.select();
    try {
      document.execCommand('copy');
      return true;
    } catch {
      return false;
    } finally {
      document.body.removeChild(textArea);
    }
  }
}

/**
 * Validate share code format
 */
export function isValidShareCode(code: string): boolean {
  return /^[A-Z0-9]{8}$/i.test(code);
}
