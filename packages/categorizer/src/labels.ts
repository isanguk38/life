/**
 * 표준 라벨. 재정 모듈의 기본 지출 카테고리 이름과 같다 (packages/contracts DEFAULT_TRANSACTION_CATEGORIES.EXPENSE).
 * 순서를 바꾸면 모델 가중치의 열 순서가 어긋나므로 바꾸려면 다시 학습한다.
 */
export const EXPENSE_LABELS = ['식비', '장보기', '생활용품', '주거·관리비', '교통', '통신', '의료', '문화·여가', '기타'] as const;
export type ExpenseLabel = (typeof EXPENSE_LABELS)[number];

export function isExpenseLabel(v: string): v is ExpenseLabel {
  return (EXPENSE_LABELS as readonly string[]).includes(v);
}
