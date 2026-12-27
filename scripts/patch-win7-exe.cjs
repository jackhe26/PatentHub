#!/usr/bin/env node
'use strict'
/**
 * patch-win7-exe.cjs
 *
 * Rewrites the PE import table of an Electron executable so that the Windows 8+
 * functions it links against are resolved from our shim DLLs instead of
 * KERNEL32.dll / USERENV.dll.
 *
 * Why it works without touching any code:
 *   - The original ILT entry for a missing function is repointed to a placeholder
 *     export that DOES exist on Windows 7 (e.g. GetLastError). The loader resolves
 *     it successfully and writes the address into the original IAT slot.
 *   - A new single-function import descriptor is appended (in a new section) whose
 *     FirstThunk points at that SAME IAT slot. Descriptors are processed in order,
 *     so our descriptor runs last and overwrites the slot with the shim function.
 *   => IAT slot addresses never move, so no machine code needs patching.
 *
 * The new section is placed in the 40 bytes of padding that already exists at the
 * end of the section table (SizeOfHeaders 0x400 - table end 0x3d8), so no existing
 * file offset or RVA is shifted.
 *
 * Usage: node scripts/patch-win7-exe.cjs <path-to-exe> [--dry-run]
 */
const fs = require('fs')
const path = require('path')

const SECTION_NAME = '.k7imp'
const SEC_CHARS = 0x40000040 // IMAGE_SCN_CNT_INITIALIZED_DATA | IMAGE_SCN_MEM_READ

/** Functions that do not exist on Windows 7 SP1 (verified against MS docs). */
const TARGETS = [
  { dll: 'KERNEL32.dll', fn: 'DiscardVirtualMemory', shim: 'k32shim.dll', placeholder: 'GetLastError' },
  { dll: 'KERNEL32.dll', fn: 'PrefetchVirtualMemory', shim: 'k32shim.dll', placeholder: 'GetLastError' },
  { dll: 'KERNEL32.dll', fn: 'GetPackageFamilyName', shim: 'k32shim.dll', placeholder: 'GetLastError' },
  { dll: 'KERNEL32.dll', fn: 'SetProcessMitigationPolicy', shim: 'k32shim.dll', placeholder: 'GetLastError' },
  { dll: 'KERNEL32.dll', fn: 'GetProcessMitigationPolicy', shim: 'k32shim.dll', placeholder: 'GetLastError' },
  { dll: 'KERNEL32.dll', fn: 'SetDefaultDllDirectories', shim: 'k32shim.dll', placeholder: 'GetLastError' },
  { dll: 'KERNEL32.dll', fn: 'SetProcessInformation', shim: 'k32shim.dll', placeholder: 'GetLastError' },
  { dll: 'KERNEL32.dll', fn: 'SetThreadInformation', shim: 'k32shim.dll', placeholder: 'GetLastError' },
  { dll: 'USERENV.dll', fn: 'CreateAppContainerProfile', shim: 'uenvshim.dll', placeholder: 'GetUserProfileDirectoryW' },
  { dll: 'USERENV.dll', fn: 'DeriveAppContainerSidFromAppContainerName', shim: 'uenvshim.dll', placeholder: 'GetUserProfileDirectoryW' },
]

const alignUp = (v, a) => Math.ceil(v / a) * a

function readPE(buf) {
  const peOff = buf.readUInt32LE(0x3c)
  if (buf.toString('latin1', peOff, peOff + 4) !== 'PE\0\0') throw new Error('not a PE file')
  const machine = buf.readUInt16LE(peOff + 4)
  const numSec = buf.readUInt16LE(peOff + 6)
  const optSize = buf.readUInt16LE(peOff + 20)
  const optOff = peOff + 24
  const magic = buf.readUInt16LE(optOff)
  if (magic !== 0x20b) throw new Error('only PE32+ (x64) is supported, magic=0x' + magic.toString(16))
  const ddOff = optOff + 112
  const secAlign = buf.readUInt32LE(optOff + 32)
  const fileAlign = buf.readUInt32LE(optOff + 36)
  const sizeOfImageOff = optOff + 56
  const sizeOfHeaders = buf.readUInt32LE(optOff + 60)
  const secTableOff = optOff + optSize
  const sections = []
  for (let i = 0; i < numSec; i++) {
    const o = secTableOff + i * 40
    sections.push({
      idx: i,
      headerOff: o,
      name: buf.toString('latin1', o, o + 8).replace(/\0+$/, ''),
      vsize: buf.readUInt32LE(o + 8),
      va: buf.readUInt32LE(o + 12),
      rawSize: buf.readUInt32LE(o + 16),
      rawPtr: buf.readUInt32LE(o + 20),
    })
  }
  return { buf, peOff, machine, numSec, optSize, optOff, magic, ddOff, secAlign, fileAlign, sizeOfImageOff, sizeOfHeaders, secTableOff, sections }
}

function rvaToOff(pe, rva) {
  for (const s of pe.sections) {
    if (rva < s.va) continue
    if (rva < s.va + Math.max(s.vsize, s.rawSize)) return s.rawPtr + (rva - s.va)
  }
  return -1
}

const cstr = (buf, off) => {
  let e = off
  while (buf[e] !== 0) e++
  return buf.toString('ascii', off, e)
}

// ---------------------------------------------------------------------------
// import table scanning
// ---------------------------------------------------------------------------
function scanImports(pe) {
  const { buf, ddOff } = pe
  const impRva = buf.readUInt32LE(ddOff + 8)
  const impSize = buf.readUInt32LE(ddOff + 12)
  const descOff = rvaToOff(pe, impRva)
  if (descOff < 0) throw new Error('import directory not mapped')
  const descs = []
  for (let off = descOff; ; off += 20) {
    const oft = buf.readUInt32LE(off)
    const tds = buf.readUInt32LE(off + 4)
    const fwd = buf.readUInt32LE(off + 8)
    const nameRva = buf.readUInt32LE(off + 12)
    const ft = buf.readUInt32LE(off + 16)
    if (nameRva === 0) break
    const dll = cstr(buf, rvaToOff(pe, nameRva))
    const iltRva = oft || ft
    const funcs = []
    const t = rvaToOff(pe, iltRva)
    for (let i = 0; ; i++) {
      const v = buf.readBigUInt64LE(t + i * 8)
      if (v === 0n) break
      const isOrd = (v & 0x8000000000000000n) !== 0n
      funcs.push({
        idx: i,
        name: isOrd ? '#' + Number(v & 0xffffn) : cstr(buf, rvaToOff(pe, Number(v) + 2)),
        iltEntryRva: iltRva + i * 8,
        iatSlotRva: ft + i * 8,
      })
    }
    descs.push({ off, oft, tds, fwd, nameRva, ft, dll, funcs })
  }
  return { impRva, impSize, descOff, descs }
}

// ---------------------------------------------------------------------------
// patch
// ---------------------------------------------------------------------------
function patchExe(exePath, opts) {
  const buf = fs.readFileSync(exePath)
  const pe = readPE(buf)
  if (pe.machine !== 0x8664) throw new Error('expected x64 machine 0x8664, got 0x' + pe.machine.toString(16))

  if (pe.sections.find((s) => s.name === SECTION_NAME)) {
    console.log('[patch] already patched (' + SECTION_NAME + ' present), skipping')
    return { skipped: true }
  }

  const imp = scanImports(pe)
  const slots = []
  for (const t of TARGETS) {
    const d = imp.descs.find((x) => x.dll.toUpperCase() === t.dll.toUpperCase())
    if (!d) throw new Error('import descriptor not found: ' + t.dll)
    if (!d.oft) throw new Error('descriptor has no OriginalFirstThunk: ' + t.dll)
    const f = d.funcs.find((x) => x.name === t.fn)
    if (!f) throw new Error('import not found: ' + t.dll + '!' + t.fn)
    slots.push({ dll: t.dll, fn: t.fn, shim: t.shim, placeholder: t.placeholder, iltEntryRva: f.iltEntryRva, iatSlotRva: f.iatSlotRva })
  }

  const last = pe.sections[pe.sections.length - 1]
  const newVA = alignUp(last.va + last.vsize, pe.secAlign)
  const newRaw = alignUp(buf.length, pe.fileAlign)
  const headerSlotOff = pe.secTableOff + pe.numSec * 40
  const headerRoom = pe.sizeOfHeaders - headerSlotOff
  if (headerRoom < 40) throw new Error('no room for a new section header (room=' + headerRoom + ')')

  // ---- layout of the new section --------------------------------------
  const descCount = imp.descs.length + slots.length
  let off = alignUp((descCount + 1) * 20, 8)
  const strings = new Map()
  const addStr = (s) => {
    if (strings.has(s)) return strings.get(s)
    const o = off
    strings.set(s, o)
    off = alignUp(o + Buffer.byteLength(s, 'ascii') + 1, 2)
    return o
  }
  const shimNameOff = new Map()
  for (const s of slots) if (!shimNameOff.has(s.shim)) shimNameOff.set(s.shim, addStr(s.shim))
  const slotOffsets = []
  for (const s of slots) {
    const phEntry = off
    off = alignUp(phEntry + 2 + Buffer.byteLength(s.placeholder, 'ascii') + 1, 2)
    const nameEntry = off
    off = alignUp(nameEntry + 2 + Buffer.byteLength(s.fn, 'ascii') + 1, 2)
    slotOffsets.push({ phEntry, nameEntry, ilt: 0 })
  }
  for (const so of slotOffsets) {
    so.ilt = off
    off += 16
  }
  const contentLen = off
  const rawLen = alignUp(contentLen, pe.fileAlign)
  const sec = Buffer.alloc(rawLen)
  const toRva = (o) => newVA + o

  // ---- descriptor array: [original descriptors][ours][terminator] ------
  buf.copy(sec, 0, imp.descOff, imp.descOff + imp.descs.length * 20)
  for (let i = 0; i < slots.length; i++) {
    const s = slots[i]
    const o = imp.descs.length * 20 + i * 20
    sec.writeUInt32LE(toRva(slotOffsets[i].ilt), o) // OriginalFirstThunk
    sec.writeUInt32LE(0, o + 4) // TimeDateStamp
    sec.writeUInt32LE(0, o + 8) // ForwarderChain
    sec.writeUInt32LE(toRva(shimNameOff.get(s.shim)), o + 12) // Name
    sec.writeUInt32LE(s.iatSlotRva, o + 16) // FirstThunk = original IAT slot
  }

  // ---- strings + import-by-name entries + per-function ILTs -------------
  for (const [s, o] of strings) sec.write(s, o, 'ascii')
  for (let i = 0; i < slots.length; i++) {
    const so = slotOffsets[i]
    sec.writeUInt16LE(0, so.phEntry)
    sec.write(slots[i].placeholder, so.phEntry + 2, 'ascii')
    sec.writeUInt16LE(0, so.nameEntry)
    sec.write(slots[i].fn, so.nameEntry + 2, 'ascii')
    sec.writeBigUInt64LE(BigInt(toRva(so.nameEntry)), so.ilt)
    sec.writeBigUInt64LE(0n, so.ilt + 8)
  }

  // ---- apply to headers ------------------------------------------------
  const out = Buffer.from(buf)
  for (let i = 0; i < slots.length; i++) {
    const fileOff = rvaToOff(pe, slots[i].iltEntryRva)
    if (fileOff < 0) throw new Error('cannot map ILT entry for ' + slots[i].fn)
    out.writeBigUInt64LE(BigInt(toRva(slotOffsets[i].phEntry)), fileOff)
  }
  out.writeUInt16LE(pe.numSec + 1, pe.peOff + 6)
  out.writeUInt32LE(newVA, pe.ddOff + 8)
  out.writeUInt32LE((descCount + 1) * 20, pe.ddOff + 12)
  out.writeUInt32LE(alignUp(newVA + contentLen, pe.secAlign), pe.sizeOfImageOff)
  out.write(SECTION_NAME, headerSlotOff, 'latin1')
  out.writeUInt32LE(contentLen, headerSlotOff + 8)
  out.writeUInt32LE(newVA, headerSlotOff + 12)
  out.writeUInt32LE(rawLen, headerSlotOff + 16)
  out.writeUInt32LE(newRaw, headerSlotOff + 20)
  out.writeUInt32LE(SEC_CHARS, headerSlotOff + 36)

  const result = Buffer.concat([out, Buffer.alloc(newRaw - out.length), sec])
  return { result, newVA, newRaw, contentLen, rawLen, slots, descCount, imp }
}

// ---------------------------------------------------------------------------
// self-check: re-parse the produced image and print the import table
// ---------------------------------------------------------------------------
function verify(result) {
  const pe = readPE(result)
  const imp = scanImports(pe)
  const rows = []
  for (const d of imp.descs) {
    for (const f of d.funcs) rows.push(d.dll + '!' + f.name)
  }
  return { sections: pe.sections.map((s) => s.name), imports: rows, descCount: imp.descs.length }
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------
function main() {
  const args = process.argv.slice(2)
  const dryRun = args.includes('--dry-run')
  const exePath = args.find((a) => !a.startsWith('--'))
  if (!exePath) {
    console.error('usage: node scripts/patch-win7-exe.cjs <path-to-exe> [--dry-run]')
    process.exit(2)
  }
  console.log('[patch] target: ' + path.resolve(exePath))
  const r = patchExe(exePath, { dryRun })
  if (r.skipped) return
  const v = verify(r.result)
  console.log('[patch] new section : ' + SECTION_NAME + ' @ RVA 0x' + r.newVA.toString(16) + ' (raw 0x' + r.newRaw.toString(16) + ', ' + r.contentLen + ' bytes)')
  console.log('[patch] descriptors : ' + r.descCount + ' (+terminator)')
  console.log('[patch] sections    : ' + v.sections.join(', '))
  const shim = v.imports.filter((s) => /k32shim|uenvshim/i.test(s))
  const ph = v.imports.filter((s) => /GetLastError$/.test(s) || /GetUserProfileDirectoryW$/.test(s))
  console.log('[patch] shim imports(' + shim.length + '): ' + shim.join(', '))
  console.log('[patch] placeholders(' + ph.length + '): ' + ph.join(', '))
  if (shim.length !== TARGETS.length) throw new Error('verification failed: expected ' + TARGETS.length + ' shim imports')
  if (dryRun) {
    console.log('[patch] dry-run: nothing written')
    return
  }
  const backup = exePath + '.orig'
  if (!fs.existsSync(backup)) fs.copyFileSync(exePath, backup)
  fs.writeFileSync(exePath, r.result)
  console.log('[patch] written, backup at ' + path.basename(backup))
}

if (require.main === module) {
  try {
    main()
  } catch (e) {
    console.error('[patch] FAILED: ' + (e && e.message))
    process.exit(1)
  }
}

module.exports = { patchExe, verify, TARGETS }


