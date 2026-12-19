/** A user-selected file. Paths and native handles never cross this interface. */
export interface BinaryFileSource {
  readonly name: string;
  readonly size: number;
  /** Read at most 32 KiB. Reads after close fail. */
  read(offset: number, length: number): Promise<Uint8Array>;
  close(): void;
}
