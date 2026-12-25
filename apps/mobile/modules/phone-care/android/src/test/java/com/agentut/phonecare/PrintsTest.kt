package com.agentut.phonecare

import org.junit.Assert.assertEquals
import org.junit.Test

class PrintsTest {
  private fun row(f: (Int) -> Int) = IntArray(72) { i -> val v = f(i % 9); (255 shl 24) or (v shl 16) or (v shl 8) or v }

  @Test fun brighterToTheRight() = assertEquals("ffffffffffffffff", Prints.look(row { it * 20 }))
  @Test fun darkerToTheRight() = assertEquals("0000000000000000", Prints.look(row { 200 - it * 20 }))
  @Test fun stripes() = assertEquals("aaaaaaaaaaaaaaaa", Prints.look(row { if (it % 2 == 0) 0 else 255 }))
  @Test fun digestAndSize() = assertEquals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" to 3L, Prints.digest("abc".byteInputStream()))
}
