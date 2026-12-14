import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * 문서 파일 암호화 (AES-256-GCM). 저장 형식: [버전 1바이트=1][IV 12바이트][인증 태그 16바이트][암호문].
 * 인증 태그로 저장소에서 바뀐 파일은 복호화 단계에서 거부된다.
 */
const VERSION = 1;
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const HEADER = 1 + IV_LENGTH + TAG_LENGTH;

export function encryptFile(plain: Buffer, key: Buffer): Buffer {
  if (key.length !== 32) throw new Error('암호화 키는 32바이트여야 합니다');
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([Buffer.from([VERSION]), iv, cipher.getAuthTag(), body]);
}

export function decryptFile(data: Buffer, key: Buffer): Buffer {
  if (data.length < HEADER || data[0] !== VERSION) throw new Error('알 수 없는 암호화 형식입니다');
  const iv = data.subarray(1, 1 + IV_LENGTH);
  const tag = data.subarray(1 + IV_LENGTH, HEADER);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data.subarray(HEADER)), decipher.final()]);
}
