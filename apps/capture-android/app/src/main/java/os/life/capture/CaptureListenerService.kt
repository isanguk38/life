package os.life.capture

import android.app.Notification
import android.content.pm.PackageManager
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import java.time.Instant

/**
 * 모든 앱의 알림 중 결제·입출금처럼 보이는 것만 골라 대기열에 넣고 전송 작업을 예약한다.
 * 알림 본문은 카드·계좌번호를 가린 뒤에만 저장·전송한다.
 */
class CaptureListenerService : NotificationListenerService() {

    override fun onNotificationPosted(sbn: StatusBarNotification) {
        val settings = Settings(this)
        if (!settings.connected) return
        val pkg = sbn.packageName
        if (pkg == packageName || pkg in settings.excludedPackages) return

        val n = sbn.notification
        if (n.flags and Notification.FLAG_GROUP_SUMMARY != 0) return
        if (n.flags and Notification.FLAG_ONGOING_EVENT != 0) return

        val extras = n.extras
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()
        val text = (extras.getCharSequence(Notification.EXTRA_BIG_TEXT) ?: extras.getCharSequence(Notification.EXTRA_TEXT))?.toString()
        if (text.isNullOrBlank()) return
        if (!PaymentFilter.isPaymentLike(title, text)) return

        val maskedTitle = title?.let(PaymentFilter::mask)
        val maskedText = PaymentFilter.mask(text)
        val whenMillis = if (n.`when` > 0) n.`when` else sbn.postTime
        val label = appLabel(pkg)
        settings.markSeen(pkg, label)

        CaptureQueue(this).add(
            QueuedCapture(
                id = 0,
                dedupKey = PaymentFilter.dedupKey(pkg, whenMillis, maskedTitle, maskedText),
                packageName = pkg,
                appName = label,
                title = maskedTitle,
                text = maskedText,
                postedAt = Instant.ofEpochMilli(whenMillis).toString(),
            ),
        )
        sendNow()
    }

    /** 연결이 생겼을 때 대기열에 남은 알림도 바로 보낸다 */
    override fun onListenerConnected() {
        if (Settings(this).connected && CaptureQueue(this).count() > 0) sendNow()
    }

    /**
     * 알림 접근 서비스는 실행 중인 바인드 서비스라 바로 보낼 수 있다 (백그라운드 작업 지연 없음).
     * 실패하면 JobScheduler 작업(네트워크 연결 시 실행, 지수 백오프)에 맡긴다. 동시에 한 번만 보낸다.
     */
    private fun sendNow() {
        if (!sending.compareAndSet(false, true)) {
            SendJobService.schedule(this)
            return
        }
        val context = applicationContext
        Thread {
            try {
                val retry = runCatching { SendJobService.sendAll(context) }.getOrElse { true }
                if (retry) SendJobService.schedule(context)
            } finally {
                sending.set(false)
            }
        }.start()
    }

    companion object {
        private val sending = java.util.concurrent.atomic.AtomicBoolean(false)
    }

    private fun appLabel(pkg: String): String = try {
        packageManager.getApplicationLabel(packageManager.getApplicationInfo(pkg, 0)).toString()
    } catch (_: PackageManager.NameNotFoundException) {
        pkg
    }
}
