package com.sokohai.app.mobile.data.repository
import javax.inject.Singleton
import kotlinx.coroutines.tasks.await
import android.util.Log
import androidx.lifecycle.LiveData
import androidx.lifecycle.MutableLiveData
import androidx.core.net.toUri
import androidx.lifecycle.map
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.FirebaseAuthException
import com.google.firebase.auth.FirebaseAuthUserCollisionException
import com.google.firebase.auth.FirebaseUser
import com.google.firebase.auth.GoogleAuthProvider
import com.google.firebase.auth.UserProfileChangeRequest
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.SetOptions
import com.sokohai.app.mobile.data.model.UserProfile
import com.sokohai.app.mobile.util.FirebaseUtil
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * Repository for authentication operations.
 * Handles Firebase Auth, user profile management, and session persistence.
 */
@Singleton
class AuthRepository @Inject constructor(
    private val firebaseAuth: FirebaseAuth,
    private val firestore: FirebaseFirestore
) {

    private val _authState = MutableLiveData<FirebaseUser?>()
    val authState: LiveData<FirebaseUser?> = _authState

    private val _currentUserProfile = MutableLiveData<UserProfile?>()
    val currentUserProfile: LiveData<UserProfile?> = _currentUserProfile

    private val _authError = MutableLiveData<String?>()
    val authError: LiveData<String?> = _authError

    private val _isLoading = MutableLiveData(false)
    val isLoading: LiveData<Boolean> = _isLoading

    init {
        observeAuthState()
    }

    private fun observeAuthState() {
    val listener = FirebaseAuth.IdTokenListener { auth ->
        val user = auth.currentUser
        _authState.postValue(user)
        if (user != null) {
            loadUserProfile(user.uid)
        } else {
            _currentUserProfile.postValue(null)
        }
    }
    firebaseAuth.addIdTokenListener(listener)
}

    /**
     * Sign in with email and password.
     */
    suspend fun signInWithEmailAndPassword(
        email: String,
        password: String
    ): Result<FirebaseUser> {
        _isLoading.postValue(true)
        _authError.postValue(null)

        return try {
            val result = firebaseAuth.signInWithEmailAndPassword(email, password).await()
            _isLoading.postValue(false)
            Result.success(result.user!!)
        } catch (e: Exception) {
            _isLoading.postValue(false)
            val errorMessage = FirebaseUtil.getAuthErrorMessage(e)
            _authError.postValue(errorMessage)
            Log.e("AuthRepository", "Sign in failed", e)
            Result.failure(e)
        }
    }

    /**
     * Create new account with email and password.
     */
    suspend fun createUserWithEmailAndPassword(
        email: String,
        password: String,
        fullName: String
    ): Result<FirebaseUser> {
        _isLoading.postValue(true)
        _authError.postValue(null)

        return try {
            val result = firebaseAuth.createUserWithEmailAndPassword(email, password).await()
            val user = result.user!!

            // Update display name
            val profileChangeRequest = UserProfileChangeRequest.Builder()
                .setDisplayName(fullName)
                .build()
            user.updateProfile(profileChangeRequest).await()

            // Create user profile in Firestore
            val userProfile = UserProfile(
                uid = user.uid,
                email = email,
                fullName = fullName,
                displayName = fullName,
                createdAt = System.currentTimeMillis(),
                updatedAt = System.currentTimeMillis()
            )
            createUserProfile(userProfile)

            _isLoading.postValue(false)
            Result.success(user)
        } catch (e: Exception) {
            _isLoading.postValue(false)
            val errorMessage = FirebaseUtil.getAuthErrorMessage(e)
            _authError.postValue(errorMessage)
            Log.e("AuthRepository", "Account creation failed", e)
            Result.failure(e)
        }
    }

    /**
     * Sign out the current user.
     */
    suspend fun signOut(): Result<Unit> {
        _isLoading.postValue(true)
        return try {
            firebaseAuth.signOut()
            _currentUserProfile.postValue(null)
            _isLoading.postValue(false)
            Result.success(Unit)
        } catch (e: Exception) {
            _isLoading.postValue(false)
            Log.e("AuthRepository", "Sign out failed", e)
            Result.failure(e)
        }
    }

    /**
     * Send password reset email.
     */
    suspend fun sendPasswordResetEmail(email: String): Result<Unit> {
        _isLoading.postValue(true)
        _authError.postValue(null)

        return try {
            firebaseAuth.sendPasswordResetEmail(email).await()
            _isLoading.postValue(false)
            Result.success(Unit)
        } catch (e: Exception) {
            _isLoading.postValue(false)
            val errorMessage = FirebaseUtil.getAuthErrorMessage(e)
            _authError.postValue(errorMessage)
            Log.e("AuthRepository", "Password reset failed", e)
            Result.failure(e)
        }
    }

    /**
     * Update user profile (display name, photo).
     */
    suspend fun updateUserProfile(
        displayName: String? = null,
        photoUrl: String? = null
    ): Result<Unit> {
        val user = firebaseAuth.currentUser ?: return Result.failure(IllegalStateException("No user signed in"))

        return try {
            val profileChangeRequest = UserProfileChangeRequest.Builder()
                .apply { displayName?.let { setDisplayName(it) } }
                .apply { photoUrl?.let { setPhotoUri(it.toUri()) } }
                .build()
            user.updateProfile(profileChangeRequest).await()

            // Update Firestore profile
            val updates = mutableMapOf<String, Any>(
                "updatedAt" to System.currentTimeMillis()
            )
            displayName?.let { updates["displayName"] = it; updates["fullName"] = it }
            photoUrl?.let { updates["photoUrl"] = it }

            firestore.collection("users").document(user.uid)
                .set(updates, SetOptions.merge())
                .await()

            Result.success(Unit)
        } catch (e: Exception) {
            Log.e("AuthRepository", "Profile update failed", e)
            Result.failure(e)
        }
    }

    /**
     * Load user profile from Firestore.
     */
    private fun loadUserProfile(uid: String) {
        firestore.collection("users").document(uid)
            .get()
            .addOnSuccessListener { document ->
                if (document.exists()) {
                    val data = document.data
                    if (data != null) {
                        val profile = UserProfile.fromMap(data, uid)
                        _currentUserProfile.postValue(profile)
                    } else {
                        Log.w("AuthRepository", "User profile document has no data")
                        _currentUserProfile.postValue(null)
                    }
                } else {
                    _currentUserProfile.postValue(null)
                }
            }
            .addOnFailureListener { e ->
                Log.e("AuthRepository", "Failed to load user profile", e)
            }
    }

    /**
     * Create user profile in Firestore.
     */
    private fun createUserProfile(profile: UserProfile) {
        firestore.collection("users").document(profile.uid)
            .set(profile)
            .addOnSuccessListener {
                _currentUserProfile.postValue(profile)
            }
            .addOnFailureListener { e ->
                Log.e("AuthRepository", "Failed to create user profile", e)
            }
    }

    /**
     * Get current user ID.
     */
    fun getCurrentUserId(): String? {
        return firebaseAuth.currentUser?.uid
    }

    /**
     * Check if user is signed in.
     */
    fun isSignedIn(): Boolean {
        return firebaseAuth.currentUser != null
    }

    /**
     * Re-authenticate user for sensitive operations.
     */
    suspend fun reauthenticate(password: String): Result<Unit> {
        val user = firebaseAuth.currentUser ?: return Result.failure(IllegalStateException("No user signed in"))
        val email = user.email ?: return Result.failure(IllegalStateException("User has no email"))

        return try {
            val credential = com.google.firebase.auth.EmailAuthProvider.getCredential(email, password)
            user.reauthenticate(credential).await()
            Result.success(Unit)
        } catch (e: Exception) {
            Log.e("AuthRepository", "Re-authentication failed", e)
            Result.failure(e)
        }
    }

    /**
     * Delete user account.
     */
    suspend fun deleteAccount(): Result<Unit> {
        val user = firebaseAuth.currentUser ?: return Result.failure(IllegalStateException("No user signed in"))

        return try {
            // Delete user profile from Firestore
            firestore.collection("users").document(user.uid).delete().await()

            // Delete Firebase Auth account
            user.delete().await()

            Result.success(Unit)
        } catch (e: Exception) {
            Log.e("AuthRepository", "Account deletion failed", e)
            Result.failure(e)
        }
    }
    // =========================================================================
    // [GOOGLE SIGN-IN 2026-12-25] AKAUNTI MOJA KWA BARUA PEPE — ANDROID
    // -------------------------------------------------------------------------
    // Awali faili hii lilikuwa na barua-pepe+nenosiri PEKEE. Hakukuwa na
    // GoogleAuthProvider, hakukuwa na linkWithCredential, na hakukuwa na njia
    // ya Google. Mtumiaji wa Android asiingia kwa Google kabisa.
    //
    // SHERIA (sawa na tovuti, shared/identity-core.mjs):
    //   1. Kama barua pepe tayari ipo kwa njia nyingine — HAUNDWI akaunti ya
    //      pili. Mtumiaji anathibitisha umiliki (nenosiri yake) kisha
    //      linkWithCredential huunganisha Google kwenye AKAUNTI YAIYO.
    //   2. Kama utambulisho wa Google tayari umeunganishwa mahali popengine
    //      (nakala ya zamani) — akaunti yenye data HAIBADILISHIKI; mgongano
    //      huripotiwa. Hakuna kuunganisha, hakuna kufuta, hakuna kubadilisha UID.
    //   3. UID za watumiaji waliopo HAZIBADILISHIKI.
    // =========================================================================

    /** Matokeo ya majaribio ya kuingia kwa Google. */
    sealed class GoogleSignInOutcome {
        /** Umeingia. linked = true kama Google iliongezwa kwenye akaunti iliyopo. */
        data class SignedIn(val user: FirebaseUser, val linked: Boolean) : GoogleSignInOutcome()
        /** Barua pepe tayari ipo: mtumiaji lazima athibitishe umiliki kwanza. */
        data class NeedsOwnershipProof(val email: String, val idToken: String) : GoogleSignInOutcome()
        /** Nakala ya zamani: akaunti yenye data imebaki, mgongano umeripotiwa. */
        data class ConflictReported(val email: String) : GoogleSignInOutcome()
    }

    private fun errorCodeOf(e: Throwable): String {
        return (e as? FirebaseAuthException)?.errorCode ?: e.javaClass.simpleName
    }

    /**
     * Ingia kwa Google.
     *
     * @param idToken tokeni ya Google kutoka Credential Manager
     *   (GetGoogleCredential(...).id / GoogleIdTokenCredential.idToken).
     * @return NeedsOwnershipProof kama barua pepe tayari ipo — mtumiaji lazima
     *   ajibu kwa signInWithPasswordThenLinkGoogle.
     */
    suspend fun signInWithGoogle(idToken: String): Result<GoogleSignInOutcome> {
        _isLoading.postValue(true)
        _authError.postValue(null)

        return try {
            val credential = GoogleAuthProvider.getCredential(idToken, null)
            val result = firebaseAuth.signInWithCredential(credential).await()
            val user = result.user!!
            // Unda-au-unganisha wasifu. KAMWE si kuandika upya kutoka mwanzo.
            createOrUpdateProfileForGoogle(user)
            _isLoading.postValue(false)
            Result.success(GoogleSignInOutcome.SignedIn(user, linked = false))
        } catch (e: FirebaseAuthUserCollisionException) {
            // KOSA LA "BARUA PEPE HII TAYARI IPO".
            // Hatua: LINK_TO_EXISTING, na uthibitisho wa umiliki ni LAZIMA.
            val decision = GoogleAuthCore.planFor(
                GoogleAuthCore.ACCOUNT_EXISTS_WITH_DIFFERENT_CREDENTIAL,
                e.email
            )
            _isLoading.postValue(false)
            _authError.postValue(GoogleAuthCore.messageFor(decision.messageKey))
            Log.w("AuthRepository", "Barua pepe tayari ipo - inahitaji uthibitisho wa umiliki kabla ya kuunganisha Google")
            // HAKUNA createUserWithEmailAndPassword hapa. HAKUNA akaunti ya pili.
            Result.success(GoogleSignInOutcome.NeedsOwnershipProof(decision.email, idToken))
        } catch (e: Exception) {
            _isLoading.postValue(false)
            val code = errorCodeOf(e)
            val decision = GoogleAuthCore.planFor(code, null)
            _authError.postValue(GoogleAuthCore.messageFor(decision.messageKey))
            Log.e("AuthRepository", "Kuingia kwa Google kumeshindikana ($code)", e)
            if (decision.plan == GoogleAuthCore.Plan.CONFLICT_REPORT) {
                // Akaunti yenye data imebaki. Ripoti tu.
                Result.success(GoogleSignInOutcome.ConflictReported(decision.email))
            } else {
                Result.failure(e)
            }
        }
    }

    /**
     * Unganisha Google kwenye akaunti ALIYOINGIA sasa.
     *
     * Uthibitisho wa umiliki UMETIMIWA kwa kuwa mtumiaji tayari yuko ndani
     * ya akaunti hii - ndiyo maana hatua hii haihitaji nenosiri.
     */
    suspend fun linkGoogleToCurrentAccount(idToken: String): Result<GoogleSignInOutcome> {
        val user = firebaseAuth.currentUser
            ?: return Result.failure(IllegalStateException("Hakuna mtumiaji aliyeingia"))
        _isLoading.postValue(true)
        _authError.postValue(null)

        return try {
            user.linkWithCredential(GoogleAuthProvider.getCredential(idToken, null)).await()
            createOrUpdateProfileForGoogle(user)
            _isLoading.postValue(false)
            Result.success(GoogleSignInOutcome.SignedIn(user, linked = true))
        } catch (e: Exception) {
            _isLoading.postValue(false)
            val code = errorCodeOf(e)
            val decision = GoogleAuthCore.planFor(code, null)
            _authError.postValue(GoogleAuthCore.messageFor(decision.messageKey))
            Log.e("AuthRepository", "Kuunganisha Google kumeshindikana ($code)", e)
            if (decision.plan == GoogleAuthCore.Plan.CONFLICT_REPORT) {
                Result.success(GoogleSignInOutcome.ConflictReported(decision.email))
            } else {
                Result.failure(e)
            }
        }
    }

    /**
     * Thibitisha umiliki kwa nenosiri, KISHA unganisha Google.
     *
     * Hii ndiyo njia kamili ya "Firebase-supported credential linking":
     *   1. signInWithEmailAndPassword - uthibitisho wa umiliki wa barua hii;
     *   2. linkWithCredential kwenye akaunti ILIYOINGIA - ndiyo yenye data;
     *   3. hakuna akaunti mpya, hakuna data iliyohamishwa, hakuna UID iliyobadilika.
     */
    suspend fun signInWithPasswordThenLinkGoogle(
        email: String,
        password: String,
        idToken: String
    ): Result<GoogleSignInOutcome> {
        _isLoading.postValue(true)
        _authError.postValue(null)

        return try {
            // 1. Uthibitisho wa umiliki.
            val result = firebaseAuth.signInWithEmailAndPassword(
                GoogleAuthCore.normalizeEmail(email), password
            ).await()
            val user = result.user!!
            // 2. Unganisha Google kwenye akaunti HII (yenye data).
            user.linkWithCredential(GoogleAuthProvider.getCredential(idToken, null)).await()
            createOrUpdateProfileForGoogle(user)
            _isLoading.postValue(false)
            Result.success(GoogleSignInOutcome.SignedIn(user, linked = true))
        } catch (e: Exception) {
            _isLoading.postValue(false)
            val code = errorCodeOf(e)
            val decision = GoogleAuthCore.planFor(code, email)
            _authError.postValue(GoogleAuthCore.messageFor(decision.messageKey))
            Log.e("AuthRepository", "Uthibitisho wa nenosiri kumeshindikana ($code)", e)
            Result.failure(e)
        }
    }

    /**
     * Unda-au-unganisha wasifu wa mtumiaji wa Google.
     *
     * Hutumia SetOptions.merge() - HAINAANDIKI upya kutoka mwanzo, kwa hiyo
     * data ya zamani (bidhaa, huduma, usafiri, mteja) haipotei. Inaongeza tu:
     * barua pepe iliyosafishwa na orodha ya mtoa huduma.
     */
    private fun createOrUpdateProfileForGoogle(user: FirebaseUser) {
        val now = System.currentTimeMillis()
        val email = GoogleAuthCore.normalizeEmail(user.email)
        val patch = mutableMapOf<String, Any>(
            "uid" to user.uid,
            "updatedAt" to now
        )
        if (email.isNotEmpty()) {
            patch["normalizedEmail"] = email
            patch["email"] = email
        }
        user.displayName?.let { if (it.isNotBlank()) patch["fullName"] = it; patch["displayName"] = it }
        user.photoUrl?.let { patch["photoURL"] = it.toString() }

        // linkedProviders ni orodha ya KUONGEZA tu. Inasoma kwanza ili isifute
        // mtoa mwingine aliyopo (mfano barua pepe + nenosiri).
        val ref = firestore.collection("users").document(user.uid)
        firestore.runTransaction { tx ->
            val snap = tx.get(ref)
            val existing = if (snap.exists()) {
                (snap.data?.get("linkedProviders") as? List<*>)
                    ?.mapNotNull { it as? String } ?: emptyList()
            } else emptyList()
            val merged = (existing + "google.com").distinct()
            tx.set(ref, patch + mapOf("linkedProviders" to merged), SetOptions.merge())
        }.addOnFailureListener { e ->
            // Kosa la kuandika wasifu HALIFUTI akaunti wala data.
            Log.e("AuthRepository", "Wasifu wa Google haujaongezwa (akaunti iko salama)", e)
        }
    }

}

