import { parseMediaUrl } from '@/lib/storage/media-ref';
import { deleteAccountMedia } from '@/lib/storage/upload-media';

/**
 * Remove photo files that no property references any more. Best-effort:
 * a file left behind is a storage nit, not something to show the user.
 */
export function deletePropertyPhotos(urls: readonly string[]): void {
  for (const url of urls) {
    const ref = parseMediaUrl(url);
    if (ref?.bucket !== 'property-media') continue;
    deleteAccountMedia(ref.bucket, ref.path).catch((error) =>
      console.error('Failed to delete property photo:', error),
    );
  }
}
