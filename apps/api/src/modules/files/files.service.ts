import { Injectable } from '@nestjs/common';
import { ALLOWED_IMAGE_TYPES, FILE_MAX_BYTES, FilePurpose, StoredFileDto } from '@life-os/contracts';
import type { StoredFile } from '@life-os/database';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { AppError, Errors } from '../../common/app-error';
import { WorkspaceMemberContext } from '../../common/request-context';
import { PrismaService, Tx } from '../../infrastructure/prisma.service';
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
          originalName: file.originalname.replace(/[\\/\u0000-\u001f]/g, '_').slice(0, 200) || 'image',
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

  async open(workspaceId: string, id: string): Promise<{ file: StoredFileDto; stream: Readable }> {
    const file = await this.prisma.storedFile.findFirst({ where: { id, workspaceId } });
    if (!file) throw Errors.notFound('파일');
    return { file: toDto(file), stream: await this.storage.get(file.storageKey) };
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
      const keys = await this.deleteRecords(tx, member.workspaceId, [id]);
      if (!keys.length) throw Errors.notFound('파일');
      return keys;
    });
    await this.removeObjects(keys);
  }
}
