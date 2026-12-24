// Apply to a private archive of AppleWin b218caa6, before configuring CMake.
const fs=require("fs"),path=require("path"),root=process.argv[2],base='source/frontends/libretro/';
function patch(name,a,b){
 const f=path.join(root,name),s=fs.readFileSync(f,'latin1').replace(/\r\n/g,'\n');
 if(!s.includes(a))throw Error(name+' missing '+a);
 fs.writeFileSync(f,s.replace(a,b),'latin1')
}
const edit=(f,...p)=>patch(base+f,...p);
fs.copyFileSync(path.join(__dirname,'AppleClock.h'),path.join(root,'source/AppleClock.h'));
const sp=path.join(root,'spng/CMakeLists.txt');
if(!fs.readFileSync(sp,'utf8').includes('PRIVATE zlib2'))fs.appendFileSync(sp,'\ntarget_link_libraries(spng PRIVATE zlib2)\n');
patch('source/Disk.cpp','BYTE __stdcall Disk2InterfaceCard::IORead','unsigned vuvoDiskReads = 0;\nBYTE __stdcall Disk2InterfaceCard::IORead');
patch('source/Disk.cpp','bool isWOZ = ImageIsWOZ(pImage);\n\n\tif (isWOZ && pCard->m_seqFunc.function == dataShiftWrite)',`bool isWOZ = ImageIsWOZ(pImage);
    if ((addr & 15)==12 && pImage && pCard->m_floppyMotorOn && !pCard->m_seqFunc.writeMode) ++vuvoDiskReads;

    if (isWOZ && pCard->m_seqFunc.function == dataShiftWrite)`);
// No ROM of Apple or another maker goes into the DLL. The player's own files are read from
// <system directory>/applewin; what is not there is empty, and Engine.cpp does not choose that machine.
{
 const list=path.join(root,'resource/CMakeLists.txt'),t=fs.readFileSync(list,'utf8').replace(/\r\n/g,'\n');
 const own=/IDR_HDDRVR_FW|IDR_HDDRVR_V2_FW|IDR_HDC_SMARTPORT_FW/;  // AppleWin's own, sources in firmware/
 const a=t.indexOf('add_resources(source_files apple2roms\n'),b=t.indexOf('\n  )',a);
 if(a<0||b<0)throw Error('resource list');
 const kept=t.slice(a,b).split('\n').slice(1).filter(l=>own.test(l));
 if(kept.length!==3)throw Error('resource names');
 fs.writeFileSync(list,t.slice(0,a)+'add_resources(source_files apple2roms\n'+kept.join('\n')+t.slice(b));
}
edit('retroframe.h','#include <vector>','#include <map>\n#include <vector>');
edit('retroframe.h','        int FrameMessageBox(',`        BYTE *GetResource(WORD id, LPCSTR type, uint32_t size) override;
        void GetBitmap(WORD id, LONG size, LPVOID bits) override;
        int FrameMessageBox(`);
edit('retroframe.h','    private:\n        const size_t myLinePeriod;',`    private:
        std::map<WORD, std::vector<uint8_t>> myRoms;
        const size_t myLinePeriod;`);
edit('retroframe.cpp','#include "Memory.h"\n',`#include "Memory.h"
#include "../resource/resource.h"

#include <filesystem>
#include <fstream>
#include <iterator>
`);
edit('retroframe.cpp','    void RetroFrame::VideoPresentScreen()',`    BYTE *RetroFrame::GetResource(WORD id, LPCSTR type, uint32_t size)
    {
        static const struct
        {
            WORD id;
            const char *name;
        } roms[] = {{IDR_APPLE2_ROM, "ii"}, {IDR_APPLE2_PLUS_ROM, "plus"}, {IDR_APPLE2E_ROM, "iie"},
            {IDR_APPLE2E_ENHANCED_ROM, "enhanced"}, {IDR_APPLE2_VIDEO_ROM, "letters2"},
            {IDR_APPLE2E_ENHANCED_VIDEO_ROM, "lettersE"}, {IDR_DISK2_16SECTOR_FW, "drive"}, {IDR_DISK2_13SECTOR_FW, "drive13"}};
        if (id == IDR_HDDRVR_FW || id == IDR_HDDRVR_V2_FW || id == IDR_HDC_SMARTPORT_FW)
            return GNUFrame::GetResource(id, type, size);
        auto &data = myRoms[id];
        if (data.size() == size)
            return data.data();
        data.assign(size, 0);
        const char *folder = nullptr;
        for (const auto &rom : roms)
        {
            if (rom.id != id || !environ_cb(RETRO_ENVIRONMENT_GET_SYSTEM_DIRECTORY, &folder) || !folder)
                continue;
            std::ifstream file(std::filesystem::path(folder) / "applewin" / (std::string(rom.name) + ".rom"), std::ios::binary);
            std::vector<uint8_t> own{std::istreambuf_iterator<char>(file), std::istreambuf_iterator<char>()};
            if (own.size() == size)
                data = std::move(own);
        }
        return data.data();
    }

    // Letters of machines that are not offered.
    void RetroFrame::GetBitmap(WORD, LONG size, LPVOID bits)
    {
        memset(bits, 0, size);
    }

    void RetroFrame::VideoPresentScreen()`);
// A printer and a serial card need such firmware too, so their slots stay empty.
edit('retroregistry.cpp','"slot3",\n                "Card in Slot 3",',`"slot1", "Card in Slot 1", CATEGORY_SYSTEM, {{"Empty", CT_Empty}}, "Empty"
            }, "Configuration\\\\Slot 1", REGVALUE_CARD_TYPE
        },
        {
            {
                "slot2", "Card in Slot 2", CATEGORY_SYSTEM, {{"Empty", CT_Empty}}, "Empty"
            }, "Configuration\\\\Slot 2", REGVALUE_CARD_TYPE
        },
        {
            {
                "slot3",
                "Card in Slot 3",`);
edit('retroregistry.cpp','"floppy_multidrive",',`"fast_read", "Fast Disk Reads", CATEGORY_DISK_CONTROL, {{"enabled",1},{"disabled",0}}, "enabled"
            }, REG_RA2, "Fast read"
        },
        {
            {
                "cpu_speed", "CPU Speed", CATEGORY_SYSTEM, {{"1x",10},{"1.5x",15},{"2x",20},{"4x",40}}, "1x"
            }, REG_RA2, "CPU clock"
        },
        {
            {
                "floppy_multidrive",`);
edit('game.cpp','#include "Registry.h"','#include "Registry.h"\n#include "AppleClock.h"');
edit('game.cpp','myFrame->Begin();','myFrame->Begin();\n        vuvoDiskReads = 0;');
edit('game.cpp','myFrame->LoadSnapshot();','myFrame->LoadSnapshot();\n        vuvoDiskReads = 0;');
edit('game.cpp','myFrame->ExecuteOneFrame(ourFrameTime);',`auto disk = dynamic_cast<Disk2InterfaceCard*>(GetCardMgr().GetObj(SLOT6));
        auto step = [this] { myFrame->ExecuteOneFrame(ourFrameTime * g_dwSpeed / 10); };
        muteRead = vuvo::tickDisk(disk, fastRead, cpuClock, step);
        step();`);
edit('game.cpp','myMouseSpeed = getMouseSpeed();',`myMouseSpeed = getMouseSpeed();
        RegLoadValue("ra2", "Fast read", true, &fastRead);
        RegLoadValue("ra2", "CPU clock", true, &cpuClock);`);
edit('game.h','    private:',`    private:
        uint32_t fastRead = 1, cpuClock = 10;
        bool muteRead = false;`);
edit('game.cpp','channels, myAudioBuffer);','channels, myAudioBuffer, muteRead);');
for(let f of ['rdirectsound.h','rdirectsound.cpp'])edit(f,'std::vector<int16_t> &buffer)','std::vector<int16_t> &buffer, bool muted)');
edit('rdirectsound.cpp','ra2::audio_batch_cb(buffer.data(), maxFramesRead);','if (muted) std::fill(buffer.begin(),buffer.end(),0);\n        ra2::audio_batch_cb(buffer.data(), maxFramesRead);');
patch("source/frontends/common2/CMakeLists.txt","file(RELATIVE_PATH ROOT_PATH ${CMAKE_BINARY_DIR} ${CMAKE_SOURCE_DIR})",'set(ROOT_PATH "./")');

// Refresh the stopped machine without executing a CPU cycle or polling input.
edit('libretro.cpp','void retro_run(void)',`#ifdef _WIN32
extern "C" __declspec(dllexport) void vuvo_refresh_video()
{
    if (!ourGame) return;
    ourGame->updateVariables();
    GetFrame().VideoRedrawScreen();
    GetFrame().VideoPresentScreen();
}
#endif

void retro_run(void)`);

// Libretro asks for size and data in succession. Keep both snapshots in
// memory instead of opening, writing, rereading and unlinking two YAML files.
// The on-disk state and the loader still use AppleWin YAML.
const h='source/YamlHelper.h',c='source/YamlHelper.cpp';
patch(h,'class YamlSaveHelper\n{',`extern thread_local std::string* vuvoYaml;
class YamlSaveHelper
{
    void emit(const char* buf, size_t len){
        if(vuvoYaml)vuvoYaml->append(buf,len);
        else fwrite(buf,1,len,m_hFile);
    }
    void emitv(const char* fmt,va_list args){
        if(!vuvoYaml){vfprintf(m_hFile,fmt,args);return;}
        va_list copy;va_copy(copy,args);
        int n=vsnprintf(nullptr,0,fmt,copy);va_end(copy);
        if(n<0)throw std::runtime_error("format");
        auto at=vuvoYaml->size();vuvoYaml->resize(at+n+1);
        vsnprintf(&(*vuvoYaml)[at],n+1,fmt,args);
        vuvoYaml->resize(at+n);
    }
    void emitf(const char* fmt,...){
        va_list args;va_start(args,fmt);emitv(fmt,args);va_end(args);
    }`);
patch(h,'fwrite(yamlSaveHelper.m_szIndent, 1, yamlSaveHelper.m_indent, yamlSaveHelper.m_hFile);','yamlSaveHelper.emit(yamlSaveHelper.m_szIndent,yamlSaveHelper.m_indent);');
patch(h,'vfprintf(yamlSaveHelper.m_hFile, format, vl);','yamlSaveHelper.emitv(format, vl);');
patch(c,'YamlSaveHelper::YamlSaveHelper(', 'thread_local std::string* vuvoYaml=nullptr;\nYamlSaveHelper::YamlSaveHelper(');
patch(c,'m_hFile = fopen(pathname.c_str(), "wt");','if(!vuvoYaml)m_hFile = fopen(pathname.c_str(), "wt");');
patch(c,'if (m_hFile == NULL)\n\t\tthrow std::runtime_error("Save error");','if (!vuvoYaml && m_hFile == NULL)\n\t\tthrow std::runtime_error("Save error");');
patch(c,'fwrite(m_szIndent, 1, m_indent, m_hFile);','emit(m_szIndent,m_indent);');
patch(c,'vfprintf(m_hFile, format, vl);','emitv(format,vl);');
patch(c,'fwrite(pLine, 1, lineSize-1, m_hFile);','emit(pLine,lineSize-1);');
for(let n=0;n<5;n++)patch(c,'fprintf(m_hFile, ','emitf(');
const ser=base+'serialisation.cpp',text=fs.readFileSync(path.join(root,ser),'latin1').replace(/\r\n/g,'\n');
patch(ser,'namespace\n{',`extern thread_local std::string* vuvoYaml;
namespace
{
    std::string snapshotText(){
        struct Target {
            std::string out;
            Target(){out.reserve(400000);vuvoYaml=&out;}
            ~Target(){vuvoYaml=nullptr;}
        } temp;
        Snapshot_SaveState();
        if(temp.out.empty())throw std::runtime_error("empty snapshot");
        temp.out+="...\\n";
        return std::move(temp.out);
    }`);
const body=text.slice(text.indexOf('        AutoFile autoFile(fallbackFolder);'),text.indexOf('        // we add a buffer'));
patch(ser,body,'        const size_t end=snapshotText().size();\n');
patch(ser,body.trimEnd(),'        const auto yaml=snapshotText();\n        const size_t end=yaml.size();');
patch(ser,'ifs.seekg(0, std::ios::beg);\n        ifs.read(begin, endPtr - begin);','memcpy(begin,yaml.data(),end);');

// The library hands over a new folder for each game started, and takes it away afterwards. So every disk is used
// from its copy in the game's save folder: what a game writes stays, and a state finds its disks again there.
edit('diskcontrol.cpp','mySaveFolder / uniqueCopyName(path)','mySaveFolder / std::filesystem::path(path).filename()');
edit('diskcontrol.cpp','        // insert the first image by default\n',`        for (const auto &image : myImages)
        {
            std::filesystem::path copy;
            bool created;
            if (!image.writeProtected && !image.isSaveDisk)
                copyToSaveFolder(image.path, copy, created);
        }

        // insert the first image by default
`);
// The disks of a state are the ones of now, under the names of an earlier start.
edit('diskcontrol.cpp','        myImages.clear();\n        myImages.resize(numberOfImages);\n\n        for (DiskInfo &image : myImages)',`        std::vector<DiskInfo> saved(numberOfImages);

        for (DiskInfo &image : saved)`);
edit('diskcontrol.cpp',`            image.isSaveDisk = buffer.get<const bool>();
        }
`,`            image.isSaveDisk = buffer.get<const bool>();
        }
        if (myImages.size() < saved.size())
            myImages = std::move(saved);
`);
// Whatever folder a state names, its disks are the ones in the save folder of now.
edit('diskcontrol.cpp','        readString(buffer, myCurrentDiskFolder);',`        std::string folder;
        readString(buffer, folder);
        if (myCurrentDiskFolder.empty())
            myCurrentDiskFolder = folder;`);
patch('source/Disk.cpp','	std::string filename = simpleFilename;\n','	std::string filename = simpleFilename.substr(simpleFilename.find_last_of("/\\\\") + 1);\n');
// The start program of the disk controller for 13 sectors to a track: chosen before the machine is switched on, which is
// before its disk comes here.
edit('retroregistry.cpp','            "Configuration\\\\Slot 5",\n            REGVALUE_CARD_TYPE, // reset required\n        },\n',`            "Configuration\\\\Slot 5",
            REGVALUE_CARD_TYPE, // reset required
        },
        {
            {
                "drive_start",
                "Start of the Disk Drive",
                CATEGORY_SYSTEM,
                {
                    {"16 sectors", 0},
                    {"13 sectors", 1},
                },
            },
            "Configuration\\\\Slot 6",
            REGVALUE_DISKII_13_SECTOR_FIRMWARE, // reset required
        },
`);
