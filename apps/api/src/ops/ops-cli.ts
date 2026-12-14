import 'reflect-metadata';
import { spawn } from 'node:child_process';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import type { INestApplicationContext } from '@nestjs/common';
import { backupFileName, backupsToPrune, BackupEntry, DB_DUMP_NAME, OBJECT_PREFIX, openBackup, sealBackup } from './backup-format';

/**
 * 운영 명령 (docs/OPERATIONS.md). 빌드 후 apps/api에서:
 *   node dist/ops/ops-cli.js backup [--dir ../../backups] [--keep 14]
 *   node dist/ops/ops-cli.js verify <파일>
 *   node dist/ops/ops-cli.js restore <파일> --target-db <이름> [--objects] [--yes]
 *   node dist/ops/ops-cli.js rotate-file-key
 * DB 도구(pg_dump·pg_restore·psql)는 기본으로 docker compose의 postgres 컨테이너 안에서 실행한다 (PG_TOOLS=local이면 이 컴퓨터의 것).
 */

const REPO_ROOT = resolve(__dirname, '../../../..');

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);
const say = (line: string) => process.stdout.write(`${line}\n`);

function dbInfo(url: string): { user: string; db: string } {
  const u = new URL(url);
  return { user: decodeURIComponent(u.username), db: u.pathname.replace(/^\//, '') };
}

/** pg 도구 실행. stdin으로 데이터를 넣거나 stdout을 모은다. 비밀번호는 인자에 넣지 않는다 */
function pgTool(tool: 'pg_dump' | 'pg_restore' | 'psql', args: string[], input?: Buffer): Promise<Buffer> {
  const local = process.env.PG_TOOLS === 'local';
  const [cmd, full] = local
    ? [tool, args]
    : ['docker', ['compose', '-f', join(REPO_ROOT, 'docker-compose.yml'), 'exec', '-T', 'postgres', tool, ...args]];
  return new Promise((ok, fail) => {
    const child = spawn(cmd, full, { stdio: ['pipe', 'pipe', 'pipe'], env: local ? { ...process.env, PGPASSWORD: new URL(process.env.DATABASE_URL!).password } : process.env });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (d: Buffer) => out.push(d));
    child.stderr.on('data', (d: Buffer) => err.push(d));
    child.on('error', fail);
    child.on('close', (code) => (code === 0 ? ok(Buffer.concat(out)) : fail(new Error(`${tool} 실패 (${code}): ${Buffer.concat(err).toString().trim().slice(0, 500)}`))));
    child.stdin.end(input);
  });
}

function conn(db: string): string[] {
  if (process.env.PG_TOOLS === 'local') {
    const u = new URL(process.env.DATABASE_URL!);
    return ['-h', u.hostname, '-p', u.port || '5432', '-U', decodeURIComponent(u.username), '-d', db];
  }
  return ['-U', dbInfo(process.env.DATABASE_URL!).user, '-d', db];
}

function keyFromEnv(name: 'BACKUP_ENCRYPTION_KEY'): Buffer {
  const v = process.env[name];
  if (!v || Buffer.from(v, 'base64').length !== 32) throw new Error(`${name}가 없거나 32바이트(base64)가 아닙니다`);
  return Buffer.from(v, 'base64');
}

async function appContext(): Promise<INestApplicationContext> {
  process.env.BACKGROUND_WORKER = 'off'; // 이벤트·자동화·스케줄러를 돌리지 않는다 (env()가 처음 읽히기 전)
  const { NestFactory } = await import('@nestjs/core');
  const { AppModule } = await import('../app.module');
  return NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
}

async function backup(): Promise<void> {
  const key = keyFromEnv('BACKUP_ENCRYPTION_KEY');
  const dir = resolve(arg('dir') ?? join(REPO_ROOT, 'backups'));
  const keep = Number(arg('keep') ?? 14);
  const { db } = dbInfo(process.env.DATABASE_URL!);

  say(`DB 덤프: ${db}`);
  const dump = await pgTool('pg_dump', ['-Fc', '--no-owner', ...conn(db)]);
  const entries: BackupEntry[] = [{ name: DB_DUMP_NAME, data: dump }];

  const app = await appContext();
  try {
    const { PrismaService } = await import('../infrastructure/prisma.service');
    const { StorageService } = await import('../modules/files/storage.service');
    const rows = await app
      .get(PrismaService)
      .$queryRawUnsafe<{ migration_name: string }[]>('SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL ORDER BY migration_name DESC LIMIT 1');
    const storage = app.get(StorageService);
    const keys = await storage.listKeys();
    say(`저장소 객체 ${keys.length}개`);
    for (const k of keys) entries.push({ name: OBJECT_PREFIX + k, data: await storage.getBuffer(k) });

    const now = new Date();
    const { file, manifest } = sealBackup(entries, key, rows[0]?.migration_name ?? null, now);
    await mkdir(dir, { recursive: true });
    const path = join(dir, backupFileName(now));
    await writeFile(path, file, { flag: 'wx' });
    // 쓴 파일을 다시 읽어 열어 본다 (디스크 오류로 망가진 백업을 남기지 않게)
    openBackup(await readFile(path), key);
    say(`백업 완료: ${path} (${(file.length / 1024 / 1024).toFixed(2)}MB, 항목 ${manifest.entries.length}개, 마이그레이션 ${manifest.lastMigration})`);

    for (const old of backupsToPrune(await readdir(dir), keep)) {
      await rm(join(dir, old));
      say(`오래된 백업 삭제: ${old}`);
    }
  } finally {
    await app.close();
  }
}

async function verify(): Promise<void> {
  const path = process.argv[3];
  if (!path) throw new Error('파일을 지정하세요');
  const { manifest, entries } = openBackup(await readFile(path), keyFromEnv('BACKUP_ENCRYPTION_KEY'));
  const objects = entries.filter((e) => e.name.startsWith(OBJECT_PREFIX));
  say(`정상: ${basename(path)}`);
  say(`  만든 시각 ${manifest.createdAt}, 마이그레이션 ${manifest.lastMigration}`);
  say(`  DB 덤프 ${((entries.find((e) => e.name === DB_DUMP_NAME)?.data.length ?? 0) / 1024).toFixed(1)}KB, 저장소 객체 ${objects.length}개`);
}

async function restore(): Promise<void> {
  const path = process.argv[3];
  const target = arg('target-db');
  if (!path || !target) throw new Error('사용법: restore <파일> --target-db <DB 이름> [--objects] [--yes]');
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(target)) throw new Error('DB 이름은 소문자·숫자·밑줄만');
  const { db: liveDb } = dbInfo(process.env.DATABASE_URL!);
  if ((target === liveDb || flag('objects')) && !flag('yes')) {
    throw new Error(`지금 쓰는 DB(${liveDb})나 저장소에 덮어쓰려면 --yes가 필요합니다. 먼저 다른 이름의 DB로 복원해 확인하세요`);
  }
  // 전체를 복호화·해시 확인한 뒤에만 쓴다
  const { manifest, entries } = openBackup(await readFile(path), keyFromEnv('BACKUP_ENCRYPTION_KEY'));
  const dump = entries.find((e) => e.name === DB_DUMP_NAME);
  if (!dump) throw new Error('DB 덤프가 없습니다');
  say(`복원: ${basename(path)} (${manifest.createdAt}, 마이그레이션 ${manifest.lastMigration}) → DB ${target}`);

  if (target !== liveDb) {
    const exists = (await pgTool('psql', ['-tA', '-c', `SELECT 1 FROM pg_database WHERE datname = '${target}'`, ...conn('postgres')])).toString().trim();
    if (exists && !flag('yes')) throw new Error(`DB ${target}가 이미 있습니다. 덮어쓰려면 --yes`);
    if (!exists) await pgTool('psql', ['-c', `CREATE DATABASE "${target}"`, ...conn('postgres')]);
  }
  await pgTool('pg_restore', ['--clean', '--if-exists', '--no-owner', '--exit-on-error', ...conn(target)], dump.data);
  say('DB 복원 완료');

  if (flag('objects')) {
    const app = await appContext();
    try {
      const { StorageService } = await import('../modules/files/storage.service');
      const storage = app.get(StorageService);
      const objects = entries.filter((e) => e.name.startsWith(OBJECT_PREFIX));
      for (const o of objects) await storage.put(o.name.slice(OBJECT_PREFIX.length), o.data, 'application/octet-stream');
      say(`저장소 객체 ${objects.length}개 복원`);
    } finally {
      await app.close();
    }
  }
}

async function rotateFileKey(): Promise<void> {
  if (!process.env.FILE_ENCRYPTION_KEY_PREVIOUS) throw new Error('FILE_ENCRYPTION_KEY_PREVIOUS(이전 키)를 설정하고 FILE_ENCRYPTION_KEY에 새 키를 넣은 뒤 실행하세요');
  const app = await appContext();
  try {
    const { FilesService } = await import('../modules/files/files.service');
    const r = await app.get(FilesService).reencryptDocuments(say);
    say(`문서 파일 ${r.checked}개 확인, ${r.rotated}개 새 키로 다시 암호화, 실패 ${r.failed}개`);
    if (r.failed > 0) process.exitCode = 1;
    else say('실패가 없으면 FILE_ENCRYPTION_KEY_PREVIOUS를 지워도 됩니다');
  } finally {
    await app.close();
  }
}

const commands: Record<string, () => Promise<void>> = { backup, verify, restore, 'rotate-file-key': rotateFileKey };

async function main(): Promise<void> {
  const cmd = commands[process.argv[2] ?? ''];
  if (!cmd) {
    say('명령: backup | verify <파일> | restore <파일> --target-db <이름> [--objects] [--yes] | rotate-file-key');
    process.exitCode = 2;
    return;
  }
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL이 필요합니다');
  await cmd();
}

main().catch((e: Error) => {
  process.stderr.write(`오류: ${e.message}\n`);
  process.exitCode = 1;
});
