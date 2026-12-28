export type VendorComponent = 'sdkjs' | 'web-apps';

export type VendorFileDisposition = 'sync' | 'protected' | 'blocked';

export interface VendorComponentConfig {
  readonly repo: string;
  readonly asset: string;
  readonly topDir: string;
  readonly targetRel: string;
}

export interface SyncVendorOptions {
  component: VendorComponent;
  sourceDir: string;
  targetDir: string;
  dryRun?: boolean;
}

export interface SyncVendorResult {
  component: VendorComponent;
  dryRun: boolean;
  totalScanned: number;
  written: string[];
  unchanged: string[];
  protectedFiles: string[];
  blockedFiles: string[];
}

export interface SyncVendorCliOptions {
  component: VendorComponent | 'all';
  tag: string;
  fromDir: string | null;
  dryRun: boolean;
  skipPost: boolean;
}

export const DEFAULT_VENDOR_TAG: string;
export const VENDOR_COMPONENTS: Readonly<Record<VendorComponent, VendorComponentConfig>>;
export const PROTECTED_VENDOR_PATHS: Readonly<Record<VendorComponent, readonly (string | RegExp)[]>>;
export const BLOCKED_VENDOR_PATHS: Readonly<Record<VendorComponent, readonly (string | RegExp)[]>>;

export function normalizeRelPath(relPath: string): string;
export function classifyVendorFile(component: VendorComponent, relPath: string): VendorFileDisposition;
export function parseSha256Sums(text: string): Map<string, string>;
export function sha256File(filePath: string): string;
export function verifyFileSha256(filePath: string, expectedHash: string): string;
export function syncVendorTree(options: SyncVendorOptions): SyncVendorResult;
export function parseArgs(argv: string[]): SyncVendorCliOptions;
