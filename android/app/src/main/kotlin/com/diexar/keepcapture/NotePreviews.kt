package com.diexar.keepcapture

/**
 * What [NotePreviewCache] remembers of every note, and what happens when there is no room for more. The rules without
 * Android, so checks/ArchiveInLabelCheck.kt runs them on the JVM. [maxChars] is the text and the address of all notes
 * together: that is what takes memory, not how many notes there are.
 */
internal class NotePreviews(private val maxChars: Long) {
    class Entry(val modified: Long, val size: Long, val preview: String) { var used = false }
    private val entries = HashMap<String, Entry>()
    private var chars = 0L
    private var full = false
    val all: Map<String, Entry> get() = entries

    fun get(key: String, modified: Long, size: Long): String? =
        entries[key]?.takeIf { it.modified == modified && it.size == size }?.also { it.used = true }?.preview

    /**
     * False when there is no room: what is remembered stays. Every load goes over all notes in the same order, so making room
     * by forgetting others, all of them or the oldest, would forget just what is asked for next, and read it all again each time.
     */
    fun put(key: String, entry: Entry): Boolean {
        val cost = key.length + entry.preview.length
        if (key !in entries && chars + cost > maxChars) { full = true; return false }
        remove(key)
        entries[key] = entry
        chars += cost
        return true
    }

    fun remove(key: String): Boolean {
        val old = entries.remove(key) ?: return false
        chars -= key.length + old.preview.length
        return true
    }

    /** Only when there was no room, and only after all notes were read: notes since moved, renamed or deleted make way. */
    fun dropUnused(): Boolean {
        if (!full) return false
        full = false
        val gone = entries.filterValues { !it.used }.keys
        gone.forEach { remove(it) }
        return gone.isNotEmpty()
    }

    fun clear() { entries.clear(); chars = 0L }
}
