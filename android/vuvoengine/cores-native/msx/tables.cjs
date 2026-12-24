// Writes romtypes.h (which cartridge a known ROM comes from) and cbios.h (the free system ROMs of the
// C-BIOS project) out of a blueMSX tree. usage: node tables.cjs <bluemsx tree> <out folder>
// Copyright (C) 2026 GNSOFTECH. GPL-3.0-or-later.
const fs = require('fs'), path = require('path');
const [tree, out] = process.argv.slice(2);
const cpp = fs.readFileSync(path.join(tree, 'Src/Media/MediaDb.cpp'), 'utf8');
const head = fs.readFileSync(path.join(tree, 'Src/Media/MediaDb.h'), 'utf8');
const number = {}, kind = {};
for (const m of head.matchAll(/(\w+)\s*=\s*(\d+),?/g)) number[m[1]] = +m[2];
for (const m of cpp.matchAll(/iequals\(name, "([^"]+)"\)\)\s*return (\w+);/g)) kind[m[1].toLowerCase()] ??= m[2];
const xml = fs.readFileSync(path.join(tree, 'system/bluemsx/Databases/msxromdb.xml'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
const known = new Map();
for (const s of xml.split(/<software>/).slice(1)) {
	if (/<system>\s*(?!msx)/i.test(s)) continue;
	for (const d of s.split(/<dump>/).slice(1)) {
		const m = /<(megarom|rom|sccpluscart)>/.exec(d);
		if (!m) continue;
		let type = m[1] === 'rom' ? 'ROM_PLAIN' : m[1] === 'sccpluscart' ? 'ROM_SCC' : null;
		const t = /<type>([^<]+)</.exec(d)?.[1].trim().toLowerCase(), start = /<start>([^<]+)</.exec(d)?.[1].trim();
		if (m[1] === 'sccpluscart') { if (/<boot>\s*scc\+/i.test(d)) type = 'ROM_SCCPLUS'; }
		else if (t) type = kind[t] ?? null;
		if (type === 'ROM_STANDARD' && m[1] === 'rom') type = {'0x4000':'ROM_0x4000', '0x8000':'ROM_BASIC', '0xC000':'ROM_0xC000'}[start] ?? 'ROM_PLAIN';
		if (!type || !number[type]) continue;
		for (const h of d.matchAll(/<hash[^>]*sha1[^>]*>\s*([0-9a-fA-F]{40})/g)) known.set(h[1].toLowerCase().slice(0, 16), [type, number[type]]);
	}
}
if (known.size < 500) throw new Error('only ' + known.size + ' known ROMs');
fs.writeFileSync(path.join(out, 'romtypes.h'), '/* From blueMSX\'s msxromdb.xml by tables.cjs. First 8 bytes of the SHA-1, RomType. */\n' +
	'static const struct { UInt64 sha1; int type; } romTypes[] = {\n' +
	[...known].sort((a, b) => a[0] < b[0] ? -1 : 1).map(([h, [, n]]) => `{0x${h}ull,${n}}`).join(',\n') + '\n};\n');
const C = (dir, name, as) => {
	const b = fs.readFileSync(path.join(tree, 'system/bluemsx/Machines', dir, name));
	return `static const UInt8 ${as}[${b.length}] = {${[...b].join(',')}};\n`;
};
const notice = fs.readFileSync(path.join(tree, 'system/bluemsx/Machines/MSX2+ - C-BIOS/cbios.txt'), 'utf8').replace(/\r/g, '').replace(/\*\//g, '* /');
fs.writeFileSync(path.join(out, 'cbios.h'), '/* C-BIOS, the free system ROMs, with their own text:\n\n' + notice + '*/\n' +
	C('MSX2+ - C-BIOS', 'cbios_main_msx2+.rom', 'cbios_main_msx2p') + C('MSX2+ - C-BIOS', 'cbios_logo_msx2+.rom', 'cbios_logo_msx2p') +
	C('MSX2 - C-BIOS', 'cbios_main_msx2.rom', 'cbios_main_msx2') + C('MSX2 - C-BIOS', 'cbios_logo_msx2.rom', 'cbios_logo_msx2') +
	C('MSX - C-BIOS', 'cbios_main_msx1.rom', 'cbios_main_msx1') + C('MSX - C-BIOS', 'cbios_logo_msx1.rom', 'cbios_logo_msx1') +
	C('MSX2+ - C-BIOS', 'cbios_sub.rom', 'cbios_sub') + C('MSX2+ - C-BIOS', 'cbios_music.rom', 'cbios_music'));
console.log('known ROMs', known.size, Object.entries([...known.values()].reduce((a, [t]) => (a[t] = (a[t] || 0) + 1, a), {})).sort((a, b) => b[1] - a[1]).map(x => x.join(' ')).join(', '));
