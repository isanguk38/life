import { z } from 'zod';
import type { TransactionKind } from './life';

/**
 * Phase 2.5 결제 알림 자동 등록 계약.
 * Android 수집기가 결제·입출금 알림을 보내면 재정 거래(확인 전)로 등록한다.
 * 금융사별 규칙 없이 금액·수입/지출·취소 여부만 자동으로 정하고, 결제한 곳·카테고리는 사람이 확인한다.
 */

/* ───────────── 기기 등록 ───────────── */

/** 등록 코드: 혼동 문자(0/O, 1/I/L) 없는 8자 */
export const CAPTURE_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const CAPTURE_CODE_LENGTH = 8;
export const CAPTURE_CODE_TTL_MINUTES = 10;

export interface CaptureEnrollmentDto {
  /** 수집 앱에 입력할 코드 (한 번만 표시) */
  code: string;
  expiresAt: string;
}

export const enrollDeviceSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(new RegExp(`^[${CAPTURE_CODE_ALPHABET}]{${CAPTURE_CODE_LENGTH}}$`), '등록 코드를 확인하세요'),
  deviceName: z.string().trim().min(1).max(60),
});
export type EnrollDeviceInput = z.infer<typeof enrollDeviceSchema>;

export interface EnrollDeviceResultDto {
  deviceId: string;
  /** 기기 토큰 (이 응답에서만 원문 제공, 서버는 해시만 저장) */
  token: string;
  workspaceName: string;
}

export interface CaptureDeviceDto {
  id: string;
  name: string;
  userName: string | null;
  lastSeenAt: string | null;
  createdAt: string;
  /** 지금 요청한 사용자가 등록한 기기 */
  mine: boolean;
}

export interface CaptureDeviceStatusDto {
  deviceName: string;
  workspaceName: string;
}

/* ───────────── 수집 ───────────── */

export const captureItemSchema = z.object({
  dedupKey: z.string().min(16).max(128).regex(/^[A-Za-z0-9._:-]+$/),
  packageName: z.string().trim().min(1).max(200),
  appName: z.string().trim().min(1).max(60),
  title: z.string().trim().max(200).nullable().optional(),
  text: z.string().trim().min(1).max(1000),
  postedAt: z.string().datetime({ offset: true }),
});
export type CaptureItemInput = z.infer<typeof captureItemSchema>;

export const captureBatchSchema = z.object({
  items: z.array(captureItemSchema).min(1).max(50),
});
export type CaptureBatchInput = z.infer<typeof captureBatchSchema>;

export interface CaptureBatchResultDto {
  /** 이번 요청에서 처음 받은 알림 수 */
  accepted: number;
  /** 이미 받은 알림 (재전송) */
  duplicates: number;
  /** 거래를 만든 수 */
  created: number;
  noAmount: number;
  ignored: number;
}

export const CaptureStatuses = ['CREATED', 'NO_AMOUNT', 'IGNORED', 'DISMISSED'] as const;
export type CaptureStatus = (typeof CaptureStatuses)[number];
export const CAPTURE_STATUS_LABEL: Record<CaptureStatus, string> = {
  CREATED: '거래 등록',
  NO_AMOUNT: '금액 없음',
  IGNORED: '수집 제외',
  DISMISSED: '삭제됨',
};

export interface CaptureDto {
  id: string;
  appName: string;
  text: string;
  postedAt: string;
  status: CaptureStatus;
  amount: number | null;
  kind: TransactionKind | null;
  isCancel: boolean;
  transactionId: string | null;
  deviceName: string | null;
}

export const captureListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

export interface MerchantCategoryDto {
  merchant: string;
  categoryId: string;
}

/* ───────────── 알림 분석 (순수 함수) ───────────── */

export interface ParsedPaymentNotification {
  /** 수집하지 않는 알림 (인증번호·보안 알림 등) */
  ignore: boolean;
  amount: number | null;
  kind: TransactionKind;
  isCancel: boolean;
}

const IGNORE_RE = /인증\s?번호|인증코드|OTP|비밀번호|보안\s?코드|본인\s?확인/i;
/** 금액이 아닌 숫자 (잔액·누적·한도 등)는 금액 후보에서 뺀다 */
const NON_AMOUNT_RE = /(잔액|누적|한도|이용\s?가능|남은\s?금액|포인트)\s*[:：]?\s*(₩\s?)?[\d,]+\s*원?/g;
const AMOUNT_RE = /(?:₩\s?([\d,]+)|([\d,]+)\s?원)/;
const INCOME_RE = /입금|급여|이자|환급|받았|받기|입금됨|충전/;
const EXPENSE_RE = /출금|결제|승인|이체|송금|보냈|납부|자동이체|사용/;
const CANCEL_RE = /취소|환불/;

/**
 * 결제·입출금 알림에서 금액과 거래 종류만 뽑는다. 금융사별 규칙 없음.
 * - 잔액·누적 금액은 제외하고 첫 번째 금액을 쓴다.
 * - "입금" 계열이면서 출금 계열 단어가 없으면 수입, 그 외는 지출.
 * - 취소·환불이면 돈이 돌아온 것이므로 수입으로 두고 isCancel로 표시한다 (사람이 확인).
 */
export function parsePaymentNotification(title: string | null | undefined, text: string): ParsedPaymentNotification {
  const full = `${title ?? ''}\n${text}`;
  const isCancel = CANCEL_RE.test(full);
  if (IGNORE_RE.test(full)) return { ignore: true, amount: null, kind: 'EXPENSE', isCancel };

  const cleaned = full.replace(NON_AMOUNT_RE, ' ');
  const m = cleaned.match(AMOUNT_RE);
  const digits = (m?.[1] ?? m?.[2] ?? '').replace(/,/g, '');
  const n = digits ? Number(digits) : NaN;
  const amount = Number.isSafeInteger(n) && n > 0 && n <= 999_999_999_999 ? n : null;

  const income = INCOME_RE.test(full) && !EXPENSE_RE.test(full);
  const kind: TransactionKind = isCancel || income ? 'INCOME' : 'EXPENSE';
  return { ignore: false, amount, kind, isCancel };
}

/** 중복 의심 판단 시간 창 (밀리초) */
export const CAPTURE_DUPLICATE_WINDOW_MS = 2 * 60 * 1000;

/**
 * 카드·계좌번호처럼 보이는 숫자열(숫자 8개 이상, 하이픈·별표 허용)을 끝 4자리만 남기고 가린다.
 * 기기에서 먼저 가리고, 서버도 저장 전에 한 번 더 적용한다. 쉼표가 있는 금액(12,000원)은 건드리지 않는다.
 */
export function maskSensitiveNumbers(text: string): string {
  return text.replace(/\d[\d*\- ]{6,}[\d*]/g, (run) => {
    const digits = run.replace(/\D/g, '').length;
    if (digits + (run.match(/\*/g)?.length ?? 0) < 8) return run;
    let keep = 4;
    const chars = run.split('');
    for (let i = chars.length - 1; i >= 0; i--) {
      if (/\d/.test(chars[i]!)) {
        if (keep > 0) keep--;
        else chars[i] = '*';
      }
    }
    return chars.join('');
  });
}
