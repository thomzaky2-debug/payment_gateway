package com.nilepay.merchant

import com.nilepay.merchant.detection.VodafoneCashParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.Instant

class VodafoneCashParserTest {
    @Test fun parsesLegacyNoticesWithWholeEgp() {
        val cases = listOf(
            Triple(150L, "20:33 25-12-02", "015876500001"),
            Triple(650L, "19:09 25-11-24", "015680300002")
        )
        for ((amount, timestamp, reference) in cases) {
            val receipt = VodafoneCashParser.parse(
                "تم استلام مبلغ $amount جنيه من رقم  01000000001 ؛ المسجل بإسم Example Name " +
                    "رصيدك الحالي 2605.88 تاريخ العملية $timestamp رقم العملية  $reference." +
                    "دلوقتي تقدر تسحب من محفظتك برسوم 5 جنيه بس بدل 1%!"
            )!!
            assertEquals(amount * 100, receipt.amountCents)
            assertEquals("01000000001", receipt.senderPhone)
            assertEquals(reference, receipt.reference)
            assertNull(receipt.recipientPhone)
        }
    }

    @Test fun parsesMultilineArabicDigitsAndPreservesLeadingZeroes() {
        val receipt = VodafoneCashParser.parse(
            """
            تم استلام مبلغ ١٫٠٠ جنيه من ٠١٠٠٠٠٠٠٠٠١؛
            المسجل بإسم عميل تجريبي
            على رقم محفظتك 01000000001 بتاريخ 20:18 26-12-21.
            رصيدك الحالي: 81.24 جنيه
            رقم العملية: ٠٢٧١١٣٣٦٤٤٩٧
            تقدر تتابع كل مصروفاتك من تاريخ المعاملات
            """.trimIndent()
        )!!
        assertEquals(100L, receipt.amountCents)
        assertEquals("01000000001", receipt.senderPhone)
        assertEquals("01000000001", receipt.recipientPhone)
        assertEquals("027113364497", receipt.reference)
        assertEquals(Instant.parse("2026-12-21T18:18:00Z"), receipt.occurredAt)
    }

    @Test fun rejectsOutgoingAndMalformedReceipts() {
        val text = "تم استلام مبلغ 1.00 جنيه من 01000000001؛ بتاريخ 20:18 26-12-21. رقم العملية: 027113364497"
        listOf(
            text.replace("استلام", "إرسال"),
            text.replace("1.00", "1.001"),
            text.replace("26-12-21", "26-02-31"),
            text.replace("027113364497", "02711336449"),
            "$text رقم العملية: 099999999999"
        ).forEach { assertNull(VodafoneCashParser.parse(it)) }
    }

    @Test fun parsesOperationNumberWithUnicodeControlsAndVariants() {
        val variants = listOf(
            "تم استلام مبلغ 250 جنيه من رقم 01000000001؛\u061c بتاريخ 14:22 26-12-28.\u200b رقم العمليه:\u00a0027113364497",
            "تم استلام مبلغ 250 جنيه من رقم 01000000001؛ بتاريخ 14:22 26-12-28 رقم المعاملة: ٠٢٧١١٣٣٦٤٤٩٧",
            "تم استلام مبلغ 250 جنيه من رقم 01000000001؛ بتاريخ 14:22 26-12-28 رقم العملية هو 027113364497",
            "تم استلام مبلغ 250 جنيه من رقم 01000000001؛ بتاريخ 14:22 26-12-28 رقم العملية - 027113364497",
            "تم استلام مبلغ 250 جنيه من رقم 01000000001؛ بتاريخ 14:22 26-12-28 رقم العملية # 027113364497"
        )
        variants.forEach { sms ->
            val receipt = VodafoneCashParser.parse(sms)!!
            assertEquals("027113364497", receipt.reference)
            assertEquals(25000L, receipt.amountCents)
        }
    }

    @Test fun parsesOperationNumberBeforeTimestamp() {
        val sms = "تم استلام مبلغ 100.50 جنيه من 01000000001؛ رقم العملية: 027113364497 على رقم محفظتك 01000000002 بتاريخ 20:18 26-12-21."
        val receipt = VodafoneCashParser.parse(sms)!!
        assertEquals("027113364497", receipt.reference)
        assertEquals("01000000002", receipt.recipientPhone)
        assertEquals(Instant.parse("2026-12-21T18:18:00Z"), receipt.occurredAt)
    }

    @Test fun extractOperationNumberHandlesValidAndInvalidInputs() {
        assertEquals("027113364497", VodafoneCashParser.extractOperationNumber("رقم العملية: ٠٢٧١١٣٣٦٤٤٩٧"))
        assertEquals("027113364497", VodafoneCashParser.extractOperationNumber("ملاحظة\u200b رقم العمليه #027113364497"))
        assertNull(VodafoneCashParser.extractOperationNumber("رقم العملية: 02711336449"))
        assertNull(VodafoneCashParser.extractOperationNumber("رقم العملية: 027113364497 رقم العملية: 099999999999"))
        assertNull(VodafoneCashParser.extractOperationNumber(null))
    }
}
