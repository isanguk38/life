package os.life.capture

import android.app.Activity
import android.content.ComponentName
import android.content.Intent
import android.graphics.Typeface
import android.os.Build
import android.os.Bundle
import android.provider.Settings as AndroidSettings
import android.text.InputType
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.view.WindowInsets

/**
 * 연결 화면. 화면 구성은 레이아웃 XML 없이 코드로 만든다 (외부 라이브러리 없음).
 * 1) 서버 주소 + 웹에서 받은 연결 코드로 등록 → 기기 토큰 저장
 * 2) 알림 접근 허용 안내, 대기열·마지막 전송 결과, 제외할 앱 설정
 */
class MainActivity : Activity() {
    private lateinit var settings: Settings
    private lateinit var root: LinearLayout

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        settings = Settings(this)
        root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            val pad = dp(20)
            setPadding(pad, pad, pad, pad)
        }
        val scroll = ScrollView(this).apply { addView(root) }
        // Android 15+는 화면을 상태 표시줄·내비게이션 바 아래까지 그리므로 그만큼 안쪽 여백을 준다
        scroll.setOnApplyWindowInsetsListener { v, insets ->
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.ime())
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            }
            insets
        }
        setContentView(scroll)
    }

    override fun onResume() {
        super.onResume()
        render()
    }

    private fun render() {
        root.removeAllViews()
        if (settings.connected) renderConnected() else renderSetup()
    }

    private fun renderSetup() {
        heading("Life OS 결제 알림 연결")
        body("웹의 재정 화면 → '결제 알림 연결' → '기기 연결'에서 서버 주소와 연결 코드를 확인하세요. 코드는 10분 동안 한 번만 쓸 수 있습니다.")
        val server = input("서버 주소 (예: http://192.168.0.10:8080)", settings.serverUrl.orEmpty(), InputType.TYPE_TEXT_VARIATION_URI)
        val code = input("연결 코드 (8자리)", "", InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS)
        val name = input("이 휴대폰 이름", settings.deviceName ?: Build.MODEL, InputType.TYPE_CLASS_TEXT)
        settings.lastResult?.let { body(it) }
        val status = body("")
        val button = button("연결") {}
        button.setOnClickListener {
            val url = server.text.toString().trim()
            val c = code.text.toString().trim().uppercase()
            val n = name.text.toString().trim().ifEmpty { Build.MODEL }
            if (!url.startsWith("http://") && !url.startsWith("https://")) {
                status.text = "서버 주소는 http:// 또는 https://로 시작해야 합니다"
                return@setOnClickListener
            }
            button.isEnabled = false
            status.text = "연결 중…"
            Thread {
                val result = runCatching { ApiClient(url).enroll(c, n) }
                runOnUiThread {
                    button.isEnabled = true
                    result.onSuccess {
                        settings.serverUrl = url
                        settings.token = it.token
                        settings.deviceName = n
                        settings.workspaceName = it.workspaceName
                        settings.lastResult = null
                        render()
                    }.onFailure { e ->
                        status.text = when (e) {
                            is ApiClient.ApiException -> e.message
                            else -> "서버에 연결할 수 없습니다. 주소와 Wi‑Fi를 확인하세요"
                        }
                    }
                }
            }.start()
        }
    }

    private fun renderConnected() {
        heading("연결됨")
        body("공간: ${settings.workspaceName}\n휴대폰 이름: ${settings.deviceName}\n서버: ${settings.serverUrl}")

        val granted = notificationAccessGranted()
        heading(if (granted) "알림 접근 허용됨" else "알림 접근을 허용해 주세요")
        body(
            if (granted) "결제·입출금처럼 보이는 알림(금액 + 승인·결제·입금·출금 등)만 골라 보냅니다. 카드·계좌번호는 끝 4자리만 남기고 가립니다."
            else "설정에서 'Life OS 결제 알림 수집'을 켜야 알림을 받을 수 있습니다.",
        )
        if (!granted) button("알림 접근 설정 열기") { startActivity(Intent(AndroidSettings.ACTION_NOTIFICATION_LISTENER_SETTINGS)) }

        heading("전송")
        body("보낼 알림: ${CaptureQueue(this).count()}건" + (settings.lastResult?.let { "\n$it" } ?: ""))
        button("지금 보내기") {
            SendJobService.schedule(this)
            body("전송을 예약했습니다. 잠시 후 이 화면을 다시 열어 확인하세요.")
        }
        val check = body("")
        button("연결 확인") {
            check.text = "확인 중…"
            Thread {
                val r = runCatching { ApiClient(settings.serverUrl!!, settings.token).status() }
                runOnUiThread {
                    r.onSuccess { (device, ws) -> check.text = "정상: $ws / $device" }
                        .onFailure { e ->
                            if (e is ApiClient.ApiException && e.status == 401) {
                                settings.disconnect()
                                settings.lastResult = "웹에서 연결이 해제되었습니다. 다시 연결하세요"
                                render()
                            } else {
                                check.text = (e as? ApiClient.ApiException)?.message ?: "서버에 연결할 수 없습니다"
                            }
                        }
                }
            }.start()
        }

        val seen = settings.seenApps()
        if (seen.isNotEmpty()) {
            heading("보내지 않을 앱")
            body("결제가 아닌 메시지(예: 대화 앱)가 잘못 잡히면 체크하세요.")
            val excluded = settings.excludedPackages.toMutableSet()
            for ((pkg, label) in seen.entries.sortedBy { it.value }) {
                root.addView(CheckBox(this).apply {
                    text = label
                    isChecked = pkg in excluded
                    setOnCheckedChangeListener { _, checked ->
                        if (checked) excluded.add(pkg) else excluded.remove(pkg)
                        settings.excludedPackages = excluded.toSet()
                    }
                })
            }
        }

        heading("연결 끊기")
        body("이 휴대폰에서 연결 정보를 지웁니다. 웹의 '결제 알림 연결'에서도 이 기기를 해제하세요.")
        button("이 휴대폰 연결 끊기") {
            settings.disconnect()
            render()
        }
        body("배터리 최적화 때문에 알림 전송이 늦어지면 설정 → 앱 → Life OS 결제 알림 → 배터리 → '제한 없음'으로 바꾸세요.")
    }

    private fun notificationAccessGranted(): Boolean {
        val enabled = AndroidSettings.Secure.getString(contentResolver, "enabled_notification_listeners").orEmpty()
        val me = ComponentName(this, CaptureListenerService::class.java).flattenToString()
        return enabled.split(':').any { it == me }
    }

    /* ── 작은 화면 구성 도우미 ── */

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    private fun heading(text: String) = TextView(this).apply {
        this.text = text
        textSize = 18f
        setTypeface(typeface, Typeface.BOLD)
        setPadding(0, dp(16), 0, dp(4))
        root.addView(this)
    }

    private fun body(text: String) = TextView(this).apply {
        this.text = text
        textSize = 14f
        setPadding(0, dp(2), 0, dp(6))
        root.addView(this)
    }

    private fun input(hint: String, value: String, type: Int) = EditText(this).apply {
        this.hint = hint
        setText(value)
        inputType = InputType.TYPE_CLASS_TEXT or type
        isSingleLine = true
        root.addView(this)
    }

    private fun button(text: String, onClick: () -> Unit) = Button(this).apply {
        this.text = text
        setOnClickListener { onClick() }
        root.addView(this)
    }
}
