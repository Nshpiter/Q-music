package cn.toside.music.mobile.crypto;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.zip.InflaterInputStream;

/*
 * QRC format tables adapted from WXRIW/QQMusicDecoder, revision 0e149419.
 * MIT License
 *
 * Copyright (c) 2023 WXRIW
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
public final class QrcLyric {
  private QrcLyric() {}

  private static final int[] INITIAL = {
    58, 50, 42, 34, 26, 18, 10, 2, 60, 52, 44, 36, 28, 20, 12, 4,
    62, 54, 46, 38, 30, 22, 14, 6, 64, 56, 48, 40, 32, 24, 16, 8,
    57, 49, 41, 33, 25, 17, 9, 1, 59, 51, 43, 35, 27, 19, 11, 3,
    61, 53, 45, 37, 29, 21, 13, 5, 63, 55, 47, 39, 31, 23, 15, 7
  };
  private static final int[] FINAL = {
    40, 8, 48, 16, 56, 24, 64, 32, 39, 7, 47, 15, 55, 23, 63, 31,
    38, 6, 46, 14, 54, 22, 62, 30, 37, 5, 45, 13, 53, 21, 61, 29,
    36, 4, 44, 12, 52, 20, 60, 28, 35, 3, 43, 11, 51, 19, 59, 27,
    34, 2, 42, 10, 50, 18, 58, 26, 33, 1, 41, 9, 49, 17, 57, 25
  };
  private static final int[] PERMUTATION = {
    16, 7, 20, 21, 29, 12, 28, 17, 1, 15, 23, 26, 5, 18, 31, 10,
    2, 8, 24, 14, 32, 27, 3, 9, 19, 13, 30, 6, 22, 11, 4, 25
  };
  private static final int[][] BOXES = {
    {
      14, 4, 13, 1, 2, 15, 11, 8, 3, 10, 6, 12, 5, 9, 0, 7,
      0, 15, 7, 4, 14, 2, 13, 1, 10, 6, 12, 11, 9, 5, 3, 8,
      4, 1, 14, 8, 13, 6, 2, 11, 15, 12, 9, 7, 3, 10, 5, 0,
      15, 12, 8, 2, 4, 9, 1, 7, 5, 11, 3, 14, 10, 0, 6, 13
    },
    {
      15, 1, 8, 14, 6, 11, 3, 4, 9, 7, 2, 13, 12, 0, 5, 10,
      3, 13, 4, 7, 15, 2, 8, 15, 12, 0, 1, 10, 6, 9, 11, 5,
      0, 14, 7, 11, 10, 4, 13, 1, 5, 8, 12, 6, 9, 3, 2, 15,
      13, 8, 10, 1, 3, 15, 4, 2, 11, 6, 7, 12, 0, 5, 14, 9
    },
    {
      10, 0, 9, 14, 6, 3, 15, 5, 1, 13, 12, 7, 11, 4, 2, 8,
      13, 7, 0, 9, 3, 4, 6, 10, 2, 8, 5, 14, 12, 11, 15, 1,
      13, 6, 4, 9, 8, 15, 3, 0, 11, 1, 2, 12, 5, 10, 14, 7,
      1, 10, 13, 0, 6, 9, 8, 7, 4, 15, 14, 3, 11, 5, 2, 12
    },
    {
      7, 13, 14, 3, 0, 6, 9, 10, 1, 2, 8, 5, 11, 12, 4, 15,
      13, 8, 11, 5, 6, 15, 0, 3, 4, 7, 2, 12, 1, 10, 14, 9,
      10, 6, 9, 0, 12, 11, 7, 13, 15, 1, 3, 14, 5, 2, 8, 4,
      3, 15, 0, 6, 10, 10, 13, 8, 9, 4, 5, 11, 12, 7, 2, 14
    },
    {
      2, 12, 4, 1, 7, 10, 11, 6, 8, 5, 3, 15, 13, 0, 14, 9,
      14, 11, 2, 12, 4, 7, 13, 1, 5, 0, 15, 10, 3, 9, 8, 6,
      4, 2, 1, 11, 10, 13, 7, 8, 15, 9, 12, 5, 6, 3, 0, 14,
      11, 8, 12, 7, 1, 14, 2, 13, 6, 15, 0, 9, 10, 4, 5, 3
    },
    {
      12, 1, 10, 15, 9, 2, 6, 8, 0, 13, 3, 4, 14, 7, 5, 11,
      10, 15, 4, 2, 7, 12, 9, 5, 6, 1, 13, 14, 0, 11, 3, 8,
      9, 14, 15, 5, 2, 8, 12, 3, 7, 0, 4, 10, 1, 13, 11, 6,
      4, 3, 2, 12, 9, 5, 15, 10, 11, 14, 1, 7, 6, 0, 8, 13
    },
    {
      4, 11, 2, 14, 15, 0, 8, 13, 3, 12, 9, 7, 5, 10, 6, 1,
      13, 0, 11, 7, 4, 9, 1, 10, 14, 3, 5, 12, 2, 15, 8, 6,
      1, 4, 11, 13, 12, 3, 7, 14, 10, 15, 6, 8, 0, 5, 9, 2,
      6, 11, 13, 8, 1, 4, 10, 7, 9, 5, 0, 15, 14, 2, 3, 12
    },
    {
      13, 2, 8, 4, 6, 15, 11, 1, 10, 9, 3, 14, 5, 0, 12, 7,
      1, 15, 13, 8, 10, 3, 7, 4, 12, 5, 6, 11, 0, 14, 9, 2,
      7, 11, 4, 1, 9, 12, 14, 2, 0, 6, 10, 13, 15, 3, 5, 8,
      2, 1, 14, 7, 4, 10, 8, 13, 15, 12, 9, 0, 3, 5, 6, 11
    }
  };
  private static final int[] KEY_BITS = {
    57, 49, 41, 33, 25, 17, 9, 1, 58, 50, 42, 34, 26, 18,
    10, 2, 59, 51, 43, 35, 27, 19, 11, 3, 60, 52, 44, 36,
    63, 55, 47, 39, 31, 23, 15, 7, 62, 54, 46, 38, 30, 22,
    14, 6, 61, 53, 45, 37, 29, 21, 13, 5, 28, 20, 12, 4
  };
  // QRC 取右半密钥时比普通 DES 多偏移一位；保留两组 28 位后的零位。
  private static final int[] KEY_SELECT = {
    14, 17, 11, 24, 1, 5, 3, 28, 15, 6, 21, 10,
    23, 19, 12, 4, 26, 8, 16, 7, 27, 20, 13, 2,
    42, 53, 32, 38, 48, 56, 31, 41, 52, 46, 34, 49,
    45, 50, 40, 57, 35, 54, 47, 43, 51, 37, 30, 33
  };
  private static final int[] SHIFTS = {1, 1, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 1};
  private static final long[][] ROUNDS = {
    schedule("!@#)(NHL", true), schedule("123ZXC!@", false), schedule("!@#)(*$%", true)
  };

  private static long permute(long input, int width, int[] positions) {
    long result = 0;
    for (int bit : positions) result = (result << 1) | ((input >>> (width - bit)) & 1);
    return result;
  }

  private static long readBlock(ByteBuffer bytes, int offset) {
    return ((long) bytes.getInt(offset) << 32) | (bytes.getInt(offset + 4) & 0xffffffffL);
  }

  private static int rotate28(int value, int shift) {
    return ((value << shift) | (value >>> (28 - shift))) & 0x0fffffff;
  }

  private static long[] schedule(String key, boolean reverse) {
    ByteBuffer bytes = ByteBuffer.wrap(key.getBytes(StandardCharsets.US_ASCII)).order(ByteOrder.LITTLE_ENDIAN);
    long bits = permute(readBlock(bytes, 0), 64, KEY_BITS);
    int left = (int) (bits >>> 28);
    int right = (int) bits & 0x0fffffff;
    long[] keys = new long[16];
    for (int i = 0; i < keys.length; i++) {
      left = rotate28(left, SHIFTS[i]);
      right = rotate28(right, SHIFTS[i]);
      long joined = (((long) left << 28) | right) << 1;
      keys[reverse ? 15 - i : i] = permute(joined, 57, KEY_SELECT);
    }
    return keys;
  }

  private static int round(int right, long key) {
    int value = 0;
    for (int i = 0; i < 8; i++) {
      int expanded = Integer.rotateLeft(right, 4 * i + 5) & 63;
      int bits = expanded ^ (int) ((key >>> (42 - 6 * i)) & 63);
      int index = (bits & 32) | ((bits & 1) << 4) | ((bits >>> 1) & 15);
      value = (value << 4) | BOXES[i][index];
    }
    return (int) permute(value, 32, PERMUTATION);
  }

  public static String decode(String hex) throws IOException {
    if (hex.isEmpty() || hex.length() % 16 != 0 || hex.length() > 1024 * 1024) {
      throw new IOException("Invalid QRC size");
    }
    byte[] data = new byte[hex.length() / 2];
    for (int i = 0; i < data.length; i++) {
      int high = Character.digit(hex.charAt(i * 2), 16);
      int low = Character.digit(hex.charAt(i * 2 + 1), 16);
      if (high < 0 || low < 0) throw new IOException("Invalid QRC hex");
      data[i] = (byte) ((high << 4) | low);
    }

    ByteBuffer bytes = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN);
    for (int offset = 0; offset < data.length; offset += 8) {
      long block = permute(readBlock(bytes, offset), 64, INITIAL);
      for (long[] keys : ROUNDS) {
        int left = (int) (block >>> 32);
        int right = (int) block;
        for (long key : keys) {
          int next = left ^ round(right, key);
          left = right;
          right = next;
        }
        block = ((long) right << 32) | (left & 0xffffffffL);
      }
      block = permute(block, 64, FINAL);
      bytes.putInt(offset, (int) (block >>> 32));
      bytes.putInt(offset + 4, (int) block);
    }

    try (InflaterInputStream input = new InflaterInputStream(new ByteArrayInputStream(data))) {
      ByteArrayOutputStream output = new ByteArrayOutputStream();
      byte[] buffer = new byte[4096];
      int length;
      while ((length = input.read(buffer)) != -1) {
        if (output.size() + length > 2 * 1024 * 1024) throw new IOException("QRC text too large");
        output.write(buffer, 0, length);
      }
      return output.toString("UTF-8");
    }
  }
}
