/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

/**
 * Binary data utilities for consistent cross-platform binary operations.
 * Provides standardized methods for reading/writing binary data with consistent endianness.
 */
export class BinaryUtils {
  // Size constants
  static readonly SIZEOF_UINT32 = 4;
  static readonly SIZEOF_INT32 = 4;
  static readonly SIZEOF_UINT16 = 2;
  static readonly SIZEOF_UINT8 = 1;

  /**
   * Convert 4-character ASCII string to UInt32 (little-endian).
   *
   * @param str - 4-character ASCII string
   * @returns UInt32 value in little-endian format
   */
  static stringToUint32(str: string): number {
    if (str.length !== 4) {
      throw new Error(
        `String must be exactly 4 characters, got: ${str.length}`,
      );
    }

    const bytes = new TextEncoder().encode(str);
    if (bytes.length !== 4) {
      throw new Error(
        `String must encode to exactly 4 bytes, got: ${bytes.length}`,
      );
    }

    // Convert bytes to UInt32 in little-endian format
    return (
      (bytes[0] | (bytes[1] << 8) | (bytes[2] << 16) | (bytes[3] << 24)) >>> 0
    );
  }

  /**
   * Convert UInt32 to 4-character ASCII string (little-endian).
   *
   * @param value - UInt32 value
   * @returns 4-character ASCII string
   */
  static uint32ToString(value: number): string {
    // Extract bytes in little-endian format
    const bytes = new Uint8Array(4);
    bytes[0] = value & 0xff;
    bytes[1] = (value >>> 8) & 0xff;
    bytes[2] = (value >>> 16) & 0xff;
    bytes[3] = (value >>> 24) & 0xff;

    return new TextDecoder('ascii').decode(bytes);
  }

  /**
   * Read UInt32 from DataView (always little-endian).
   *
   * @param view - DataView to read from
   * @param offset - Byte offset to read from
   * @returns UInt32 value
   */
  static readUint32(view: DataView, offset: number): number {
    return view.getUint32(offset, true); // true = little-endian
  }

  /**
   * Read Int32 from DataView (always little-endian).
   *
   * @param view - DataView to read from
   * @param offset - Byte offset to read from
   * @returns Int32 value
   */
  static readInt32(view: DataView, offset: number): number {
    return view.getInt32(offset, true); // true = little-endian
  }

  /**
   * Write UInt32 to DataView (always little-endian).
   *
   * @param view - DataView to write to
   * @param offset - Byte offset to write to
   * @param value - UInt32 value to write
   */
  static writeUint32(view: DataView, offset: number, value: number): void {
    view.setUint32(offset, value, true); // true = little-endian
  }

  /**
   * Read UInt16 from DataView (always little-endian).
   *
   * @param view - DataView to read from
   * @param offset - Byte offset to read from
   * @returns UInt16 value
   */
  static readUint16(view: DataView, offset: number): number {
    return view.getUint16(offset, true); // true = little-endian
  }

  /**
   * Write UInt16 to DataView (always little-endian).
   *
   * @param view - DataView to write to
   * @param offset - Byte offset to write to
   * @param value - UInt16 value to write
   */
  static writeUint16(view: DataView, offset: number, value: number): void {
    view.setUint16(offset, value, true); // true = little-endian
  }

  /**
   * Read UInt8 from DataView.
   *
   * @param view - DataView to read from
   * @param offset - Byte offset to read from
   * @returns UInt8 value
   */
  static readUint8(view: DataView, offset: number): number {
    return view.getUint8(offset);
  }

  /**
   * Write UInt8 to DataView.
   *
   * @param view - DataView to write to
   * @param offset - Byte offset to write to
   * @param value - UInt8 value to write
   */
  static writeUint8(view: DataView, offset: number, value: number): void {
    view.setUint8(offset, value);
  }

  /** Whether two byte arrays hold the same bytes. */
  static bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
    if (a.length !== b.length) return false;
    for (const [i, byte] of a.entries()) {
      if (byte !== b[i]) return false;
    }
    return true;
  }

  /**
   * Convert a number to hexadecimal string with 0x prefix.
   * Useful for logging and debugging binary data.
   *
   * @param value - Number to convert to hex
   * @param padWidth - Optional minimum width for padding with zeros (default: 8 for 32-bit values)
   * @returns Hexadecimal string with 0x prefix (e.g., "0xB0000002")
   */
  static toHexString(value: number, padWidth: number = 8): string {
    return '0x' + value.toString(16).toUpperCase().padStart(padWidth, '0');
  }

  /**
   * Write an array of UInt32 values to DataView (always little-endian).
   * Useful for serializing arrays of IDs or offsets.
   *
   * @param view - DataView to write to
   * @param offset - Byte offset to start writing
   * @param values - Array of UInt32 values to write
   * @returns Number of bytes written
   */
  static writeUint32Array(
    view: DataView,
    offset: number,
    values: readonly number[],
  ): number {
    let currentOffset = offset;
    for (const value of values) {
      this.writeUint32(view, currentOffset, value);
      currentOffset += this.SIZEOF_UINT32;
    }
    return values.length * this.SIZEOF_UINT32;
  }

  /**
   * Calculate the size in bytes needed to store an array of UInt32 values.
   *
   * @param values - Array of UInt32 values
   * @returns Size in bytes
   */
  static calculateUint32ArraySize(values: readonly number[]): number {
    return values.length * this.SIZEOF_UINT32;
  }

  /**
   * Concatenate multiple Uint8Arrays into a single array.
   *
   * @param arrays - Array of Uint8Arrays to concatenate
   * @returns Single concatenated Uint8Array
   */
  static concatenate(arrays: Uint8Array[]): Uint8Array {
    const totalLength = arrays.reduce((sum, arr) => sum + arr.length, 0);
    const result = new Uint8Array(totalLength);
    let offset = 0;
    for (const arr of arrays) {
      result.set(arr, offset);
      offset += arr.length;
    }
    return result;
  }
}
