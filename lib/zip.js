// 압축 없는 ZIP. 사진은 이미 JPEG라 압축 이득이 없다.
const T = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
const crc32 = (b) => { let c = ~0; for (let i = 0; i < b.length; i++) c = T[(c ^ b[i]) & 255] ^ (c >>> 8); return ~c >>> 0; };
const rec = (size, fields) => { const v = new DataView(new ArrayBuffer(size)); for (const [o, n, x] of fields) n === 2 ? v.setUint16(o, x, true) : v.setUint32(o, x, true); return new Uint8Array(v.buffer); };

/** entries: (async) iterable of {name, bytes: Uint8Array} */
export async function makeZip(entries) {
  const parts = [], central = []; let off = 0, n = 0, csize = 0;
  for await (const { name, bytes } of entries) {
    const nm = new TextEncoder().encode(name), crc = crc32(bytes), L = bytes.length;
    const common = (o) => [[o, 2, 20], [o + 2, 2, 0x800], [o + 8, 2, 0x21], [o + 10, 4, crc], [o + 14, 4, L], [o + 18, 4, L], [o + 22, 2, nm.length]];
    parts.push(new Blob([rec(30, [[0, 4, 0x04034b50], ...common(4)]), nm, bytes]));
    central.push(rec(46, [[0, 4, 0x02014b50], [4, 2, 20], ...common(6), [42, 4, off]]), nm);
    csize += 46 + nm.length; off += 30 + nm.length + L; n++;
    if (off > 0xf0000000 || n > 65000) throw new Error('백업이 너무 커요');
  }
  return new Blob([...parts, ...central, rec(22, [[0, 4, 0x06054b50], [8, 2, n], [10, 2, n], [12, 4, csize], [16, 4, off]])], { type: 'application/zip' });
}

/** makeZip으로 만든 파일을 읽는다 → Map(name → () => Promise<Uint8Array>) */
export async function readZip(blob) {
  const at = async (a, n) => new Uint8Array(await blob.slice(a, a + n).arrayBuffer());
  const end = new DataView((await at(Math.max(0, blob.size - 22), 22)).buffer);
  if (end.byteLength < 22 || end.getUint32(0, true) !== 0x06054b50) throw new Error('백업 파일이 아니에요');
  const dir = await at(end.getUint32(16, true), end.getUint32(12, true)), v = new DataView(dir.buffer), out = new Map();
  for (let p = 0; p < dir.length;) {
    if (v.getUint16(p + 10, true) !== 0) throw new Error('다시 압축된 파일은 읽을 수 없어요. 앱에서 만든 백업 파일을 골라 주세요');
    const size = v.getUint32(p + 24, true), nl = v.getUint16(p + 28, true), off = v.getUint32(p + 42, true);
    const crc = v.getUint32(p + 16, true);
    out.set(new TextDecoder().decode(dir.subarray(p + 46, p + 46 + nl)), async () => {
      const b = await at(off + 30 + nl, size);
      if (b.length !== size || crc32(b) !== crc) throw new Error('백업 파일이 손상됐어요');
      return b;
    });
    p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return out;
}
