// Run from an empty build directory in an x64 VS developer prompt:
// node bluemsx.cjs path/to/blueMSX-libretro && cl @core.rsp
// GPL-2.0 source at https://github.com/libretro/blueMSX-libretro
// Revision 75de53a3c851e1e951f09add6b59314cdf06b46b. No change to the Android tree.
const fs=require("fs"),path=require("path");
const root=path.resolve(process.argv[2]).replaceAll('\\','/'),make=fs.readFileSync(root+"/Makefile.common","utf8").split('ifeq ($(HAVE_WIN32')[0].replace(/\\\r?\n/g,' ').replaceAll('$(CORE_DIR)',root).replaceAll('$(LIBRETRO_COMM_DIR)',root+'/libretro-common').replaceAll('$(DEPS_DIR)',root+'/deps');
const args=name=>[...make.matchAll(new RegExp('^'+name+'\\s*[:+]=(.+)$','gm'))].map(m=>m[1].trim()).join(' ').split(/\s+/);
const files=args('SOURCES_C(?:XX)?');
const inc=args("INCFLAGS").map(i=>i.slice(2)).filter(i=>!i.endsWith('msvc'));
for(let f of files)if(!fs.existsSync(f))throw Error(f);

const mixer=files.find(f=>f.endsWith('/AudioMixer.c'));
const original=fs.readFileSync(mixer,'utf8');
const code=original.replace("void mixerSync(Mixer* mixer)",`// Retain relative FM, PSG and SCC gain before the final conversion to PCM.
// Linear with 2.5 dB of headroom up to 30k input, then approach 31k smoothly.
static Int32 outputSample(Int64 sum)
{
    Int64 x = sum * 3 / 16384;
    Int64 level = x < 0 ? -x : x;
    if (level <= 22500) return (Int32)x;
    level -= 22500;
    level = 22500 + (8500 * level) / (8500 + level);
    return (Int32)(x < 0 ? -level : level);
}

void mixerSync(Mixer* mixer)`).replace(/Int32 (left|right) = 0;/g,'Int64 $1 = 0;')
.replace(/(left|right) +\/= 4096;/g,'$1 = outputSample($1);');
if((code.match(/= outputSample\(/g)||[]).length!==3)throw Error('mixer source');
fs.writeFileSync('AudioMixer.c',code);
files[files.indexOf(mixer)]='AudioMixer.c';
// boardRun destroys the board on failure. Never call retro_run on it.
const entry=files.find(f=>f.endsWith('/libretro.c'));
const src=fs.readFileSync(entry,'utf8').replace(/\r\n/g,'\n');
let checked=src.replace(/emulatorStart\(NULL\);\s+return true;/,'emulatorStart(NULL);\n   return emulatorGetState() != EMU_STOPPED;');
if(src===checked)throw Error('emulator start');
const swap=(text,from,to)=>{if(text.split(from).length!==2)throw Error('source: '+from);return text.replace(from,()=>to)};
// Games of more than ten disks, a disk to save on and the player's own disks.
checked=swap(checked,'char disk_paths[10][PATH_MAX];','char disk_paths[64][PATH_MAX];');
checked=swap(checked,'if (disk_images >= 10)','if (disk_images >= 64)');
checked=swap(checked,'for (i = 0; i < disk_images; i++)\n            {\n               strncpy(properties->media.disks[i]','for (i = 0; i < disk_images && i < PROP_MAX_DISKS; i++)\n            {\n               strncpy(properties->media.disks[i]');
// CTRL while the computer starts, 40 columns and the name of the program: start.h, shared with the Android engine.
fs.copyFileSync(path.join(__dirname,'../../android/vuvoengine/cores-native/msx/start.h'),'start.h');
checked=swap(checked,'#include "ziphelper.c"','#include "start.h"\n#include "ziphelper.c"');
checked=swap(checked,'emulatorStart(NULL);\n   return emulatorGetState() != EMU_STOPPED;',`emulatorStart(NULL);
   if (emulatorGetState() == EMU_STOPPED) return false;
   memset(&start, 0, sizeof(start));
   if (disk_images && diskPresent(0)) startLook(firstDisk, getenv("VUVO_TWO_DRIVES") != NULL);
   startPower();
   vuvo_disk_forget();
   return true;`);
checked=swap(checked,'bool retro_load_game(const struct retro_game_info *info)',`void vuvo_disk_forget(void);
void vuvo_disk_read(void) { startRead(); }
static int firstDisk(int sector, UInt8* to) { return diskRead(0, to, sector) == DSKE_OK; }

bool retro_load_game(const struct retro_game_info *info)`);
checked=swap(checked,'void retro_reset(void)\n{\n   int first_free_slot = 0;\n   actionEmuResetSoft();','void retro_reset(void)\n{\n   int first_free_slot = 0;\n   actionEmuResetSoft();\n   startPower();');
checked=swap(checked,'   boardInfo.loadState();\n   boardOnLoadState();','   boardInfo.loadState();\n   boardOnLoadState();\n   startDone();');
checked=swap(checked,'boardInfo.run(boardInfo.cpuRef);',`{
      static int held;
      int hold;
      if (startAgain()) { actionEmuResetSoft(); startPower(); }
      hold = startTick(((R800*)boardInfo.cpuRef)->regs.PC.W);
      if (hold || held) eventMap[EC_CTRL] = hold;
      held = hold;
   }
   boardInfo.run(boardInfo.cpuRef);`);
fs.writeFileSync('libretro.c',checked);
files[files.indexOf(entry)]='libretro.c';
// A game that wants its next disk looks at a few sectors of the one that is in, does not find what it
// expects and asks for the disk; at a key (or by itself) it looks at the same sectors again. The host asks
// once a picture and puts in the next disk. The same rule as the drive of the Android engine (disks.c).
const drive=files.find(f=>f.endsWith('/IoDevice/Disk.c'));
let disk=fs.readFileSync(drive,'utf8').replace(/\r\n/g,'\n');
disk=swap(disk,'DSKE diskRead(int driveId, UInt8* buffer, int sector)\n{\n    if (!diskPresent(driveId))\n        return DSKE_NO_DATA;\n',`enum { FEW = 12, REST = 20 };
static struct { int sector[FEW]; int count; } look, before;
static int rest, wrote;
void vuvo_disk_read(void);
static void looked(int driveId, int s)
{
    if (driveId) return;
    vuvo_disk_read();
    if (look.count < FEW) look.sector[look.count] = s;
    look.count++;
    rest = 0;
}
/* 0 = nothing new, 1 = the game read on, 2 = it looked at the same few sectors again */
__declspec(dllexport) int vuvo_disk_look(void)
{
    int again, more;
    if (wrote) wrote--;
    if (!look.count || ++rest < REST) return 0;
    again = look.count <= FEW && look.count == before.count && !memcmp(look.sector, before.sector, look.count * sizeof(int));
    more = look.count > FEW;
    before = look;
    look.count = rest = 0;
    if (again && !wrote) { before.count = 0; return 2; }
    return more ? 1 : 0;
}
__declspec(dllexport) void vuvo_disk_forget(void) { look.count = before.count = rest = wrote = 0; }

DSKE diskRead(int driveId, UInt8* buffer, int sector)
{
    if (!diskPresent(driveId))
        return DSKE_NO_DATA;
    looked(driveId, sector);
`);
disk=swap(disk,'    offset = diskGetSectorOffset(driveId, sector, side, track, density);\n    secSize = diskGetSectorSize(driveId, side, track, density);\n\n    if (sectorSize != NULL) {','    offset = diskGetSectorOffset(driveId, sector, side, track, density);\n    secSize = diskGetSectorSize(driveId, side, track, density);\n    looked(driveId, offset / (secSize ? secSize : 512));\n\n    if (sectorSize != NULL) {');
{
 const before=disk;
 disk=disk.replace(/(UInt8 diskWrite(?:Sector)?\(int driveId, UInt8 \*buffer[^)]*\)\n\{\n)((?:    [^\n]*;\n)*)/g,(m,head,declared)=>head+declared+'    if (!driveId) wrote = 300;\n');
 if(disk.split('wrote = 300').length!==3||disk===before)throw Error('disk writes');
}
fs.writeFileSync('Disk.c',disk);
files[files.indexOf(drive)]='Disk.c';
const defs=args("COREDEFINES").concat(["-D_CRT_SECURE_NO_WARNINGS","-DHAVE_STDINT_H",'-DGIT_VERSION=\\"75de53a-vuvo\\"']).join(" ");
const flags='/nologo /w /O2 /MT /utf-8 /MP4 /EHsc '+defs+' '+inc.map(v=>'/I'+v).join(' ');
const all=files.map(f=>path.basename(f).toLowerCase().replace(/\.cpp$/,'.c'));if(new Set(all).size!==all.length)throw Error('duplicate object')
fs.mkdirSync('obj',{recursive:true});
fs.writeFileSync('core.rsp',flags+' /LD /Foobj/ '+files.join('\n')+'\n/link /OUT:bluemsx_libretro.dll user32.lib winmm.lib shell32.lib advapi32.lib\n');

// MSX2 fallback, optional third argument: packaged Engine/System directory.
if(process.argv[3]){
 const ini=path.join(process.argv[3],'Machines/MSX2/config.ini');
 const s=fs.readFileSync(ini,'utf8');
 if(!s.includes(' 2 2 78 "'))fs.appendFileSync(ini,(s.endsWith('\n')?'':'\r\n')+'3 1 2 2 78 "Machines/MSX2+ - C-BIOS/cbios_music.rom" ""\r\n');
}
