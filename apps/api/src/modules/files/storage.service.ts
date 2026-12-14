import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Readable } from 'node:stream';
import { AppError } from '../../common/app-error';
import { env } from '../../infrastructure/env';

/**
 * S3 호환 객체 저장소 어댑터 (로컬: RustFS, 운영: S3 등).
 * 설정이 없거나 연결할 수 없으면 앱은 계속 동작하고 파일 기능만 503을 반환한다.
 */
@Injectable()
export class StorageService implements OnModuleInit {
  private readonly logger = new Logger(StorageService.name);
  private client: S3Client | null = null;
  private ready = false;
  private readonly bucket = env().S3_BUCKET;

  async onModuleInit(): Promise<void> {
    const { S3_ENDPOINT, S3_ACCESS_KEY, S3_SECRET_KEY, S3_REGION } = env();
    if (!S3_ENDPOINT || !S3_ACCESS_KEY || !S3_SECRET_KEY) {
      this.logger.warn('S3 설정이 없어 파일 업로드를 사용할 수 없습니다');
      return;
    }
    this.client = new S3Client({
      endpoint: S3_ENDPOINT,
      region: S3_REGION,
      forcePathStyle: true,
      credentials: { accessKeyId: S3_ACCESS_KEY, secretAccessKey: S3_SECRET_KEY },
    });
    await this.ensureBucket();
  }

  /** 버킷 확인·생성. 시작 시 실패해도 이후 요청에서 다시 시도한다 */
  private async ensureBucket(): Promise<boolean> {
    if (!this.client) return false;
    if (this.ready) return true;
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
      this.ready = true;
    } catch {
      try {
        await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
        this.ready = true;
      } catch (error) {
        this.logger.warn(`파일 저장소에 연결할 수 없습니다: ${(error as Error).message}`);
      }
    }
    return this.ready;
  }

  private async requireClient(): Promise<S3Client> {
    if (!this.client || !(await this.ensureBucket())) {
      throw new AppError('FILE_STORAGE_UNAVAILABLE', 503, '파일 저장소를 사용할 수 없습니다. 잠시 후 다시 시도하세요');
    }
    return this.client;
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    const client = await this.requireClient();
    await client.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentType }));
  }

  /** 상태 확인용 (Phase 7) */
  async ping(): Promise<'up' | 'down' | 'not_configured'> {
    if (!this.client) return 'not_configured';
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
      return 'up';
    } catch {
      return 'down';
    }
  }

  /** 버킷의 모든 객체 키 (백업용, Phase 7) */
  async listKeys(): Promise<string[]> {
    const client = await this.requireClient();
    const keys: string[] = [];
    let token: string | undefined;
    do {
      const page = await client.send(new ListObjectsV2Command({ Bucket: this.bucket, ContinuationToken: token }));
      for (const o of page.Contents ?? []) if (o.Key) keys.push(o.Key);
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return keys;
  }

  async getBuffer(key: string): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const chunk of await this.get(key)) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
    return Buffer.concat(chunks);
  }

  async get(key: string): Promise<Readable> {
    const client = await this.requireClient();
    const result = await client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    if (!(result.Body instanceof Readable)) throw new AppError('NOT_FOUND', 404, '파일을 찾을 수 없습니다');
    return result.Body;
  }

  /** 삭제 실패는 기록만 한다 (DB 행이 먼저 지워져 접근은 이미 불가능 — 고아 객체 정리는 Phase 4 스케줄러) */
  async deleteQuietly(keys: string[]): Promise<void> {
    if (!keys.length || !this.client) return;
    for (const key of keys) {
      try {
        await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
      } catch (error) {
        this.logger.warn(`파일 객체 삭제 실패 (${key}): ${(error as Error).message}`);
      }
    }
  }
}
