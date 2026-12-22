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
}
