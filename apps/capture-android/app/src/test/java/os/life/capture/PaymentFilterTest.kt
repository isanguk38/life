package os.life.capture

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PaymentFilterTest {
    @Test
    fun `카드 승인·입금·간편결제 알림은 보낸다`() {
        assertTrue(PaymentFilter.isPaymentLike("신한카드 승인", "신한카드(1234) 승인 12,500원 일시불 스타벅스"))
        assertTrue(PaymentFilter.isPaymentLike("입금", "홍길동님이 50,000원을 입금했어요"))
        assertTrue(PaymentFilter.isPaymentLike("토스", "₩8,900 결제했어요"))
        assertTrue(PaymentFilter.isPaymentLike("[Web발신]", "[KB]12/11 출금 30000원 잔액 350,000원"))
    }

    @Test
    fun `금액이나 결제 단어가 없거나 인증번호면 보내지 않는다`() {
        assertFalse(PaymentFilter.isPaymentLike("토스", "이번 달 소비 리포트가 도착했어요"))
        assertFalse(PaymentFilter.isPaymentLike("쇼핑", "오늘만 30,000원 할인 쿠폰"))
        assertFalse(PaymentFilter.isPaymentLike("[Web발신]", "인증번호 [123456] 결제 승인을 위해 입력하세요 1,000원"))
    }

    @Test
    fun `카드·계좌번호는 끝 4자리만 남긴다 (서버와 같은 규칙)`() {
        assertEquals("카드 ****-****-****-3456 승인", PaymentFilter.mask("카드 1234-5678-9012-3456 승인"))
        assertEquals("***-***-**6789 입금", PaymentFilter.mask("110-123-456789 입금"))
        assertEquals("12,500원 12/10 13:05 (1234)", PaymentFilter.mask("12,500원 12/10 13:05 (1234)"))
    }

    @Test
    fun `같은 알림은 같은 키, 다른 알림은 다른 키`() {
        val a = PaymentFilter.dedupKey("com.shinhan.card", 1_765_400_000_000, "승인", "12,500원")
        assertEquals(a, PaymentFilter.dedupKey("com.shinhan.card", 1_765_400_000_000, "승인", "12,500원"))
        assertNotEquals(a, PaymentFilter.dedupKey("com.shinhan.card", 1_765_400_060_000, "승인", "12,500원"))
        assertTrue(Regex("^[A-Za-z0-9._:-]{16,128}$").matches(a))
    }
}
