package os.life.capture

import java.security.MessageDigest

/**
 * 기기에서 하는 1차 판단. 금융사별 규칙 없이 "금액 + 결제·입출금 단어"가 함께 있는 알림만 보낸다.
 * 금액·수입/지출 판단은 서버(@life-os/contracts parsePaymentNotification)가 한다.
 */
object PaymentFilter {
    private val AMOUNT = Regex("""₩\s?[\d,]+|[\d,]*\d\s?원""")
    private val KEYWORD = Regex("""승인|결제|출금|입금|이체|송금|사용|취소|환불|납부|충전|지급|보냈|받았""")
    private val IGNORE = Regex("""인증\s?번호|인증코드|OTP|비밀번호|보안\s?코드|본인\s?확인""", RegexOption.IGNORE_CASE)

    fun isPaymentLike(title: String?, text: String): Boolean {
        val full = "${title.orEmpty()}\n$text"
        if (IGNORE.containsMatchIn(full)) return false
        return AMOUNT.containsMatchIn(full) && KEYWORD.containsMatchIn(full)
    }

    private val NUMBER_RUN = Regex("""\d[\d*\- ]{6,}[\d*]""")

    /** 카드·계좌번호처럼 보이는 숫자열(숫자 8개 이상)을 끝 4자리만 남기고 가린다. 서버도 한 번 더 가린다 */
    fun mask(text: String): String = NUMBER_RUN.replace(text) { m ->
        val run = m.value
        val count = run.count { it.isDigit() || it == '*' }
        if (count < 8) return@replace run
        var keep = 4
        val chars = run.toCharArray()
        for (i in chars.indices.reversed()) {
            if (chars[i].isDigit()) {
                if (keep > 0) keep-- else chars[i] = '*'
            }
        }
        String(chars)
    }

    /**
     * 같은 알림이 갱신·재게시돼도 같은 키가 되도록: 패키지 + 알림 시각(Notification.when) + 본문 해시.
     * 서버가 (공간, 키) unique로 한 번만 반영한다.
     */
    fun dedupKey(packageName: String, whenMillis: Long, title: String?, text: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest("${title.orEmpty()}\n$text".toByteArray(Charsets.UTF_8))
        val hash = digest.take(8).joinToString("") { "%02x".format(it) }
        val pkg = packageName.filter { it.isLetterOrDigit() || it == '.' || it == '_' }.take(80)
        return "$pkg:$whenMillis:$hash"
    }
}
