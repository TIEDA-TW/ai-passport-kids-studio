// 純前端 FAT12 (4096-byte sector + VFAT LFN) 映像產生與反解析模組
// 對應 ESP32-C3 MicroPython partitions-8MiB-ai-passport.csv 的 vfs 分區 (5 MiB = 1280 sectors)

export interface Fat12FileEntry {
  name: string;
  content: Uint8Array | string;
}

export const FAT_SECTOR_SIZE = 4096;
export const FAT_TOTAL_SECTORS = 1280; // 5 MiB / 4096
export const FAT_RESERVED_SECTORS = 1;
export const FAT_NUM_FATS = 2;
export const FAT_SECTORS_PER_FAT = 1; // 1280 * 1.5 = 1920 bytes <= 4096
export const FAT_ROOT_ENTRIES = 128; // 128 * 32 = 4096 bytes = 1 sector
export const FAT_ROOT_SECTORS = (FAT_ROOT_ENTRIES * 32) / FAT_SECTOR_SIZE; // 1
export const FAT_DATA_START_SECTOR =
  FAT_RESERVED_SECTORS + FAT_NUM_FATS * FAT_SECTORS_PER_FAT + FAT_ROOT_SECTORS; // sector 4 (cluster 2)

function writeU16LE(buf: Uint8Array, off: number, val: number): void {
  buf[off] = val & 0xff;
  buf[off + 1] = (val >> 8) & 0xff;
}

function writeU32LE(buf: Uint8Array, off: number, val: number): void {
  buf[off] = val & 0xff;
  buf[off + 1] = (val >> 8) & 0xff;
  buf[off + 2] = (val >> 16) & 0xff;
  buf[off + 3] = (val >> 24) & 0xff;
}

function readU16LE(buf: Uint8Array, off: number): number {
  return buf[off] | (buf[off + 1] << 8);
}

function readU32LE(buf: Uint8Array, off: number): number {
  return (buf[off] | (buf[off + 1] << 8) | (buf[off + 2] << 16) | (buf[off + 3] << 24)) >>> 0;
}

function setFat12Entry(fat: Uint8Array, cluster: number, value: number): void {
  const offset = Math.floor((cluster * 3) / 2);
  if (cluster % 2 === 0) {
    fat[offset] = value & 0xff;
    fat[offset + 1] = (fat[offset + 1] & 0xf0) | ((value >> 8) & 0x0f);
  } else {
    fat[offset] = (fat[offset] & 0x0f) | ((value << 4) & 0xf0);
    fat[offset + 1] = (value >> 4) & 0xff;
  }
}

function getFat12Entry(fat: Uint8Array, cluster: number): number {
  const offset = Math.floor((cluster * 3) / 2);
  if (cluster % 2 === 0) {
    return fat[offset] | ((fat[offset + 1] & 0x0f) << 8);
  }
  return ((fat[offset] >> 4) & 0x0f) | (fat[offset + 1] << 4);
}

function lfnChecksum(shortName11: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < 11; i++) {
    sum = (((sum & 1) << 7) + (sum >> 1) + shortName11[i]) & 0xff;
  }
  return sum;
}

function makeShortName11(fileName: string, index: number): { short11: Uint8Array; needsLfn: boolean } {
  const dot = fileName.lastIndexOf('.');
  const rawBase = (dot >= 0 ? fileName.slice(0, dot) : fileName).toUpperCase().replace(/[^A-Z0-9_]/g, '');
  const rawExt = (dot >= 0 ? fileName.slice(dot + 1) : '').toUpperCase().replace(/[^A-Z0-9_]/g, '');

  const isExact83 =
    rawBase.length >= 1 &&
    rawBase.length <= 8 &&
    rawExt.length <= 3 &&
    fileName === (rawExt ? `${rawBase}.${rawExt}` : rawBase);

  let base8 = rawBase.slice(0, 8);
  if (!isExact83 || rawBase.length > 8) {
    const suffix = `~${index}`;
    base8 = rawBase.slice(0, Math.max(1, 8 - suffix.length)) + suffix;
  }
  const ext3 = rawExt.slice(0, 3);

  const out = new Uint8Array(11).fill(0x20);
  for (let i = 0; i < base8.length && i < 8; i++) out[i] = base8.charCodeAt(i);
  for (let i = 0; i < ext3.length && i < 3; i++) out[8 + i] = ext3.charCodeAt(i);

  // 即使檔名是小寫 8.3（如 main.py），仍保留 LFN 確保 MicroPython LFN 讀出正確小寫檔名
  const needsLfn = fileName !== (rawExt ? `${rawBase}.${rawExt}` : rawBase) || !isExact83;
  return { short11: out, needsLfn };
}

function buildLfnEntries(fileName: string, checksum: number): Uint8Array[] {
  const codeUnits: number[] = [];
  for (let i = 0; i < fileName.length; i++) {
    codeUnits.push(fileName.charCodeAt(i));
  }
  const totalChunks = Math.ceil(codeUnits.length / 13);
  const entries: Uint8Array[] = [];

  for (let seq = totalChunks; seq >= 1; seq--) {
    const start = (seq - 1) * 13;
    const slice = codeUnits.slice(start, start + 13);
    const padded: number[] = [];
    for (let i = 0; i < 13; i++) {
      if (i < slice.length) padded.push(slice[i]);
      else if (i === slice.length) padded.push(0x0000);
      else padded.push(0xffff);
    }
    const entry = new Uint8Array(32);
    entry[0] = seq === totalChunks ? seq | 0x40 : seq;
    entry[11] = 0x0f; // LFN attribute
    entry[12] = 0x00;
    entry[13] = checksum;
    writeU16LE(entry, 26, 0);

    // 1..10 (5 chars), 14..25 (6 chars), 28..31 (2 chars)
    for (let i = 0; i < 5; i++) writeU16LE(entry, 1 + i * 2, padded[i]);
    for (let i = 0; i < 6; i++) writeU16LE(entry, 14 + i * 2, padded[5 + i]);
    for (let i = 0; i < 2; i++) writeU16LE(entry, 28 + i * 2, padded[11 + i]);
    entries.push(entry);
  }
  return entries;
}

export interface Fat12BuildResult {
  image: Uint8Array;
  usedSectors: number;
  trimmedImage: Uint8Array;
}

export function buildFat12Image(files: Fat12FileEntry[], totalSectors = FAT_TOTAL_SECTORS): Fat12BuildResult {
  const image = new Uint8Array(totalSectors * FAT_SECTOR_SIZE).fill(0xff);
  // Boot sector & FAT & Root directory 區域以 0x00 初始化
  image.fill(0x00, 0, FAT_DATA_START_SECTOR * FAT_SECTOR_SIZE);

  // 1. 寫入 FAT12 Boot Sector (BPB)
  const boot = image.subarray(0, FAT_SECTOR_SIZE);
  boot[0] = 0xeb;
  boot[1] = 0x3c;
  boot[2] = 0x90;
  boot.set(new TextEncoder().encode('MSDOS5.0'), 3);
  writeU16LE(boot, 11, FAT_SECTOR_SIZE); // BytesPerSec = 4096
  boot[13] = 1; // SecPerClus = 1 (4KB cluster)
  writeU16LE(boot, 14, FAT_RESERVED_SECTORS); // RsvdSecCnt = 1
  boot[16] = FAT_NUM_FATS; // NumFATs = 2
  writeU16LE(boot, 17, FAT_ROOT_ENTRIES); // RootEntCnt = 128
  writeU16LE(boot, 19, totalSectors); // TotSec16 = 1280
  boot[21] = 0xf8; // Media = fixed
  writeU16LE(boot, 22, FAT_SECTORS_PER_FAT); // FATSz16 = 1
  writeU16LE(boot, 24, 32); // SecPerTrk
  writeU16LE(boot, 26, 64); // NumHeads
  writeU32LE(boot, 28, 0); // HiddenSec
  writeU32LE(boot, 32, 0); // TotSec32
  boot[36] = 0x80; // DrvNum
  boot[38] = 0x29; // BootSig
  writeU32LE(boot, 39, 0x20261128); // Volume ID
  boot.set(new TextEncoder().encode('AIPASSPORT '), 43);
  boot.set(new TextEncoder().encode('FAT12   '), 54);
  boot[510] = 0x55;
  boot[511] = 0xaa;

  // 2. 初始化 FAT0 保留項
  const fat0 = image.subarray(
    FAT_RESERVED_SECTORS * FAT_SECTOR_SIZE,
    (FAT_RESERVED_SECTORS + FAT_SECTORS_PER_FAT) * FAT_SECTOR_SIZE
  );
  fat0[0] = 0xf8;
  fat0[1] = 0xff;
  fat0[2] = 0xff;

  const rootDir = image.subarray(
    (FAT_RESERVED_SECTORS + FAT_NUM_FATS * FAT_SECTORS_PER_FAT) * FAT_SECTOR_SIZE,
    FAT_DATA_START_SECTOR * FAT_SECTOR_SIZE
  );

  // 寫入 Volume Label
  const volEntry = rootDir.subarray(0, 32);
  volEntry.set(new TextEncoder().encode('AIPASSPORT '), 0);
  volEntry[11] = 0x08;

  let dirIndex = 1;
  let nextCluster = 2;
  const encoder = new TextEncoder();

  files.forEach((file, idx) => {
    const bytes = typeof file.content === 'string' ? encoder.encode(file.content) : file.content;
    const clustersNeeded = Math.max(0, Math.ceil(bytes.length / FAT_SECTOR_SIZE));
    const firstCluster = clustersNeeded > 0 ? nextCluster : 0;

    if (nextCluster + clustersNeeded - 1 >= totalSectors - FAT_DATA_START_SECTOR + 2) {
      throw new Error('FAT12 分區空間不足');
    }

    for (let c = 0; c < clustersNeeded; c++) {
      const currentCluster = nextCluster + c;
      const isLast = c === clustersNeeded - 1;
      setFat12Entry(fat0, currentCluster, isLast ? 0xfff : currentCluster + 1);

      const sectorNum = FAT_DATA_START_SECTOR + (currentCluster - 2);
      const sectorOffset = sectorNum * FAT_SECTOR_SIZE;
      image.fill(0x00, sectorOffset, sectorOffset + FAT_SECTOR_SIZE);
      const chunk = bytes.subarray(c * FAT_SECTOR_SIZE, (c + 1) * FAT_SECTOR_SIZE);
      image.set(chunk, sectorOffset);
    }
    nextCluster += clustersNeeded;

    const { short11, needsLfn } = makeShortName11(file.name, idx + 1);
    const lfnEntries = needsLfn ? buildLfnEntries(file.name, lfnChecksum(short11)) : [];

    if (dirIndex + lfnEntries.length + 1 > FAT_ROOT_ENTRIES) {
      throw new Error('根目錄項目數超過 FAT12 上限');
    }

    for (const lfn of lfnEntries) {
      rootDir.set(lfn, dirIndex * 32);
      dirIndex++;
    }

    const dir = rootDir.subarray(dirIndex * 32, (dirIndex + 1) * 32);
    dir.set(short11, 0);
    dir[11] = 0x20; // Archive
    writeU16LE(dir, 26, firstCluster);
    writeU32LE(dir, 28, bytes.length);
    dirIndex++;
  });

  // 複製 FAT0 到 FAT1
  const fat1Offset = (FAT_RESERVED_SECTORS + FAT_SECTORS_PER_FAT) * FAT_SECTOR_SIZE;
  image.set(fat0, fat1Offset);

  const usedSectors = FAT_DATA_START_SECTOR + Math.max(1, nextCluster - 2);
  const trimmedImage = image.slice(0, usedSectors * FAT_SECTOR_SIZE);

  return { image, usedSectors, trimmedImage };
}

// 反向讀取 FAT12 映像檔內的所有檔案（供單元測試與打包驗證使用）
export function extractFat12Files(image: Uint8Array): Record<string, Uint8Array> {
  const bytesPerSec = readU16LE(image, 11);
  const rsvd = readU16LE(image, 14);
  const numFats = image[16];
  const rootEntries = readU16LE(image, 17);
  const fatSectors = readU16LE(image, 22);

  const fat = image.subarray(rsvd * bytesPerSec, (rsvd + fatSectors) * bytesPerSec);
  const rootStart = (rsvd + numFats * fatSectors) * bytesPerSec;
  const rootSize = rootEntries * 32;
  const dataStartSector = rsvd + numFats * fatSectors + Math.ceil(rootSize / bytesPerSec);

  const result: Record<string, Uint8Array> = {};
  let lfnParts: Array<{ seq: number; text: string }> = [];

  for (let i = 0; i < rootEntries; i++) {
    const off = rootStart + i * 32;
    const entry = image.subarray(off, off + 32);
    if (entry[0] === 0x00) break;
    if (entry[0] === 0xe5) {
      lfnParts = [];
      continue;
    }

    const attr = entry[11];
    if (attr === 0x0f) {
      const seq = entry[0] & 0x1f;
      const chars: number[] = [];
      for (let k = 0; k < 5; k++) chars.push(readU16LE(entry, 1 + k * 2));
      for (let k = 0; k < 6; k++) chars.push(readU16LE(entry, 14 + k * 2));
      for (let k = 0; k < 2; k++) chars.push(readU16LE(entry, 28 + k * 2));
      let part = '';
      for (const cu of chars) {
        if (cu === 0x0000 || cu === 0xffff) break;
        part += String.fromCharCode(cu);
      }
      lfnParts.push({ seq, text: part });
      continue;
    }

    if (attr & 0x08) {
      lfnParts = [];
      continue;
    }

    let name = '';
    if (lfnParts.length > 0) {
      name = lfnParts
        .sort((a, b) => a.seq - b.seq)
        .map((p) => p.text)
        .join('');
    } else {
      const base = new TextDecoder().decode(entry.subarray(0, 8)).trimEnd();
      const ext = new TextDecoder().decode(entry.subarray(8, 11)).trimEnd();
      name = ext ? `${base}.${ext}` : base;
    }
    lfnParts = [];

    const firstCluster = readU16LE(entry, 26);
    const fileSize = readU32LE(entry, 28);
    const out = new Uint8Array(fileSize);
    let written = 0;
    let cluster = firstCluster;

    while (cluster >= 2 && cluster < 0xff8 && written < fileSize) {
      const sectorOffset = (dataStartSector + (cluster - 2)) * bytesPerSec;
      const toCopy = Math.min(bytesPerSec, fileSize - written);
      out.set(image.subarray(sectorOffset, sectorOffset + toCopy), written);
      written += toCopy;
      cluster = getFat12Entry(fat, cluster);
    }

    result[name] = out;
  }

  return result;
}
