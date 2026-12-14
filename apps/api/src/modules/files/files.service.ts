import { Injectable } from '@nestjs/common';
import { ALLOWED_DOCUMENT_TYPES, ALLOWED_IMAGE_TYPES, DOCUMENT_MAX_BYTES, FILE_MAX_BYTES, FilePurpose, StoredFileDto } from '@life-os/contracts';
import type { StoredFile } from '@life-os/database';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { AppError, Errors } from '../../common/app-error';
import { WorkspaceMemberContext } from '../../common/request-context';
import { PrismaService, Tx } from '../../infrastructure/prisma.service';
import { env } from '../../infrastructure/env';
import { decryptWithKeys, encryptFile } from './file-crypto';
import { StorageService } from './storage.service';

const toDto = (f: StoredFile): StoredFileDto => ({
  id: f.id,
  originalName: f.originalName,
  mimeType: f.mimeType,
  size: f.size,
  purpose: f.purpose as FilePurpose,
  createdAt: f.createdAt.toISOString(),
});

/** 클라이언트가 보낸 Content-Type을 믿지 않고 파일 앞부분(매직 바이트)으로 이미지 형식을 판별한다 */
export function sniffImageType(buf: Buffer): (typeof ALLOWED_IMAGE_TYPES)[number] | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

/** 문서: PDF(%PDF-) 또는 이미지 */
export function sniffDocumentType(buf: Buffer): (typeof ALLOWED_DOCUMENT_TYPES)[number] | null {
  if (buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-') return 'application/pdf';
  return sniffImageType(buf);
}

/**
 * multer(busboy)는 multipart 파일 이름을 latin1로 읽는다. 브라우저는 UTF-8로 보내므로
 * latin1 범위 글자만 있고 UTF-8로 다시 읽어 깨지지 않으면 UTF-8로 바꾼다 ("냉장고.pdf"가 "ëì¥ê³ .pdf"로 저장되던 문제).
 */
export function decodeUploadName(name: string): string {
  if (!/[\u0080-\u00ff]/.test(name) || /[^\u0000-\u00ff]/.test(name)) return name;
  const utf8 = Buffer.from(name, 'latin1').toString('utf8');
  return utf8.includes('\ufffd') ? name : utf8;
}

export const cleanName = (name: string, fallback: string) => decodeUploadName(name).replace(/[\\/\u0000-\u001f]/g, '_').slice(0, 200) || fallback;

/** 업로드 파일. files 테이블 소유. 바이트는 StorageService(S3 호환)에 둔다 */
@Injectable()
export class FilesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  async upload(member: WorkspaceMemberContext, file: { buffer: Buffer; originalname: string; size: number } | undefined, purpose: FilePurpose): Promise<StoredFileDto> {
    if (!file) throw new AppError('VALIDATION_FAILED', 400, '파일을 선택하세요');
    if (file.size > FILE_MAX_BYTES) throw new AppError('FILE_TOO_LARGE', 413, '파일이 너무 큽니다 (최대 5MB)');
    const mimeType = sniffImageType(file.buffer);
    if (!mimeType) throw new AppError('FILE_TYPE_UNSUPPORTED', 415, 'JPG, PNG, WEBP 이미지만 올릴 수 있습니다');

    const id = randomUUID();
    const storageKey = `workspaces/${member.workspaceId}/${id}`;
    // 저장소에 먼저 쓰고 DB 행을 만든다. DB 실패 시 객체를 지워 고아를 남기지 않는다
    await this.storage.put(storageKey, file.buffer, mimeType);
    try {
      const created = await this.prisma.storedFile.create({
        data: {
          id,
          workspaceId: member.workspaceId,
          storageKey,
          // 경로 구분자·제어 문자 제거 (표시용)
          originalName: cleanName(file.originalname, 'image'),
          mimeType,
          size: file.size,
          purpose,
          uploadedById: member.userId,
        },
      });
      return toDto(created);
    } catch (error) {
      await this.storage.deleteQuietly([storageKey]);
      throw error;
    }
  }

  /** 일반 파일 열기 (물건 사진). 문서 파일은 문서 모듈의 다운로드(권한·이력 확인)로만 연다 */
  async open(workspaceId: string, id: string): Promise<{ file: StoredFileDto; stream: Readable }> {
    const file = await this.prisma.storedFile.findFirst({ where: { id, workspaceId } });
    if (!file || file.purpose === 'document') throw Errors.notFound('파일');
    return { file: toDto(file), stream: await this.storage.get(file.storageKey) };
  }

  private encryptionKey(): Buffer {
    const key = env().FILE_ENCRYPTION_KEY;
    if (!key) throw new AppError('FILE_ENCRYPTION_UNAVAILABLE', 503, '문서 암호화 키가 설정되지 않아 문서를 올리거나 열 수 없습니다');
    return Buffer.from(key, 'base64');
  }

  /** 읽기용 키 목록: 지금 키, (교체 중이면) 이전 키 */
  private decryptionKeys(): Buffer[] {
    const previous = env().FILE_ENCRYPTION_KEY_PREVIOUS;
    return [this.encryptionKey(), ...(previous ? [Buffer.from(previous, 'base64')] : [])];
  }

  /**
   * 문서 키 교체 (ops-cli rotate-file-key, docs/OPERATIONS.md §4): 이전 키로 암호화된 문서 파일을 지금 키로 다시 암호화한다.
   * 지금 키로 열리는 파일은 건너뛰므로 중간에 멈춰도 다시 실행하면 이어서 한다.
   */
  async reencryptDocuments(log: (line: string) => void = () => undefined): Promise<{ checked: number; rotated: number; failed: number }> {
    const keys = this.decryptionKeys();
    const current = keys[0]!;
    const result = { checked: 0, rotated: 0, failed: 0 };
    let cursor: string | undefined;
    for (;;) {
      const batch = await this.prisma.storedFile.findMany({
        where: { encrypted: true },
        orderBy: { id: 'asc' },
        take: 100,
        ...(cursor && { cursor: { id: cursor }, skip: 1 }),
        select: { id: true, storageKey: true },
      });
      if (batch.length === 0) break;
      for (const file of batch) {
        result.checked++;
        try {
          const { body, keyIndex } = decryptWithKeys(await this.storage.getBuffer(file.storageKey), keys);
          if (keyIndex === 0) continue;
          await this.storage.put(file.storageKey, encryptFile(body, current), 'application/octet-stream');
          result.rotated++;
        } catch (e) {
          result.failed++;
          log(`실패 ${file.id}: ${(e as Error).message}`);
        }
      }
      cursor = batch[batch.length - 1]!.id;
    }
    return result;
  }

  /**
   * 문서 파일 업로드 (문서 모듈용): PDF·이미지 10MB까지, 내용으로 형식 판별, AES-256-GCM으로 암호화해 저장.
   * 저장소에 먼저 쓰고 DB 행은 호출한 쪽 트랜잭션에서 만든다 → 트랜잭션이 실패하면 removeObjects로 객체를 지운다.
   */
  async putDocument(
    tx: Tx,
    member: WorkspaceMemberContext,
    file: { buffer: Buffer; originalname: string; size: number } | undefined,
  ): Promise<{ file: StoredFileDto; storageKey: string }> {
    if (!file) throw new AppError('VALIDATION_FAILED', 400, '파일을 선택하세요');
    if (file.size > DOCUMENT_MAX_BYTES) throw new AppError('FILE_TOO_LARGE', 413, '파일이 너무 큽니다 (최대 10MB)');
    const mimeType = sniffDocumentType(file.buffer);
    if (!mimeType) throw new AppError('FILE_TYPE_UNSUPPORTED', 415, 'PDF, JPG, PNG, WEBP 파일만 올릴 수 있습니다');
    const key = this.encryptionKey();
    const id = randomUUID();
    const storageKey = `workspaces/${member.workspaceId}/documents/${id}`;
    await this.storage.put(storageKey, encryptFile(file.buffer, key), 'application/octet-stream');
    try {
      const created = await tx.storedFile.create({
        data: {
          id,
          workspaceId: member.workspaceId,
          storageKey,
          originalName: cleanName(file.originalname, 'document'),
          mimeType,
          size: file.size,
          purpose: 'document',
          encrypted: true,
          uploadedById: member.userId,
        },
      });
      return { file: toDto(created), storageKey };
    } catch (error) {
      await this.storage.deleteQuietly([storageKey]);
      throw error;
    }
  }

  /** 문서 파일 열기 (문서 모듈이 권한 확인·이력 기록 후 호출). 복호화한 내용을 돌려준다 */
  async readDocument(workspaceId: string, fileId: string): Promise<{ file: StoredFileDto; body: Buffer }> {
    const file = await this.prisma.storedFile.findFirst({ where: { id: fileId, workspaceId, purpose: 'document' } });
    if (!file) throw Errors.notFound('파일');
    const raw = await this.storage.getBuffer(file.storageKey);
    if (!file.encrypted) return { file: toDto(file), body: raw };
    try {
      return { file: toDto(file), body: decryptWithKeys(raw, this.decryptionKeys()).body };
    } catch (e) {
      if (e instanceof AppError) throw e;
      throw new AppError('INTERNAL', 500, '문서를 복호화하지 못했습니다 (키가 바뀌었거나 파일이 손상됨)');
    }
  }

  /** 다른 모듈(물건 사진)이 파일 참조를 저장하기 전에 같은 Workspace의 이미지인지 확인한다 */
  async assertImage(tx: Tx | PrismaService, workspaceId: string, fileId: string): Promise<void> {
    const file = await tx.storedFile.findFirst({ where: { id: fileId, workspaceId }, select: { mimeType: true } });
    if (!file) throw Errors.notFound('파일');
    if (!(ALLOWED_IMAGE_TYPES as readonly string[]).includes(file.mimeType)) {
      throw new AppError('FILE_TYPE_UNSUPPORTED', 415, '이미지 파일이 아닙니다');
    }
  }

  /** 트랜잭션 안에서 DB 행 삭제 → 반환된 키는 커밋 후 removeObjects로 지운다 */
  async deleteRecords(tx: Tx, workspaceId: string, ids: string[]): Promise<string[]> {
    if (!ids.length) return [];
    const rows = await tx.storedFile.findMany({ where: { workspaceId, id: { in: ids } }, select: { storageKey: true } });
    await tx.storedFile.deleteMany({ where: { workspaceId, id: { in: ids } } });
    return rows.map((r) => r.storageKey);
  }

  removeObjects(keys: string[]): Promise<void> {
    return this.storage.deleteQuietly(keys);
  }

  async delete(member: WorkspaceMemberContext, id: string): Promise<void> {
    const keys = await this.prisma.$transaction(async (tx) => {
      // 문서 파일은 문서 모듈에서만 지운다 (버전 기록과 함께)
      const doc = await tx.storedFile.findFirst({ where: { id, workspaceId: member.workspaceId, purpose: 'document' }, select: { id: true } });
      if (doc) throw Errors.notFound('파일');
      const keys = await this.deleteRecords(tx, member.workspaceId, [id]);
      if (!keys.length) throw Errors.notFound('파일');
      return keys;
    });
    await this.removeObjects(keys);
  }
}
