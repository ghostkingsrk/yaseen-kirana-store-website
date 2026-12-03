package in.yaseenkirana.admin

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

class StoreMessagingService : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        super.onNewToken(token)
        // Admin token registration is wired after the Android FCM endpoint contract is finalized.
    }

    override fun onMessageReceived(message: RemoteMessage) {
        super.onMessageReceived(message)
        // Admin notification channel + exact order deep-link handling will be added next.
    }
}
