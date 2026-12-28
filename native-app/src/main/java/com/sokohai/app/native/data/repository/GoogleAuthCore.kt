package com.sokohai.app.mobile.data.repository

/**
 * AKAUNTI MOJA KWA BARUA PEPE — upande wa Android.
 *
 * Hii ndiyo nakala ya SHERIA ile ile inayotumika kwenye tovuti
 * (`shared/identity-core.mjs` -> `planForAuthError`), ili mtu mmoja asipate
 * akaunti mbili kwa sababu alitumia njia tofauti ya kuingia.
 *
 * KWA NINI FAILI HII NI SAFI (hakuna `import android.*`, hakuna Firebase):
 *   - mantiki ya maamuzi inaweza kupimwa kando na kuangaliwa kwa macho;
 *   - inaonyesha wazi wazi kuwa hakuna hatua inayounda akaunti ya pili
 *     wakati barua pepe tayari ipo;
 *   - inaonyesha wazi kuwa hakuna hatua inayochanganya au kufuta data.
 *
 * TATIZO LILILOTHIBITISHWA:
 *   `AuthRepository.kt` lilikuwa na njia ya barua-pepe+nenosiri PEKEE.
 *   Hakukuwa na `GoogleAuthProvider`, hakukuwa na `linkWithCredential`,
 *   na hakukuwa na hata njia ya Google. Hivyo:
 *     - hakukuwa na njia ya kuingia kwa Google kabisa; na
 *     - kama angeanzishwa kwa njia isiyo na uthibitisho, angepata UID
 *       Mwingine na kuona soko tupu (tatizo la akaunti mbili).
 *
 * SULUHISHO: `planFor()` hutoa hatua kwa kila kosa la Firebase Auth, na
 * hatua ya `LINK_TO_EXISTING` daima inahitaji `needsOwnershipProof = true`.
 */

object GoogleAuthCore {

    /** Hatua inayofuata baada ya majaribio ya kuingia kwa Google. */
    enum class Plan {
        /** Hakuna akaunti kwa utambulisho huu wa Google — unda wasifu. */
        CREATE_NEW,

        /**
         * Barua pepe hii tayari ina akaunti kwa njia nyingine.
         * Mtumiaji LAZAMA Athibitishe umiliki (nenosiri yake) kabla ya
         * kuunganisha Google. Hii ndiyo "Firebase-supported credential linking".
         */
        LINK_TO_EXISTING,

        /**
         * Utambulisho huu wa Google tayari umeunganishwa na UID nyingine
         * (nakala ya zamani). Akaunti yenye data HAIBADILISHIKI; mgongano
         * huripotiwa kwa msaada. HAKUNA kuunganisha, hakuna kufuta.
         */
        CONFLICT_REPORT,

        /** Umeingia kwa mafanikio — kamilisha wasifu tu. */
        SIGNED_IN,

        /** Kosa lingine — onyesha ujumbe, usibadilishe chochote. */
        FAILED
    }

    /**
     * Uamuzi kamili kwa kosa moja la Firebase Auth.
     *
     * @property plan hatua inayofuata
     * @property errorCode msimbo wa Firebase (kwa ukaguzi)
     * @property email barua pepe iliyosafishwa (kwa kuonyesha tu; haionekani
     *   kwa mtu mwingine)
     * @property needsOwnershipProof true = hatua HAIKARIRI bila nenosiri
     *   la mtumiaji au kuingia kwa njia nyingine kwanza
     * @property messageKey funguo ya ujumbe (Kiswahili/Kiingereza)
     */
    data class Decision(
        val plan: Plan,
        val errorCode: String,
        val email: String,
        val needsOwnershipProof: Boolean,
        val messageKey: String
    )

    // --- Misimbo ya Firebase Auth (v9+, Android) -------------------------
    const val ACCOUNT_EXISTS_WITH_DIFFERENT_CREDENTIAL =
        "ERROR_ACCOUNT_EXISTS_WITH_DIFFERENT_CREDENTIAL"
    const val CREDENTIAL_ALREADY_IN_USE = "ERROR_CREDENTIAL_ALREADY_IN_USE"
    const val INVALID_CREDENTIAL = "ERROR_INVALID_CREDENTIAL"
    const val USER_DISABLED = "ERROR_USER_DISABLED"
    const val USER_NOT_FOUND = "ERROR_USER_NOT_FOUND"
    const val WRONG_PASSWORD = "ERROR_WRONG_PASSWORD"
    const val NETWORK_REQUEST_FAILED = "ERROR_NETWORK_REQUEST_FAILED"
    const val TOO_MANY_REQUESTS = "ERROR_TOO_MANY_REQUESTS"
    const val OPERATION_NOT_ALLOWED = "ERROR_OPERATION_NOT_ALLOWED"
    const val EMAIL_ALREADY_IN_USE = "ERROR_EMAIL_ALREADY_IN_USE"
    const val NO_SUCH_PROVIDER = "ERROR_NO_SUCH_PROVIDER"

    /**
     * Panga upya barua pepe kwa usahihi: weka herufi ndogo na ondoa nafasi.
     * HAIBADILISHI nukta, hainaondoa lebo ya `+`, na HAIKUMBUI domain.
     * Inalingana na `normalizeEmail` ya tovuti.
     */
    fun normalizeEmail(value: String?): String {
        if (value == null) return ""
        return value.trim().lowercase()
    }

    /**
     * Pata hatua kwa kosa la Firebase Auth.
     *
     * MUHIMU: `ACCOUNT_EXISTS_WITH_DIFFERENT_CREDENTIAL` ndiyo kosa la
     * "barua pepe hii tayari ipo". Hatua yake ni `LINK_TO_EXISTING` na
     * `needsOwnershipProof = true` — KAMWE si `CREATE_NEW`.
     */
    fun planFor(errorCode: String?, email: String?): Decision {
        val code = errorCode ?: ""
        val mail = normalizeEmail(email)

        return when (code) {
            ACCOUNT_EXISTS_WITH_DIFFERENT_CREDENTIAL ->
                Decision(Plan.LINK_TO_EXISTING, code, mail, true, "linkNeeded")

            CREDENTIAL_ALREADY_IN_USE ->
                // Nakala ya zamani: utambulisho wa Google umeunganishwa
                // mahali popengine. Tulia, ripoti, usifute, usichanganye.
                Decision(Plan.CONFLICT_REPORT, code, mail, false, "conflictReported")

            EMAIL_ALREADY_IN_USE ->
                Decision(Plan.LINK_TO_EXISTING, code, mail, true, "existingAccount")

            USER_NOT_FOUND, WRONG_PASSWORD ->
                Decision(Plan.FAILED, code, mail, false, "badPassword")

            USER_DISABLED ->
                Decision(Plan.FAILED, code, mail, false, "accountDisabled")

            NETWORK_REQUEST_FAILED ->
                Decision(Plan.FAILED, code, mail, false, "network")

            TOO_MANY_REQUESTS ->
                Decision(Plan.FAILED, code, mail, false, "tooManyRequests")

            OPERATION_NOT_ALLOWED ->
                // Google provider haijawezeshwa kwenye Firebase project.
                // Hii ni hitilafu ya usanidi, si ya mtumiaji.
                Decision(Plan.FAILED, code, mail, false, "providerDisabled")

            INVALID_CREDENTIAL, NO_SUCH_PROVIDER ->
                Decision(Plan.FAILED, code, mail, false, "invalidCredential")

            else ->
                Decision(Plan.FAILED, code, mail, false, "generic")
        }
    }

    /** Ujumbe wa kusoma kwa mtumiaji. Haionyeshi UID. */
    fun messageFor(messageKey: String, lang: String = "sw"): String {
        val sw = lang.lowercase() != "en"
        return when (messageKey) {
            "linkNeeded" -> if (sw)
                "Akaunti yenye barua pepe hii tayari ipo. Ingia kwa nenosiri lako mara moja ili kuunganisha Google — data yako yote itabaki."
            else
                "An account with this email already exists. Sign in with your password once to link Google — all of your data stays."
            "linkDone" -> if (sw) "Google imeunganishwa. Data yako yote iko hapa." else "Google is linked. All of your data is here."
            "conflictReported" -> if (sw)
                "Akaunti yako iko salama. Utambulisho huu wa Google umeunganishwa mahali popengine; msaada utaweka sawa bila kufuta data."
            else
                "Your account is safe. This Google identity is attached elsewhere; support will reconcile it without deleting data."
            "existingAccount" -> if (sw) "Barua pepe hii tayari imesajiliwa. Ingia badala ya kujisajili tena." else "This email is already registered. Sign in instead."
            "badPassword" -> if (sw) "Nenosiri si sahihi. Jaribu tena, au tumia \"Umesahau nenosiri\"." else "That password is not right. Try again, or use \"Forgot password\"."
            "accountDisabled" -> if (sw) "Akaunti hii imezimwa. Wasiliana na msaada." else "This account is disabled. Contact support."
            "network" -> if (sw) "Hakuna muunganisho. Angalia mtandao kisha ujaribu tena." else "No connection. Check your network and try again."
            "tooManyRequests" -> if (sw) "Majaribio mengi sana. Subiri kidogo kisha ujaribu tena." else "Too many attempts. Wait a moment and try again."
            "providerDisabled" -> if (sw) "Kuingia kwa Google kwa sasa hakijawezeshwa. Tumia barua pepe na nenosiri." else "Google sign-in is not enabled right now. Use email and password."
            "invalidCredential" -> if (sw) "Uthibitisho umeshindikana. Jaribu tena." else "Verification failed. Please try again."
            else -> if (sw) "Hitilafu imetokea. Jaribu tena." else "Something went wrong. Please try again."
        }
    }

    /**
     * Je, hatua hii inaweza kufanyika BILA uthibitisho wa ziada?
     * Kwa usalama, tu `SIGNED_IN`, `CONFLICT_REPORT` na `FAILED` ndizo
     * zinazoweza kufanyika peke yake. `CREATE_NEW` na `LINK_TO_EXISTING`
     * zinahitaji uthibitisho.
     */
    fun canProceedWithoutOwnershipProof(plan: Plan): Boolean {
        return plan == Plan.SIGNED_IN || plan == Plan.CONFLICT_REPORT || plan == Plan.FAILED
    }
}
