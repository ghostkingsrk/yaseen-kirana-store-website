package `in`.yaseenkirana.core

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.MediaType.Companion.toMediaType
import org.json.JSONObject
import java.io.IOException

data class StoreAdminSession(val userId: String, val accessToken: String)

class SupabaseAuthClient(
    private val context: Context,
    private val http: OkHttpClient = OkHttpClient()
) {
    private val prefs get() = context.getSharedPreferences("yaseen_store_session", Context.MODE_PRIVATE)
    private val jsonType = "application/json; charset=utf-8".toMediaType()

    suspend fun signInAdmin(email: String, password: String): StoreAdminSession = withContext(Dispatchers.IO) {
        require(email.isNotBlank() && password.isNotBlank()) { "Email aur password dono bharein." }
        val body = JSONObject().put("email", email.trim()).put("password", password)
        val authRequest = Request.Builder()
            .url(SupabaseConfig.BASE_URL + "/auth/v1/token?grant_type=password")
            .header("apikey", SupabaseConfig.PUBLISHABLE_KEY)
            .header("Content-Type", "application/json")
            .post(body.toString().toRequestBody(jsonType))
            .build()
        val authJson = http.newCall(authRequest).execute().use { response ->
            val text = response.body?.string().orEmpty()
            if (!response.isSuccessful) throw IOException("Login failed: " + errorMessage(text))
            JSONObject(text)
        }
        val token = authJson.optString("access_token")
        val userId = authJson.optJSONObject("user")?.optString("id").orEmpty()
        if (token.isBlank() || userId.isBlank()) throw IOException("Supabase login response incomplete.")

        val checkRequest = Request.Builder()
            .url(SupabaseConfig.BASE_URL + "/rest/v1/store_admin_users?select=user_id&user_id=eq." + userId)
            .header("apikey", SupabaseConfig.PUBLISHABLE_KEY)
            .header("Authorization", "Bearer $token")
            .get().build()
        val rows = http.newCall(checkRequest).execute().use { response ->
            val text = response.body?.string().orEmpty()
            if (!response.isSuccessful) throw IOException("Admin permission check failed: " + errorMessage(text))
            org.json.JSONArray(text)
        }
        if (rows.length() == 0) throw IOException("Is account ko Yaseen Store Admin access nahi mila hai.")
        prefs.edit()
            .putString("access_token", token)
            .putString("refresh_token", authJson.optString("refresh_token"))
            .putString("user_id", userId)
            .putString("role", "admin")
            .apply()
        StoreAdminSession(userId, token)
    }

    fun currentAccessToken(): String? = prefs.getString("access_token", null)

    fun signOut() {
        prefs.edit().remove("access_token").remove("refresh_token").remove("user_id").remove("role").apply()
    }

    private fun errorMessage(raw: String): String = runCatching {
        val json = JSONObject(raw)
        json.optString("msg").ifBlank { json.optString("message").ifBlank { json.optString("error_description").ifBlank { raw.take(240) } } }
    }.getOrDefault(raw.take(240))
}
