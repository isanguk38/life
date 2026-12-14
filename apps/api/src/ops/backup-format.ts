import { createHash } from 'node:crypto';
import { decryptFile, encryptFile } from '../modules/files/file-crypto';

/**
 * Life OS 백업 파일 (.lobk, docs/OPERATIONS.md §3). 프레임워크 없는 순수 함수.
 *
 *   [MAGIC "LIFEOS-BACKUP" 13바이트][형식 버전 1바이트] + AES-256-GCM(파일 암호화와 같은 [ver][IV][tag][암호문])
 *   평문 = 항목 나열: [이름 길이 u32][이름 UTF-8][크기 u64][내용] ... [이름 길이 0]
 *   마지막 항목은 manifest.json (다른 항목들의 크기·SHA-256).
 *
 * 복원은 전체를 복호화해 인증 태그를 확인한 뒤에만 내용을 쓴다 (바뀐 백업은 아무것도 복원하지 않는다).
 */
export const BACKUP_MAGIC = Buffer.from('LIFEOS-BACKUP', 'ascii');
export const BACKUP_FORMAT_VERSION = 1;
export const MANIFEST_NAME = 'manifest.json';
export const DB_DUMP_NAME = 'database.dump';
export const OBJECT_PREFIX = 'objects/';

export interface BackupEntry {
  name: string;
  data: Buffer;
}

export interface BackupManifest {
  format: number;
  createdAt: string;
  /** 백업 시점에 적용된 마지막 마이그레이션 (복원한 DB를 앱 버전과 맞추는 데 쓴다) */
  lastMigration: string | null;
  entries: { name: string; size: number; sha256: string }[];
}

export const sha256Hex = (data: Buffer) => createHash('sha256').update(data).digest('hex');

export function validateEntryName(name: string): void {
  if (!name || name.length > 1024 || name.includes('\0') || name.includes('\\') || name.startsWith('/') || name.split('/').includes('..')) {
    throw new Error(`허용하지 않는 항목 이름: ${JSON.stringify(name)}`);
  }
}

export function packEntries(entries: BackupEntry[]): Buffer {
  const parts: Buffer[] = [];
  for (const e of entries) {
    validateEntryName(e.name);
    const name = Buffer.from(e.name, 'utf8');
    const head = Buffer.alloc(4 + name.length + 8);
    head.writeUInt32BE(name.length, 0);
    name.copy(head, 4);
    head.writeBigUInt64BE(BigInt(e.data.length), 4 + name.length);
    parts.push(head, e.data);
  }
  parts.push(Buffer.alloc(4)); // 끝 표시
  return Buffer.concat(parts);
}

export function unpackEntries(buf: Buffer): BackupEntry[] {
  const out: BackupEntry[] = [];
  let p = 0;
  for (;;) {
    if (p + 4 > buf.length) throw new Error('백업이 중간에 끊겼습니다');
    const nameLen = buf.readUInt32BE(p);
    p += 4;
    if (nameLen === 0) break;
    if (p + nameLen + 8 > buf.length) throw new Error('백업이 중간에 끊겼습니다');
    const name = buf.subarray(p, p + nameLen).toString('utf8');
    p += nameLen;
    const size = Number(buf.readBigUInt64BE(p));
    p += 8;
    if (p + size > buf.length) throw new Error('백업이 중간에 끊겼습니다');
    validateEntryName(name);
    out.push({ name, data: buf.subarray(p, p + size) });
    p += size;
  }
  if (p !== buf.length) throw new Error('백업 끝에 알 수 없는 데이터가 있습니다');
  return out;
}

export function buildManifest(entries: BackupEntry[], lastMigration: string | null, now = new Date()): BackupManifest {
  return {
    format: BACKUP_FORMAT_VERSION,
    createdAt: now.toISOString(),
    lastMigration,
    entries: entries.map((e) => ({ name: e.name, size: e.data.length, sha256: sha256Hex(e.data) })),
  };
}

/** 항목 + manifest → 암호화된 백업 파일 내용 */
export function sealBackup(entries: BackupEntry[], key: Buffer, lastMigration: string | null, now = new Date()): { file: Buffer; manifest: BackupManifest } {
  const names = new Set<string>();
  for (const e of entries) {
    if (e.name === MANIFEST_NAME || names.has(e.name)) throw new Error(`항목 이름이 겹칩니다: ${e.name}`);
    names.add(e.name);
  }
  const manifest = buildManifest(entries, lastMigration, now);
  const plain = packEntries([...entries, { name: MANIFEST_NAME, data: Buffer.from(JSON.stringify(manifest)) }]);
  return { file: Buffer.concat([BACKUP_MAGIC, Buffer.from([BACKUP_FORMAT_VERSION]), encryptFile(plain, key)]), manifest };
}

/** 복호화(인증 태그 확인) + 항목 크기·해시를 manifest와 대조. 하나라도 다르면 예외 */
export function openBackup(file: Buffer, key: Buffer): { manifest: BackupManifest; entries: BackupEntry[] } {
  const head = BACKUP_MAGIC.length + 1;
  if (file.length < head || !file.subarray(0, BACKUP_MAGIC.length).equals(BACKUP_MAGIC)) throw new Error('Life OS 백업 파일이 아닙니다');
  if (file[BACKUP_MAGIC.length] !== BACKUP_FORMAT_VERSION) throw new Error(`지원하지 않는 백업 형식 버전: ${file[BACKUP_MAGIC.length]}`);
  let plain: Buffer;
  try {
    plain = decryptFile(file.subarray(head), key);
  } catch {
    throw new Error('백업을 열 수 없습니다 (키가 다르거나 파일이 바뀌었습니다)');
  }
  const all = unpackEntries(plain);
  const last = all[all.length - 1];
  if (!last || last.name !== MANIFEST_NAME) throw new Error('manifest가 없습니다');
  const manifest = JSON.parse(last.data.toString('utf8')) as BackupManifest;
  const entries = all.slice(0, -1);
  if (manifest.entries.length !== entries.length) throw new Error('manifest와 항목 수가 다릅니다');
  entries.forEach((e, i) => {
    const m = manifest.entries[i]!;
    if (m.name !== e.name || m.size !== e.data.length || m.sha256 !== sha256Hex(e.data)) throw new Error(`항목이 manifest와 다릅니다: ${e.name}`);
  });
  return { manifest, entries };
}

/** 보관 개수 정리: 이름(시각 순)으로 정렬해 최신 keep개를 남기고 나머지 이름을 돌려준다 */
export function backupsToPrune(fileNames: string[], keep: number): string[] {
  const ours = fileNames.filter((n) => /^lifeos-\d{8}-\d{6}\.lobk$/.test(n)).sort();
  return keep <= 0 ? [] : ours.slice(0, Math.max(0, ours.length - keep));
}

export function backupFileName(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `lifeos-${now.getUTCFullYear()}${p(now.getUTCMonth() + 1)}${p(now.getUTCDate())}-${p(now.getUTCHours())}${p(now.getUTCMinutes())}${p(now.getUTCSeconds())}.lobk`;
}
