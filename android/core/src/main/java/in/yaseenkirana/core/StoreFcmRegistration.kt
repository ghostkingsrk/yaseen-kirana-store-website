package `in`.yaseenkirana.core

import android.content.Context
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/** Registers native device tokens through the existing server-side FCM function. */
object StoreFcmRegistration {
    private val http = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .build()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val jsonType = "application/json; charset=utf-8".toMediaType()

    fun register(context: Context, token: String, role: String) {
        if (role != "customer" && role != "admin") return
        val app = context.applicationContext
        scope.launch {
            val prefs = app.getSharedPreferences("yaseen_store_session", Context.MODE_PRIVATE)
            val accessToken = prefs.getString("access_token", null)
            if (role == "admin" && accessToken.isNullOrBlank()) return@launch
            val body = JSONObject()
                .put("action", "register")
                .put("role", role)
                .put("platform", "android")
                .put("token", token)
            if (role == "customer") {
                val mobile = prefs.getString("customer_mobile", null)
                if (!mobile.isNullOrBlank()) body.put("customer_mobile", mobile)
            }
            val request = Request.Builder()
                .url(SupabaseConfig.BASE_URL + "/functions/v1/yaseen-fcm")
                .header("apikey", SupabaseConfig.PUBLISHABLE_KEY)
                .header("Authorization", "Bearer " + (accessToken ?: SupabaseConfig.PUBLISHABLE_KEY))
                .header("Content-Type", "application/json")
                .post(body.toString().toRequestBody(jsonType))
                .build()
            runCatching { http.newCall(request).execute().use { response ->
                if (!response.isSuccessful) throw IllegalStateException("FCM registration failed: HTTP " + response.code)
            } }
        }
    }

    fun saveCustomerMobile(context: Context, mobile: String) {
        context.getSharedPreferences("yaseen_store_session", Context.MODE_PRIVATE)
            .edit().putString("customer_mobile", mobile.filter(Char::isDigit)).apply()
    }
}
