package `in`.yaseenkirana.core

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit

/**
 * Thin PostgREST client shared by Customer and Admin.
 * Pass a current Supabase Auth access token for authenticated operations.
 * Public reads are still subject to the project's RLS policies.
 */
class SupabaseRestClient(
    private val accessToken: () -> String? = { null },
    private val http: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .build()
) {
    private val jsonType = "application/json; charset=utf-8".toMediaType()

    suspend fun select(
        table: String,
        query: String = "select=*",
        order: String? = null,
        limit: Int = 100
    ): JSONArray = withContext(Dispatchers.IO) {
        require(table.matches(Regex("[a-z_]+"))) { "Invalid table name" }
        val params = buildString {
            append(query)
            if (order != null) append("&order=").append(order)
            append("&limit=").append(limit.coerceIn(1, 500))
        }
        val request = request("$BASE/rest/v1/$table?$params").get().build()
        JSONArray(execute(request))
    }

    suspend fun rpc(name: String, body: JSONObject = JSONObject()): JSONObject =
        withContext(Dispatchers.IO) {
            require(name.matches(Regex("[a-z_]+"))) { "Invalid RPC name" }
            val request = request("$BASE/rest/v1/rpc/$name")
                .post(body.toString().toRequestBody(jsonType)).build()
            JSONObject(execute(request))
        }

    suspend fun rpcArray(name: String, body: JSONObject = JSONObject()): JSONArray =
        withContext(Dispatchers.IO) {
            require(name.matches(Regex("[a-z_]+"))) { "Invalid RPC name" }
            val request = request("$BASE/rest/v1/rpc/$name")
                .post(body.toString().toRequestBody(jsonType)).build()
            JSONArray(execute(request))
        }

    suspend fun insert(table: String, body: JSONObject): String =
        withContext(Dispatchers.IO) {
            require(table.matches(Regex("[a-z_]+"))) { "Invalid table name" }
            val request = request("$BASE/rest/v1/$table")
                .header("Prefer", "return=representation")
                .post(body.toString().toRequestBody(jsonType)).build()
            execute(request)
        }

    private fun request(url: String): Request.Builder {
        val token = accessToken()?.takeIf { it.isNotBlank() }
        return Request.Builder()
            .url(url)
            .header("apikey", SupabaseConfig.PUBLISHABLE_KEY)
            .header("Authorization", "Bearer ${token ?: SupabaseConfig.PUBLISHABLE_KEY}")
            .header("Accept", "application/json")
    }

    private fun execute(request: Request): String {
        http.newCall(request).execute().use { response ->
            val payload = response.body?.string().orEmpty()
            if (!response.isSuccessful) {
                throw IOException("Supabase request failed (${response.code}): ${payload.take(500)}")
            }
            return payload
        }
    }

    private companion object {
        const val BASE = SupabaseConfig.BASE_URL
    }
}
