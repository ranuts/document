import { createObjectURL } from 'ranuts/utils';
import type { DocumentType, EmscriptenModule } from '@ranuts/shared/document-types';
import { DOCUMENT_TYPE_MAP } from '@ranuts/shared/document-utils';
import { MIME_MAP } from './file-meta';

export const WORKING_DIRS = ['/working', '/working/media', '/working/fonts', '/working/themes'] as const;

/** Create x2t virtual filesystem working directories if they do not exist yet. */
export function createWorkingDirectories(x2t: EmscriptenModule): void {
  WORKING_DIRS.forEach((dir) => {
    try {
      x2t.FS.mkdir(dir);
    } catch (error) {
      // Directory may already exist, ignore error
      console.warn(`Directory ${dir} may already exist:`, error);
    }
  });
}

/** Resolve an extension to its OnlyOffice DocumentType or throw on unsupported formats. */
export function getDocumentType(extension: string): DocumentType {
  const docType = DOCUMENT_TYPE_MAP[extension.toLowerCase()];
  if (!docType) {
    throw new Error(`Unsupported file format: ${extension}`);
  }
  return docType;
}

/** Sanitize a filename before placing it in x2t's virtual FS. */
export function sanitizeFileName(input: string): string {
  if (typeof input !== 'string' || !input.trim()) {
    return 'file.bin';
  }

  const parts = input.split('.');
  const ext = parts.pop() || 'bin';
  const name = parts.join('.');

  const illegalChars = /[/?<>\\:*|"]/g;
  // eslint-disable-next-line no-control-regex
  const controlChars = /[\x00-\x1f\x80-\x9f]/g;
  const reservedPattern = /^\.+$/;
  const unsafeChars = /[&'%!"{}[\]]/g;

  let sanitized = name
    .replace(illegalChars, '')
    .replace(controlChars, '')
    .replace(reservedPattern, '')
    .replace(unsafeChars, '');

  sanitized = sanitized.trim() || 'file';
  return `${sanitized.slice(0, 200)}.${ext}`; // Limit length
}

/** Execute x2t's `main1` entrypoint with the given params XML path. */
export function executeConversion(x2t: EmscriptenModule | null, paramsPath: string): void {
  if (!x2t) {
    throw new Error('X2T module not initialized');
  }

  const result = x2t.ccall('main1', 'number', ['string'], [paramsPath]);
  if (result !== 0) {
    // Read the params XML for debugging
    try {
      const paramsContent = x2t.FS.readFile(paramsPath, { encoding: 'binary' });
      if (paramsContent instanceof Uint8Array) {
        const paramsText = new TextDecoder('utf-8').decode(paramsContent);
        console.error('Conversion failed. Parameters XML:', paramsText);
      } else {
        console.error('Conversion failed. Parameters XML:', paramsContent);
      }
    } catch (e) {
      console.error('Conversion failed. Parameters XML:', e);
    }
    const hints: Record<number, string> = {
      88: 'The file may be in an unsupported format (.doc binary format), password-protected, or corrupted. Try converting to .docx first.',
      55: 'DRM-protected or encrypted file cannot be opened.',
      1: 'Invalid or corrupted file.',
      80: 'x2t could not recognize the input format. An unsigned editor render stream needs an explicit m_nFormatFrom (see hasEditorBinSignature).',
    };
    const hint = hints[result] ? ` (${hints[result]})` : '';
    throw new Error(`Conversion failed with code: ${result}${hint}`);
  }
}

/** Build the XML task description expected by x2t's `main1`. */
export function createConversionParams(
  fromPath: string,
  toPath: string,
  additionalParams = '',
  noBase64 = false,
): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<TaskQueueDataConvert xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema">
  <m_sFileFrom>${fromPath}</m_sFileFrom>
  <m_sThemeDir>/working/themes</m_sThemeDir>
  <m_sFileTo>${toPath}</m_sFileTo>
  <m_bIsNoBase64>${noBase64}</m_bIsNoBase64>
  ${additionalParams}
</TaskQueueDataConvert>`;
}

/**
 * Write media files into x2t's virtual FS before a bin -> document conversion.
 *
 * The bin format (the editor's serialized internal state) references inserted
 * images by relative path (e.g. "media/image1.png") rather than embedding their
 * bytes inline. Fetching each blob URL and writing it into /working/media/
 * ensures inserted images survive bin -> document saves (GitHub #72).
 */
export async function writeMediaFiles(x2t: EmscriptenModule | null, media?: Record<string, string>): Promise<void> {
  if (!x2t || !media) return;

  await Promise.all(
    Object.entries(media).map(async ([key, url]) => {
      try {
        const response = await fetch(url);
        if (!response.ok) return;
        const bytes = new Uint8Array(await response.arrayBuffer());
        const relativePath = key.startsWith('media/') ? key : `media/${key}`;
        x2t.FS.writeFile(`/working/${relativePath}`, bytes);
      } catch (error) {
        console.warn(`Failed to write media file ${key}:`, error);
      }
    }),
  );
}

/** Read extracted media files from `/working/media/` as object URLs. */
export async function readMediaFiles(x2t: EmscriptenModule | null): Promise<Record<string, string>> {
  if (!x2t) return {};

  const media: Record<string, string> = {};

  try {
    const files = x2t.FS.readdir('/working/media/');

    const mediaPromises = files
      .filter((file) => file !== '.' && file !== '..')
      .map(async (file) => {
        try {
          const fileData = x2t.FS.readFile(`/working/media/${file}`, {
            encoding: 'binary',
          }) as BlobPart;

          const ext = file.split('.').pop()?.toLowerCase() ?? '';
          const mime = MIME_MAP[ext] ?? 'application/octet-stream';
          const blob = new Blob([fileData], { type: mime });
          const mediaUrl = await createObjectURL(blob);
          return { key: `media/${file}`, url: mediaUrl };
        } catch (error) {
          console.warn(`Failed to read media file ${file}:`, error);
          return null;
        }
      });

    const results = await Promise.all(mediaPromises);
    results.forEach((result) => {
      if (result) {
        media[result.key] = result.url;
      }
    });
  } catch (error) {
    console.warn('Failed to read media directory:', error);
  }

  return media;
}
