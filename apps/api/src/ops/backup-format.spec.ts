import { randomBytes } from 'node:crypto';
import { decryptWithKeys, encryptFile } from '../modules/files/file-crypto';
import { backupFileName, backupsToPrune, openBackup, packEntries, sealBackup, unpackEntries } from './backup-format';

const key = randomBytes(32);
const entries = [
  { name: 'database.dump', data: randomBytes(5000) },
  { name: 'objects/workspaces/a/documents/1', data: Buffer.from('암호문') },
  { name: 'objects/empty', data: Buffer.alloc(0) },
];

describe('backup format', () => {
  it('묶기·풀기 왕복 (빈 항목·한글 포함)', () => {
    const out = unpackEntries(packEntries(entries));
    expect(out.map((e) => e.name)).toEqual(entries.map((e) => e.name));
    out.forEach((e, i) => expect(e.data.equals(entries[i]!.data)).toBe(true));
  });

  it('봉인·열기: manifest 해시 확인, 마이그레이션 이름 보존', () => {
    const { file, manifest } = sealBackup(entries, key, '20261214013139_phase7_mfa', new Date('2026-12-14T00:00:00Z'));
    expect(file.subarray(0, 13).toString()).toBe('LIFEOS-BACKUP');
    expect(file.includes(entries[0]!.data.subarray(0, 64))).toBe(false); // 평문이 그대로 들어 있지 않다
    const opened = openBackup(file, key);
    expect(opened.manifest).toEqual(manifest);
    expect(opened.manifest.lastMigration).toBe('20261214013139_phase7_mfa');
    expect(opened.entries).toHaveLength(3);
  });

  it('다른 키·한 바이트 변조·잘린 파일·다른 파일은 거절', () => {
    const { file } = sealBackup(entries, key, null);
    expect(() => openBackup(file, randomBytes(32))).toThrow('키가 다르거나');
    const tampered = Buffer.from(file);
    tampered[tampered.length - 10] ^= 1;
    expect(() => openBackup(tampered, key)).toThrow('키가 다르거나');
    expect(() => openBackup(file.subarray(0, file.length - 1), key)).toThrow();
    expect(() => openBackup(Buffer.from('hello world, not a backup'), key)).toThrow('백업 파일이 아닙니다');
  });

  it('위험한 항목 이름과 겹치는 이름 거절', () => {
    for (const name of ['../etc/passwd', '/abs', 'a/../../b', 'a\\b', '']) {
      expect(() => packEntries([{ name, data: Buffer.alloc(1) }])).toThrow('허용하지 않는');
    }
    expect(() => sealBackup([{ name: 'manifest.json', data: Buffer.alloc(1) }], key, null)).toThrow('겹칩니다');
    expect(() => sealBackup([entries[0]!, entries[0]!], key, null)).toThrow('겹칩니다');
  });

  it('보관 개수 정리: 오래된 것부터, 다른 파일은 건드리지 않음', () => {
    const names = ['lifeos-20261201-000000.lobk', 'notes.txt', 'lifeos-20261203-000000.lobk', 'lifeos-20261202-000000.lobk'];
    expect(backupsToPrune(names, 2)).toEqual(['lifeos-20261201-000000.lobk']);
    expect(backupsToPrune(names, 5)).toEqual([]);
    expect(backupsToPrune(names, 0)).toEqual([]);
    expect(backupFileName(new Date('2026-12-14T03:04:05Z'))).toBe('lifeos-20261214-030405.lobk');
  });

  it('문서 키 교체: 이전 키로 만든 파일은 keyIndex 1, 둘 다 아니면 실패', () => {
    const oldKey = randomBytes(32);
    const newKey = randomBytes(32);
    const enc = encryptFile(Buffer.from('보증서'), oldKey);
    expect(decryptWithKeys(enc, [newKey, oldKey])).toEqual({ body: Buffer.from('보증서'), keyIndex: 1 });
    expect(decryptWithKeys(encryptFile(Buffer.from('x'), newKey), [newKey, oldKey]).keyIndex).toBe(0);
    expect(() => decryptWithKeys(enc, [newKey])).toThrow('키가 없습니다');
  });
});
