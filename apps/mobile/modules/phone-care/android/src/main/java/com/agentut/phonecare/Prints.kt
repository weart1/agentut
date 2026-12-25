package com.agentut.phonecare

import java.io.InputStream
import java.security.MessageDigest

/** Pure part without Android classes, so it is checked by ordinary tests. The Swift file next to it gives the same results. */
object Prints {
  const val WIDTH = 9
  const val HEIGHT = 8

  fun gray(argb: Int): Int = (((argb shr 16) and 255) * 299 + ((argb shr 8) and 255) * 587 + (argb and 255) * 114) / 1000

  /** 64 bits: is every point of a 9 by 8 picture darker than its right neighbour. */
  fun look(argb: IntArray): String {
    require(argb.size == WIDTH * HEIGHT) { "9 by 8 points are needed" }
    var bits = 0UL
    for (y in 0 until HEIGHT) for (x in 0 until WIDTH - 1) {
      bits = (bits shl 1) or (if (gray(argb[y * WIDTH + x]) < gray(argb[y * WIDTH + x + 1])) 1UL else 0UL)
    }
    return bits.toString(16).padStart(16, '0')
  }

  /** SHA-256 of the whole file, read in small parts. */
  fun digest(input: InputStream): Pair<String, Long> {
    val md = MessageDigest.getInstance("SHA-256")
    val part = ByteArray(65536)
    var size = 0L
    while (true) {
      val n = input.read(part)
      if (n < 0) break
      md.update(part, 0, n)
      size += n
    }
    return md.digest().joinToString("") { "%02x".format(it) } to size
  }
}
