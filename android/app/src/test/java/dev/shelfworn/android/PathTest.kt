package dev.shelfworn.android

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PathTest {
    @Test fun rejectsTraversalAndNonAbsolutePaths() {
        assertTrue(safePath("/Internal storage/Music/Record/01.flac"))
        assertFalse(safePath("/Internal storage/Music/../private"))
        assertFalse(safePath("/Internal storage/./Music"))
        assertFalse(safePath("relative/path"))
        assertFalse(safePath("/a/\u0000b"))
    }
}
