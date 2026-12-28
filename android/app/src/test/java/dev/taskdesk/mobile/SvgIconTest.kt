package dev.taskdesk.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The Connectors page's SVG icons (SvgIcon.kt): view box, shapes, colours, inheritance, gradients, transforms. */
class SvgIconTest {
    @Test fun readsPathsWithTheirColours() {
        val i = SvgIcon.parse("""<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 100 100"><path fill="#5E6AD2" d="M1 2h3z"/></svg>""")!!
        assertEquals(100f, i.width)
        assertEquals(0xFF5E6AD2L, i.shapes.single().fill)
        assertEquals("M1 2h3z", i.shapes.single().d)
    }

    @Test fun groupsPassFillRuleAndTransformDown() {
        val i = SvgIcon.parse(
            """
            <?xml version="1.0"?>
            <!-- a comment -->
            <svg viewBox="0 0 24 24"><g clip-rule="evenodd" fill-rule="evenodd" transform="translate(2 3)">
              <path d="M0 0h1" fill="#36c5f0"/><circle cx="5" cy="5" r="2" style="fill:#fff;opacity:.5"/>
            </g><rect x="1" y="1" width="4" height="2" rx="1"/></svg>
            """.trimIndent(),
        )!!
        assertEquals(3, i.shapes.size)
        assertTrue(i.shapes[0].evenOdd)
        assertEquals(listOf(1.0, 0.0, 0.0, 1.0, 2.0, 3.0), i.shapes[0].m)
        assertEquals(0x80FFFFFFL, i.shapes[1].fill)
        assertTrue(i.shapes[1].d.startsWith("M3,5A2,2"))
        assertEquals(0xFF000000L, i.shapes[2].fill)
        assertTrue(i.shapes[2].d.startsWith("M2,1H4A1,1"))
    }

    @Test fun gradientsDrawInTheirFirstStopAndDefsStayHidden() {
        val i = SvgIcon.parse(
            """<svg viewBox="0 0 10 10"><defs><linearGradient id="a"><stop stop-color="#123456"/><stop stop-color="#fff"/></linearGradient>
               <linearGradient id="b" xlink:href="#a"/><clipPath id="c"><path d="M0 0h10v10z"/></clipPath></defs>
               <path fill="url(#b)" d="M0 0h5"/><path fill="none" stroke="red" stroke-width="2" d="M0 0h5"/></svg>""",
        )!!
        assertEquals(2, i.shapes.size)
        assertEquals(0xFF123456L, i.shapes[0].fill)
        assertNull(i.shapes[1].fill)
        assertEquals(0xFFFF0000L, i.shapes[1].stroke)
        assertEquals(2f, i.shapes[1].strokeWidth)
    }

    @Test fun transformsCompose() {
        assertEquals(listOf(2.0, 0.0, 0.0, 2.0, 9.0, 10.0), SvgIcon.transform("translate(9 10) scale(2)"))
        assertEquals(listOf(1.0, 0.0, 0.0, 1.0, 47.55, 76.21), SvgIcon.transform("matrix(1 0 0 1 47.55 76.21)"))
    }

    @Test fun nothingToDrawIsNull() {
        assertNull(SvgIcon.parse("<svg viewBox='0 0 10 10'><title>x</title></svg>"))
        assertNull(SvgIcon.parse("not an svg"))
        assertNull(SvgIcon.color("none"))
        assertEquals(0xFFAABBCCL, SvgIcon.color("#abc"))
        assertEquals(0xFF0A141EL, SvgIcon.color("rgb(10, 20, 30)"))
    }
}
