// JSON serialized with object keys sorted at every depth, so equal data always compares and hashes identically.
import crypto from 'node:crypto';

const canonicalJson = (value: unknown): string =>
  JSON.stringify(value, (_, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(
          Object.keys(item)
            .sort()
            .map((key) => [key, item[key]]),
        )
      : item,
  );

// The canonical form of JSON text, or null when the text is not JSON.
export function canonicalJsonText(text: string): string | null {
  try {
    return canonicalJson(JSON.parse(text));
  } catch {
    return null;
  }
}

export const jsonFingerprint = (value: unknown): string => crypto.createHash('sha256').update(canonicalJson(value)).digest('hex');
