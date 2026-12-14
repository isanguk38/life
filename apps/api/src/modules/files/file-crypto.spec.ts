import { randomBytes } from 'node:crypto';
import { decryptFile, encryptFile } from './file-crypto';

describe('문서 파일 암호화', () => {
  const key = randomBytes(32);
  const plain = Buffer.from('%PDF-1.7 보증서 내용');

  it('암호화하면 원문이 보이지 않고, 같은 키로 되돌린다', () => {
    const enc = encryptFile(plain, key);
    expect(enc.includes(plain)).toBe(false);
    expect(decryptFile(enc, key).equals(plain)).toBe(true);
  });

  it('같은 내용도 매번 다른 암호문 (IV 무작위)', () => {
    expect(encryptFile(plain, key).equals(encryptFile(plain, key))).toBe(false);
  });

  it('다른 키·바뀐 내용은 거부한다', () => {
    const enc = encryptFile(plain, key);
    expect(() => decryptFile(enc, randomBytes(32))).toThrow();
    const tampered = Buffer.from(enc);
    tampered[tampered.length - 1] = tampered[tampered.length - 1]! ^ 0xff;
    expect(() => decryptFile(tampered, key)).toThrow();
    expect(() => decryptFile(Buffer.from([2, 0, 0]), key)).toThrow();
  });
});

import { cleanName, decodeUploadName } from './files.service';

describe('업로드 파일 이름', () => {
  it('multer가 latin1로 읽은 UTF-8 이름을 되돌린다', () => {
    const mangled = Buffer.from('냉장고-보증서.pdf', 'utf8').toString('latin1');
    expect(decodeUploadName(mangled)).toBe('냉장고-보증서.pdf');
  });
  it('ASCII·이미 올바른 이름·진짜 latin1 이름은 그대로 둔다', () => {
    expect(decodeUploadName('receipt.pdf')).toBe('receipt.pdf');
    expect(decodeUploadName('보증서.pdf')).toBe('보증서.pdf');
    expect(decodeUploadName('café.pdf')).toBe('café.pdf');
  });
  it('경로 문자·제어 문자를 바꾸고 빈 이름은 기본값', () => {
    expect(cleanName('../a\\b.pdf', 'x')).toBe('.._a_b.pdf');
    expect(cleanName('', 'document')).toBe('document');
  });
});
