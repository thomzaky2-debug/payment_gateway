package com.nilepay.merchant.detection

import java.time.DateTimeException
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatterBuilder
import java.time.format.ResolverStyle
import java.time.temporal.ChronoField

internal data class VodafoneCashReceipt(
    val amountCents: Long,
    val senderPhone: String,
    val recipientPhone: String?,
    val reference: String,
    val occurredAt: Instant
)

internal object VodafoneCashParser {
    private const val PHONE = """(?:0|\+20|0020|20)(1[0125][0-9]{8})"""
    private val amountAndSender = Regex("""^تم استلام مبلغ ([0-9]{1,8}(?:\.[0-9]{1,2})?) جنيه(?:ًا|ا)? من (?:رقم )?$PHONE\s*[؛;]""")
    private val recipient = Regex("""على رقم محفظتك $PHONE(?=\s|[.؛;]|$)""")
    private val time = Regex("""(?:تاريخ العملية|بتاريخ)\s*:?\s*(\d{2}:\d{2} \d{2}-\d{2}-\d{2})(?!\d)""")
    private val reference = Regex("""رقم العملية\s*:?\s*([0-9]{12})(?![0-9A-Za-z])""")
    private val timeFormat = DateTimeFormatterBuilder()
        .appendPattern("HH:mm ")
        .appendValueReduced(ChronoField.YEAR, 2, 2, 2000)
        .appendPattern("-MM-dd")
        .toFormatter(java.util.Locale.ROOT)
        .withResolverStyle(ResolverStyle.STRICT)

    fun parse(text: String): VodafoneCashReceipt? {
        if (text.length > 4096) return null
        val normalized = buildString {
            text.forEach { c ->
                when (c) {
                    in '٠'..'٩' -> append(c - '٠')
                    in '۰'..'۹' -> append(c - '۰')
                    '٫' -> append('.')
                    '\u200e', '\u200f', in '\u202a'..'\u202e', in '\u2066'..'\u2069' -> Unit
                    else -> append(if (c.isWhitespace()) ' ' else c)
                }
            }
        }.trim().replace(Regex(" +"), " ")
        val incoming = amountAndSender.find(normalized) ?: return null
        val receiptRef = reference.findAll(normalized).singleOrNull() ?: return null
        val body = normalized.substring(0, receiptRef.range.first)
        val destination = recipient.find(body)?.groupValues?.get(1)
        if ("على رقم محفظتك" in body && destination == null) return null
        val timestamp = time.findAll(body).singleOrNull()?.groupValues?.get(1) ?: return null
        val occurredAt = try {
            val local = LocalDateTime.parse(timestamp, timeFormat)
            val offset = ZoneId.of("Africa/Cairo").rules.getValidOffsets(local).singleOrNull() ?: return null
            local.toInstant(offset)
        } catch (_: DateTimeException) {
            return null
        }
        val cents = incoming.groupValues[1].toBigDecimal().movePointRight(2).longValueExact()
        if (cents !in 1L..1_000_000_000L) return null
        return VodafoneCashReceipt(cents, "0${incoming.groupValues[2]}", destination?.let { "0$it" }, receiptRef.groupValues[1], occurredAt)
    }
}
