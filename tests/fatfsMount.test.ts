// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildMergedFirmwareFromBase, VFS_OFFSET, VFS_SIZE } from '../src/services/binPackager';
import { buildFat12Image, FAT_SECTOR_SIZE } from '../src/services/fat12Builder';

// 以「與底座相同的 FatFs 掛載規則」獨立驗證我們產生的 FAT12 映像，而不是只靠專案自己的 extractFat12Files。
// 規則逐條移植自 FoloToy/ai-passport-micropython v0.1.1 的 lib/oofatfs/ff.c：check_fs() 與 find_volume()。
// 底座設定（原始碼查證）：
// - ports/esp32/mpconfigport.h：MICROPY_FATFS_MAX_SS = 4096；lib/oofatfs/ffconf.h：FF_MIN_SS = 512 → 磁區大小取自區塊裝置
// - extmod/vfs_fat_diskio.c：GET_SECTOR_SIZE = 區塊裝置 ioctl(BLOCK_SIZE)
// - ports/esp32/esp32_partition.c：Partition.find 預設 block_size = 4096（modules/flashbdev.py 以 label="vfs" 找分區）
// 掛載失敗時 modules/inisetup.py 會：分區開頭非全 0xFF → fs_corrupted() 無限迴圈；全 0xFF → 格式化成 LittleFS。

const SS = 4096;
const MAX_FAT12 = 0xff5;
const MAX_FAT16 = 0xfff5;
const MAX_FAT32 = 0x0ffffff5;

const ld16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const ld32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

type MountResult = { ok: true; fmt: 'FAT12' | 'FAT16' | 'FAT32'; nclst: number; database: number; dirbase: number } | { ok: false; reason: string };

/** ff.c check_fs()：0=FAT VBR, 2=有效開機區但不是 FAT, 3=不是開機區 */
function checkFs(win: Uint8Array): number {
  if (ld16(win, 510) !== 0xaa55) return 3;
  const j = win[0];
  if (j === 0xe9 || j === 0xeb || j === 0xe8) {
    if (String.fromCharCode(win[54], win[55], win[56]) === 'FAT') return 0;
    if (String.fromCharCode(...win.subarray(82, 87)) === 'FAT32') return 0;
  }
  return 2;
}

/** ff.c find_volume() 的 FAT12/16/32 分支（無分割表、SFD 格式） */
function fatfsMount(image: Uint8Array, sectorSize = SS): MountResult {
  const win = image.subarray(0, sectorSize);
  const fmt0 = checkFs(win);
  if (fmt0 !== 0) return { ok: false, reason: `check_fs=${fmt0}` };
  if (ld16(win, 11) !== sectorSize) return { ok: false, reason: 'BytsPerSec != SS' };
  let fasize = ld16(win, 22);
  if (fasize === 0) fasize = ld32(win, 36);
  const fsize = fasize;
  const nFats = win[16];
  if (nFats !== 1 && nFats !== 2) return { ok: false, reason: 'NumFATs' };
  fasize *= nFats;
  const csize = win[13];
  if (csize === 0 || (csize & (csize - 1)) !== 0) return { ok: false, reason: 'SecPerClus' };
  const nRootdir = ld16(win, 17);
  if (nRootdir % (sectorSize / 32)) return { ok: false, reason: 'RootEntCnt not sector aligned' };
  let tsect = ld16(win, 19);
  if (tsect === 0) tsect = ld32(win, 32);
  const nrsv = ld16(win, 14);
  if (nrsv === 0) return { ok: false, reason: 'RsvdSecCnt=0' };
  const sysect = nrsv + fasize + nRootdir / (sectorSize / 32);
  if (tsect < sysect) return { ok: false, reason: 'tsect < sysect' };
  const nclst = Math.floor((tsect - sysect) / csize);
  if (nclst === 0) return { ok: false, reason: 'nclst=0' };
  let fmt: 'FAT12' | 'FAT16' | 'FAT32' | null = null;
  if (nclst <= MAX_FAT32) fmt = 'FAT32';
  if (nclst <= MAX_FAT16) fmt = 'FAT16';
  if (nclst <= MAX_FAT12) fmt = 'FAT12';
  if (!fmt) return { ok: false, reason: 'too many clusters' };
  const nFatent = nclst + 2;
  const fatbase = nrsv;
  if (fmt === 'FAT32') return { ok: false, reason: 'unexpected FAT32' };
  if (nRootdir === 0) return { ok: false, reason: 'RootEntCnt=0' };
  const dirbase = fatbase + fasize;
  const szbfat = fmt === 'FAT16' ? nFatent * 2 : Math.floor((nFatent * 3) / 2) + (nFatent & 1);
  if (fsize < Math.floor((szbfat + (sectorSize - 1)) / sectorSize)) return { ok: false, reason: 'FATSz too small' };
  return { ok: true, fmt, nclst, database: sysect, dirbase };
}

describe('FAT12 映像符合底座 FatFs 的掛載規則（移植自 ff.c find_volume）', () => {
  it('空映像與含檔案的映像都能掛載為 FAT12（1276 clusters，4096-byte 磁區）', () => {
    const { image } = buildFat12Image([{ name: 'main.py', content: 'print(1)\n' }]);
    expect(image.length).toBe(VFS_SIZE);
    const r = fatfsMount(image);
    expect(r).toEqual({ ok: true, fmt: 'FAT12', nclst: 1276, database: 4, dirbase: 3 });
  });

  it('若底座用 512-byte 區塊開啟分區（ffat 標籤），BytsPerSec 不符會掛載失敗：證明本測試確實會抓到錯誤', () => {
    const { image } = buildFat12Image([]);
    expect(fatfsMount(image, 512)).toEqual({ ok: false, reason: 'BytsPerSec != SS' });
    const broken = image.slice();
    broken[510] = 0;
    expect(fatfsMount(broken)).toEqual({ ok: false, reason: 'check_fs=3' });
  });

  it('實際打包的完整安裝內容：VFS 寫在 0x300000，開頭即為可掛載的 FAT12 開機區，且所有檔案都在磁區範圍內', () => {
    const base = new Uint8Array(0x1000).fill(0xab);
    const { mergedBin, vfsTrimmedBin } = buildMergedFirmwareFromBase(base, 'import passport\nprint("hi")\n');
    expect(mergedBin.subarray(VFS_OFFSET, VFS_OFFSET + vfsTrimmedBin.length)).toEqual(vfsTrimmedBin);
    // 實機分區其餘部分是舊資料（esptool 只擦寫有寫入的磁區），FatFs 只看 FAT 表，因此只需映像前段正確
    const r = fatfsMount(vfsTrimmedBin);
    expect(r.ok).toBe(true);
    expect(vfsTrimmedBin.length % FAT_SECTOR_SIZE).toBe(0);
    // 根目錄的每個檔案起始 cluster 都在已寫入的範圍內
    const dir = vfsTrimmedBin.subarray(3 * SS, 4 * SS);
    for (let i = 0; i < 128; i++) {
      const e = dir.subarray(i * 32, i * 32 + 32);
      if (e[0] === 0) break;
      if (e[11] === 0x0f || e[11] & 0x08) continue;
      const clus = ld16(e, 26);
      const size = ld32(e, 28);
      if (size === 0) continue;
      const lastSector = 4 + (clus - 2) + Math.ceil(size / SS) - 1;
      expect(lastSector * SS).toBeLessThan(vfsTrimmedBin.length);
    }
  });
});
