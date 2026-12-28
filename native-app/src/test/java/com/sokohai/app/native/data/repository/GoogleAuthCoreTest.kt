package com.sokohai.app.mobile.data.repository

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * [GOOGLE SIGN-IN 2026-12-25] Uthibitisho wa SHERIA ya "akaunti moja kwa barua
 * pepe" upande wa Android.
 *
 * TANGAZO LA UKWELI: faili hii HAINAJARIBIWA katika mazingira ya kazi ambayo
 * ilianzishwa (hakuna Android SDK, hakuna Gradle, hakuna `kotlinc`, hakuna
 * `google-services.json`). Imeandikwa kufuata mtindo wa `ConversationWebSchemaTest`.
 * Usihesabu kama PASS hadi `gradlew testDebugUnitTest` ifanye kazi.
 */
class GoogleAuthCoreTest {

    // ---------------------------------------------------------------- barua --

    @Test
    fun normalizesEmailToLowercaseAndTrimmed() {
        assertEquals("amina@example.com", GoogleAuthCore.normalizeEmail("  Amina@Example.COM  "))
    }

    @Test
    fun nullEmailBecomesEmptyStringNotNullText() {
        assertEquals("", GoogleAuthCore.normalizeEmail(null))
    }

    @Test
    fun neverRewritesDotsOrPlusTags() {
        assertEquals("a.m.i.n.a@example.com", GoogleAuthCore.normalizeEmail("A.M.I.N.A@Example.com"))
        assertEquals("amina+shop@example.com", GoogleAuthCore.normalizeEmail("AMINA+SHOP@example.com"))
    }

    @Test
    fun neverInventsADomain() {
        assertEquals("amina", GoogleAuthCore.normalizeEmail("Amina"))
    }

    // ------------------------------------------- barua pepe tayari ipo -------

    @Test
    fun existingEmailViaAnotherMethodRequiresOwnershipProof() {
        val d = GoogleAuthCore.planFor(
            GoogleAuthCore.ACCOUNT_EXISTS_WITH_DIFFERENT_CREDENTIAL,
            "Amina@Example.com"
        )
        assertEquals(GoogleAuthCore.Plan.LINK_TO_EXISTING, d.plan)
        assertTrue("Uthibitisho wa umiliki ni LAZIMA", d.needsOwnershipProof)
        assertEquals("amina@example.com", d.email)
        assertEquals("linkNeeded", d.messageKey)
    }

    @Test
    fun neverPlansCreateNewWhenTheEmailAlreadyExists() {
        val d = GoogleAuthCore.planFor(
            GoogleAuthCore.ACCOUNT_EXISTS_WITH_DIFFERENT_CREDENTIAL,
            "amina@example.com"
        )
        assertNotEquals(
            "HAKUNA akaunti ya pili kwa sababu ya Google",
            GoogleAuthCore.Plan.CREATE_NEW,
            d.plan
        )
    }

    @Test
    fun emailAlreadyInUseAlsoRequiresOwnershipProof() {
        val d = GoogleAuthCore.planFor(GoogleAuthCore.EMAIL_ALREADY_IN_USE, null)
        assertEquals(GoogleAuthCore.Plan.LINK_TO_EXISTING, d.plan)
        assertTrue(d.needsOwnershipProof)
    }

    // --------------------------------------------- nakala ya zamani ----------

    @Test
    fun credentialAlreadyInUseIsReportedNeverMerged() {
        val d = GoogleAuthCore.planFor(GoogleAuthCore.CREDENTIAL_ALREADY_IN_USE, null)
        assertEquals(GoogleAuthCore.Plan.CONFLICT_REPORT, d.plan)
        assertFalse("Hakuna kuunganisha", d.needsOwnershipProof)
        assertEquals("conflictReported", d.messageKey)
    }

    // ------------------------------------------------------- kosa nyingine ---

    @Test
    fun wrongPasswordFailsWithoutTouchingAnything() {
        val d = GoogleAuthCore.planFor(GoogleAuthCore.WRONG_PASSWORD, null)
        assertEquals(GoogleAuthCore.Plan.FAILED, d.plan)
        assertFalse(d.needsOwnershipProof)
    }

    @Test
    fun disabledAccountFailsWithItsOwnMessage() {
        assertEquals("accountDisabled", GoogleAuthCore.planFor(GoogleAuthCore.USER_DISABLED, null).messageKey)
    }

    @Test
    fun networkFailureIsDistinguishableFromWrongPassword() {
        assertEquals("network", GoogleAuthCore.planFor(GoogleAuthCore.NETWORK_REQUEST_FAILED, null).messageKey)
        assertEquals("badPassword", GoogleAuthCore.planFor(GoogleAuthCore.WRONG_PASSWORD, null).messageKey)
    }

    @Test
    fun providerDisabledIsReportedAsAConfigurationProblem() {
        // OPERATION_NOT_ALLOWED = Google provider haijawezeshwa kwenye project.
        val d = GoogleAuthCore.planFor(GoogleAuthCore.OPERATION_NOT_ALLOWED, null)
        assertEquals(GoogleAuthCore.Plan.FAILED, d.plan)
        assertEquals("providerDisabled", d.messageKey)
    }

    @Test
    fun unknownErrorCodeFallsBackToGenericWithoutCrashing() {
        val d = GoogleAuthCore.planFor("ERROR_SOMETHING_NEW", null)
        assertEquals(GoogleAuthCore.Plan.FAILED, d.plan)
        assertEquals("generic", d.messageKey)
        assertEquals("", d.email)
    }

    @Test
    fun nullErrorCodeDoesNotThrow() {
        assertEquals(GoogleAuthCore.Plan.FAILED, GoogleAuthCore.planFor(null, null).plan)
    }

    // ---------------------------------------------------------- ujumbe -------

    @Test
    fun messagesExistInBothLanguages() {
        val keys = listOf(
            "linkNeeded", "linkDone", "conflictReported", "existingAccount",
            "badPassword", "accountDisabled", "network", "tooManyRequests",
            "providerDisabled", "invalidCredential", "generic"
        )
        for (k in keys) {
            assertTrue("sw: $k", GoogleAuthCore.messageFor(k, "sw").isNotBlank())
            assertTrue("en: $k", GoogleAuthCore.messageFor(k, "en").isNotBlank())
        }
    }

    @Test
    fun otherLanguageFallsBackToSwahili() {
        assertEquals(
            GoogleAuthCore.messageFor("network", "sw"),
            GoogleAuthCore.messageFor("network", "fr")
        )
    }

    @Test
    fun conflictMessagePromisesNoDataLoss() {
        val sw = GoogleAuthCore.messageFor("conflictReported", "sw")
        val en = GoogleAuthCore.messageFor("conflictReported", "en")
        assertTrue(sw.contains("salama") || sw.contains("bila kufuta"))
        assertTrue(en.contains("safe") || en.contains("without deleting"))
    }

    @Test
    fun messagesNeverContainAUid() {
        val blob = (GoogleAuthCore.Plan.values().map { it.name } + listOf("a", "b")).joinToString(" ")
        for (k in listOf("linkNeeded", "conflictReported", "existingAccount", "badPassword")) {
            val m = GoogleAuthCore.messageFor(k, "sw") + GoogleAuthCore.messageFor(k, "en")
            assertFalse(m.contains("uid", ignoreCase = true))
        }
        assertTrue(blob.isNotEmpty())
    }

    // ------------------------------------------- kuchelewesha bila uthibitisho --

    @Test
    fun createNewAndLinkRequireOwnershipProofBeforeProceeding() {
        assertFalse(GoogleAuthCore.canProceedWithoutOwnershipProof(GoogleAuthCore.Plan.CREATE_NEW))
        assertFalse(GoogleAuthCore.canProceedWithoutOwnershipProof(GoogleAuthCore.Plan.LINK_TO_EXISTING))
    }

    @Test
    fun reportingAConflictDoesNotRequireOwnershipProof() {
        assertTrue(GoogleAuthCore.canProceedWithoutOwnershipProof(GoogleAuthCore.Plan.CONFLICT_REPORT))
    }
}
