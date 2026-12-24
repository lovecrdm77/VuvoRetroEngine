// Copyright (c) 2012- PPSSPP Project.
// This program is free software: you can redistribute it and/or modify it
// under the terms of the GNU GPL, version 3 or any later version.
// This program comes without any warranty. See COPYING.
#define NOMINMAX
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <sstream>
#include <dwmapi.h>
#pragma comment(lib,"dwmapi.lib")
#include <shobjidl.h>
#pragma comment(lib,"ole32.lib")
#include <mmsystem.h>
#include <xinput.h>
#include <commctrl.h>
#pragma comment(lib,"comctl32.lib")
#include <imm.h>
#pragma comment(lib,"imm32.lib")
#pragma comment(linker,"/manifestdependency:\"type='win32' name='Microsoft.Windows.Common-Controls' version='6.0.0.0' processorArchitecture='*' publicKeyToken='6595b64144ccf1df' language='*'\"")
#include <libretro.h>
#include <cstdio>
#include <cstring>
#include <cstdarg>
#include <atomic>
#include <algorithm>
#include <filesystem>
#include <fstream>
#include <map>
#include <sstream>
#include <cmath>
#include <emmintrin.h>
#include <vector>
#include <string>
#include <chrono>
#include <avrt.h>
#pragma comment(lib,"avrt.lib")
#include <thread>
#include <mutex>
#include <future>
#include <deque>
#include <objidl.h>
#include <gdiplus.h>
#include "PcText.h"
using namespace std;
namespace fs = std::filesystem;
// The library names the folder for what games write. Without it: the folder beside Engine.
static fs::path dataFolder(const fs::path& root){
 auto set=_wgetenv(L"VUVO_DATA");
 return set&&*set?fs::path(set):root.parent_path();
}
using Clock = chrono::steady_clock;
static const map<string, string> cores = {
 {"psp","ppsspp"},{"nds","melonds"},{"psx","pcsx_rearmed"},{"dos","dosbox_pure"},
 {"arcade","mame"},{"gba","mgba"},{"snes","bsnes"},{"nes","nestopia"},{"md","blastem"},
 {"pce","mednafen_pce_fast"},{"gb","mgba"},{"gbc","mgba"},{"sms","gearsystem"},
 {"gg","gearsystem"},{"msx","bluemsx"},{"apple2","applewin"}
};
static bool qa,quit,paused,saveNow,loadNow,full;
static bool fast,muted,automatic;
static int shape,effect=1,slotIndex,hardware[3],pendingHardware[3];
static bool changingHardware,chooseDosProgram;
static unsigned rapidMask=257,beat;
static bool offBeat(unsigned button){return automatic&&(beat&2)&&(rapidMask&(1u<<button));}
static bool exitMenuKey;

static string systemId,base,saves,assets,dll;
static wstring liveMsx;
static bool internalMusic=false,externalMusic=false;
static HWND window;
// Select/Start are never fire buttons. On these two computers X/Y also send Esc/Return.
static unsigned fireMask(){
 if(systemId=="apple2")return 0x101;
 return systemId=="msx"?0x3d01:0x3f03;
}
static int barHeight;
static bool restarting=false,readPrevious=false;
struct RestartText { LPCWSTR title,cancel,message,before,hint; };
static RestartText restartText(){
 return {PCText(L"다시 시작"),PCText(L"취소"),PCText(L"게임을 처음부터 다시 시작합니다. 지금 진행은 '다시 시작 전' 기록으로 남깁니다."),PCText(L"다시 시작 전"),PCText(L"다시 시작(전원 껐다 켜기)")};
}
static RECT normal;
static bool fromLibrary,restoreMax;
static int startMode;
static DWORD libraryPID;
static RECT initial;
static bool windowArgs(int& argc,wchar_t** argv){
 if(argc<16||wstring(argv[argc-12])!=L"--window")return true;
 int a[11]{};
 for(int i=0;i<11;i++){
  wchar_t* end=nullptr;auto p=argv[argc-11+i];long n=wcstol(p,&end,10);
  if(end==p||*end||n<=-10000000||n>=10000000)return false;
  a[i]=int(n);
 }
 if(a[2]<1||a[3]<1||a[7]<1||a[8]<1||a[4]<0||a[4]>2||a[10]<=0)return false;
 initial={a[0],a[1],a[0]+a[2],a[1]+a[3]};
 normal={a[5],a[6],a[5]+a[7],a[6]+a[8]};
 startMode=a[4];restoreMax=a[9]!=0;libraryPID=DWORD(a[10]);
 fromLibrary=true;argc-=12;return true;
}
static void markFull(){
 if(full)SetPropW(window,L"VuvoRetro.Game.Full",HANDLE(1));
 else RemovePropW(window,L"VuvoRetro.Game.Full");
 // Told beforehand, Windows does not put the taskbar over the window for a moment.
 static ITaskbarList2* bar=nullptr;static bool asked=false;
 if(full&&!asked){
  asked=true;CoInitializeEx(nullptr,COINIT_APARTMENTTHREADED);
  if(FAILED(CoCreateInstance(CLSID_TaskbarList,nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(&bar))))bar=nullptr;
 }
 if(bar)bar->MarkFullscreenWindow(window,full);
}
static void reveal(){
 if(!window||IsWindowVisible(window))return;
 markFull();
 // It takes the place of the library's window: seen only when it is painted, and without an opening animation.
 BOOL still=TRUE;DwmSetWindowAttribute(window,DWMWA_TRANSITIONS_FORCEDISABLED,&still,sizeof(still));
 DwmSetWindowAttribute(window,DWMWA_CLOAK,&still,sizeof(still));
 ShowWindow(window,startMode==1?SW_MAXIMIZE:SW_SHOW);
 RedrawWindow(window,nullptr,nullptr,RDW_INVALIDATE|RDW_ALLCHILDREN|RDW_UPDATENOW);
 GdiFlush();DwmFlush();
 still=FALSE;DwmSetWindowAttribute(window,DWMWA_CLOAK,&still,sizeof(still));DwmFlush();
 DwmSetWindowAttribute(window,DWMWA_TRANSITIONS_FORCEDISABLED,&still,sizeof(still));
 SetPropW(window,L"VuvoRetro.Game.Ready",HANDLE(1));
}
// again: the library starts this game anew at once, so it does not bring its list back.
static void returnToLibrary(bool again){
 if(!window||!fromLibrary||!IsWindowVisible(window))return;
 AllowSetForegroundWindow(libraryPID);
 SetPropW(window,L"VuvoRetro.Game.Return",HANDLE(INT_PTR(again?2:1)));
 // A dead library cannot block the game, its saves or its shutdown.
 for(int i=0;i<100&&GetPropW(window,L"VuvoRetro.Game.Return");i++)Sleep(10);
}
static unsigned width,height,frames,changes,audioBlocks,peak,underruns;

static int rotation;
static float aspect;
static int16_t keys[RETROK_LAST];
static retro_keyboard_callback keyboard{};
static retro_game_geometry geometry{};
static bool arcade(){return systemId=="arcade";}
// A function of the game's engine. Some machines of MAME come back from their recompiled code with registers
// changed that Windows programs count on. The clock of the game loop is kept in them, and the game stood still.
extern "C" void KeepRegisters(void (*call)(void*),void* data);
template<class F> struct Kept;
template<class R,class... A> struct Kept<R(*)(A...)>{
 R(*f)(A...);
 template<class C> static void call(C& all){KeepRegisters([](void* p){(*static_cast<C*>(p))();},&all);}
 R operator()(A... a)const{
  if constexpr(is_void_v<R>){auto all=[&]{f(a...);};call(all);}
  else{R out{};auto all=[&]{out=f(a...);};call(all);return out;}
 }
};
static bool guestEsc(){return systemId=="msx"||systemId=="apple2"||systemId=="dos";}
// Local, per-launch shared memory. Only the game thread advances the pulse.
// Slots (32-bit): parent PID, pulse, first frame, close requested, writes, debugger.
struct GameLife {
 HANDLE mapping=nullptr,parent=nullptr;
 LONG* slots=nullptr;
 atomic<bool> finished{false},ownerGone{false};
 atomic<ULONGLONG> closing{0},last{0};
 atomic<HWND> target{nullptr},back{nullptr};
 thread guard;
 static ULONGLONG now(){ULONGLONG t=0;QueryUnbiasedInterruptTime(&t);return t/10000;}
 void pulse(bool visible=false){
  auto t=now();if(t-last.load()<250&&!visible)return;
  if(visible&&slots)InterlockedExchange(slots+2,1);
  if(t-last.load()>=250){last=t;if(slots)InterlockedIncrement(slots+1);}
 }
 void closingNow(){ULONGLONG zero=0;closing.compare_exchange_strong(zero,now());}
 void cancel(){closing=0;if(slots&&!ownerGone)InterlockedExchange(slots+3,0);}
 bool closeRequested(){return ownerGone||(slots&&InterlockedCompareExchange(slots+3,0,0));}
 void start(){
  auto name=_wgetenv(L"VUVO_LIFE");
  if(!name||wcsncmp(name,L"Local\\VuvoRetro-",16))return;
  mapping=OpenFileMappingW(FILE_MAP_ALL_ACCESS,FALSE,name);
  if(!mapping)return;
  slots=(LONG*)MapViewOfFile(mapping,FILE_MAP_ALL_ACCESS,0,0,32);
  if(!slots)return;
  parent=OpenProcess(SYNCHRONIZE,FALSE,DWORD(slots[0]));
  last=now();
  guard=thread([this]{
   ULONGLONG esc=0;bool mouse=false;
   while(!finished){
    Sleep(32);
    bool debugging=IsDebuggerPresent()!=0;
    InterlockedExchange(slots+5,debugging);
    if(!parent||WaitForSingleObject(parent,0)==WAIT_OBJECT_0)ownerGone=true;
    if(closeRequested())closingNow();
    auto t=now(),beat=last.load();auto h=target.load();
    // A blocked retro_run cannot dispatch WM_CLOSE or the toolbar click.
    // Check exit gestures only for this foreground window and a stale loop.
    if(h&&GetForegroundWindow()==h&&t>beat+500&&!debugging){
     bool held=GetAsyncKeyState(VK_ESCAPE)&0x8000;
     if(!held)esc=0;else if(!esc)esc=t;
     if((esc&&(!guestEsc()||t-esc>=1000))||
        ((GetAsyncKeyState(VK_MENU)&GetAsyncKeyState(VK_F4)&0x8000)!=0))closingNow();
     bool down=(GetAsyncKeyState(VK_LBUTTON)&0x8000)!=0;
     if(down&&!mouse){
      POINT p;RECT r;auto button=back.load();
      if(GetCursorPos(&p)&&((button&&IsWindowVisible(button)&&GetWindowRect(button,&r)&&PtInRect(&r,p))||
        ((GetWindowLongPtrW(h,GWL_STYLE)&WS_CAPTION)&&GetWindowRect(h,&r)&&
         p.x>r.right-GetSystemMetrics(SM_CXSIZE)&&p.x<r.right&&p.y>=r.top&&p.y<r.top+GetSystemMetrics(SM_CYCAPTION))))closingNow();
     }
     mouse=down;
    }else{mouse=false;esc=0;}
    auto since=closing.load();
    if(since&&!debugging&&t>=since+3000&&
       (!InterlockedCompareExchange(slots+4,0,0)||t>=since+8000))
     TerminateProcess(GetCurrentProcess(),52);
   }
  });
 }
 ~GameLife(){
  finished=true;if(guard.joinable())guard.join();
  if(slots)UnmapViewOfFile(slots);
  if(mapping)CloseHandle(mapping);if(parent)CloseHandle(parent);
 }
};
static GameLife life;
struct SaveActivity {
 SaveActivity(){if(life.slots)InterlockedIncrement(life.slots+4);}
 ~SaveActivity(){if(life.slots)InterlockedDecrement(life.slots+4);}
};
static bool redraw; // the picture of a game that stands still is wanted again
static void updateGeometry(){
 // MAME 0.289 supplies the final aspect even when video frames still need rotation.
 float a=geometry.aspect_ratio;
 bool reported=a>.01f&&a<100;
 if(!reported)a=geometry.base_height?float(geometry.base_width)/geometry.base_height:0;
 if(systemId=="apple2"||systemId=="msx"||systemId=="dos")a=4.f/3;
 if(rotation%2&&a>0&&!(arcade()&&reported))a=1/a;
 if(a!=aspect&&window)InvalidateRect(window,nullptr,TRUE);
 aspect=a;
}
static RECT viewport(RECT r){
 float ratio=shape==1?4.f/3:shape==2?16.f/9:shape==3&&height?float(width)/height:aspect>0?aspect:height?float(width)/height:1;
 int w=max(1L,r.right),h=max(1L,r.bottom-barHeight);
 if(w>h*ratio)w=max(1,int(h*ratio+.5f));else h=max(1,int(w/ratio+.5f));
 int x=(r.right-w)/2,y=barHeight+(r.bottom-barHeight-h)/2;
 return {x,y,x+w,y+h};
}
#include "Controls.h"
static unsigned dualShock=0;
static unsigned secondButtons;
static ULONGLONG escStart;
static bool escConsumed,escRelease,requestExit,forceLeave,exiting;
struct Pulse{
 unsigned queued=0;int left=0,gap=0;
 void add(){if(queued<64)++queued;}
 bool frame(int span){
  if(gap){--gap;return false;}
  if(!left&&queued){--queued;left=span;}
  if(!left)return false;
  if(!--left)gap=3;
  return true;
 }
};
static Pulse credit[4];
static int pulseFrames=7;
static void sendKey(unsigned code,bool down){
 if(code&&code<RETROK_LAST&&bool(keys[code])!=down){
  keys[code]=down;
  if(keyboard.callback)keyboard.callback(down,code,down&&code<128?code:0,arcade()?0:GetKeyState(VK_SHIFT)<0?RETROKMOD_SHIFT:0);
 }
}
static bool held[RETROK_LAST],tap[RETROK_LAST];
static unsigned stick[2]{},previousStick[2]{};
static void arcadeFrame(){
 // MAME's default keyboard mapping bypasses board-specific pad layouts.
 const unsigned digits[]={'5','1','6','2'};
 for(int i=0;i<4;i++){
  int p=i/2;unsigned b=1u<<(2+i%2);
  if(stick[p]&~previousStick[p]&b)credit[i].add();
  sendKey(digits[i],credit[i].frame(pulseFrames));
 }
 for(int i=0;i<2;i++)previousStick[i]=stick[i];
 const unsigned actions[]={RETROK_LCTRL,RETROK_LALT,RETROK_LSHIFT,' ','z','x','r','f','d','g','a','s','q','w',RETROK_UP,RETROK_DOWN,RETROK_LEFT,RETROK_RIGHT};
 const unsigned mapped[]={8,0,9,1,10,11};
 for(int n=0;n<int(size(actions));n++){
  unsigned i=actions[n];
  static const int logical[]={8,0,1,9,10,11,4,5,6,7,8,0,9,1,4,5,6,7};
  bool joystick=stick[n>=6&&n<14]&(1u<<logical[n]);
  sendKey(i,(held[i]||tap[i]||joystick)&&!(n<6&&offBeat(logical[n])));tap[i]=false;
 }
}
namespace keypad{static unsigned held;}
static void clearKeys(bool reset=true){
 keypad::held=0;
 for(unsigned i=1;i<RETROK_LAST;++i){held[i]=tap[i]=false;sendKey(i,false);}
 if(reset)for(auto &c:credit)c={};
 escStart=0;escRelease=false;
}
static retro_pixel_format fmt=RETRO_PIXEL_FORMAT_0RGB1555;

static retro_frame_time_callback frameTime{};
static retro_audio_buffer_status_callback bufferStatus{};
static map<string,string> options;
static retro_disk_control_callback disks{};
static bool optionsChanged,manualInput;
static map<string,string> declared,requested;
static bool validOptions(){
 for(const auto& item:requested){
  auto it=declared.find(item.first);
  if(it==declared.end()||it->second.find("|"+item.second+"|")==string::npos){
   fprintf(stderr,"Unsupported option: %s\n",item.first.c_str());return false;
  }
 }
 return true;
}
// Bits 0..2 palette, 3 scanlines, 4 normal disk, 5..6 CPU clock. Zero is the default.
static void appleOptions(){
 const int v=hardware[2];
 const char* modes[]={"Color (RGB Card/Monitor)","Color (Composite Idealized)","Color TV","Monochrome (White)","Monochrome (Green)","Monochrome (Amber)"};
 const char* clocks[]={"1x","1.5x","2x","4x"};
 options["applewin_video_mode"]=modes[(v&7)%6];
 options["applewin_video_style"]=(v&8)&&effect!=2?"Half Scanlines":"560 x 192";
 options["applewin_fast_read"]=v&16?"disabled":"enabled";
 options["applewin_cpu_speed"]=clocks[(v>>5)&3];
 optionsChanged=true;
}
// The two screens of a Nintendo DS: one above the other, or side by side for a wide window.
static bool sideBySide(){return systemId=="nds"&&hardware[2]==1;}
static void dsLayout(){
 options["melonds_screen_layout"]=sideBySide()?"Left/Right":"Top/Bottom";optionsChanged=redraw=true;
}
static unsigned drive;
static unsigned diskCount(){return disks.get_num_images?disks.get_num_images():0;}
static void chooseDrive(unsigned index){
 if(systemId!="apple2"||index==drive)return;
 drive=index;options["applewin_disk_control_drive"]=drive?"Drive 2":"Drive 1";optionsChanged=true;
}
static int mounted(unsigned d){
 if(!diskCount()||!disks.get_image_index||!disks.get_eject_state)return -1;
 chooseDrive(d);
 return disks.get_eject_state()?-1:int(disks.get_image_index());
}
static bool mountDisk(unsigned d,int index){
 if(!disks.set_eject_state||!disks.set_image_index||index>=int(diskCount())||index<0)return false;
 int previous=mounted(d);
 if(previous==index)return true;
 int other=systemId=="apple2"?mounted(1-d):-1;
 chooseDrive(d);
 auto apply=[&](int n){
  if(!disks.get_eject_state()&&!disks.set_eject_state(true))return false;
  return n<0||(disks.set_image_index(n)&&disks.set_eject_state(false)&&mounted(d)==n);
 };
 bool ok=apply(index);
 if(!ok){
  apply(previous);
  if(other==index&&mounted(1-d)!=other){chooseDrive(1-d);apply(other);}
 }
 chooseDrive(0);return ok;
}
#include "Computers.h"
#include "Firmware.h"
#include "AppleDisk.h"
#include "Cartridges.h"
#include "Marks.h"
static vector<unsigned> pixels;
static void scanlines(vector<unsigned>& rgb,unsigned w,unsigned h){
 for(unsigned y=1;y<h;y+=2)for(unsigned x=0;x<w;x++){
  auto& v=rgb[y*w+x];v=(v>>1&0x7f7f7f)+(v>>2&0x3f3f3f);
 }
}
// The smooth picture is made here. GDI's HALFTONE leaves the way of enlarging to whoever draws at that moment,
// the display driver or the processor, so on some PCs one frame came out smooth and the next one did not.
struct Smoother {
 struct Tap {unsigned at,mix;};
 vector<Tap> across,down;
 vector<__m128i> weights;
 vector<unsigned> line[2],out;
 unsigned w=0,h=0;int W=0,H=0;
 // Which two pixels make a point, and the share (of 256) of the second. The curve keeps the middle of a pixel
 // clean and blends at its edge.
 static vector<Tap> taps(unsigned from,int to){
  vector<Tap> list(to);
  for(int i=0;i<to;i++){
   double p=clamp((i+.5)*from/to-.5,0.,double(from-1));
   unsigned at=min(unsigned(p),from-2);double f=p-at;
   list[i]={at,unsigned(f*f*(3-2*f)*256+.5)};
  }
  return list;
 }
 static bool fits(unsigned w,unsigned h,int W,int H){return w>1&&h>1&&W>=int(w)&&H>=int(h)&&(W>int(w)||H>int(h));}
 const unsigned* draw(const vector<unsigned>& rgb,unsigned nw,unsigned nh,int nW,int nH){
  if(w!=nw||h!=nh||W!=nW||H!=nH){
   w=nw;h=nh;W=nW;H=nH;across=taps(w,W);down=taps(h,H);weights.resize(W);out.resize(size_t(W)*H);
   for(int i=0;i<W;i++){short b=short(across[i].mix),a=short(256-b);weights[i]=_mm_setr_epi16(a,a,a,a,b,b,b,b);}
   for(auto& l:line)l.resize(W);
  }
  const __m128i zero=_mm_setzero_si128(),half=_mm_set1_epi16(128);
  int held[2]={-1,-1};
  auto wide=[&](unsigned y)->const unsigned*{
   auto& l=line[y&1];
   if(held[y&1]!=int(y)){
    held[y&1]=int(y);const unsigned* src=rgb.data()+size_t(y)*w;
    for(int i=0;i<W;i++){
     __m128i m=_mm_mullo_epi16(_mm_unpacklo_epi8(_mm_loadl_epi64((const __m128i*)(src+across[i].at)),zero),weights[i]);
     m=_mm_srli_epi16(_mm_add_epi16(_mm_add_epi16(m,_mm_srli_si128(m,8)),half),8);
     l[i]=unsigned(_mm_cvtsi128_si32(_mm_packus_epi16(m,m)));
    }
   }
   return l.data();
  };
  for(int y=0;y<H;y++){
   const unsigned mix=down[y].mix,*a=wide(down[y].at),*b=mix?wide(down[y].at+1):a;unsigned* to=out.data()+size_t(y)*W;
   if(!mix||mix==256){memcpy(to,mix?b:a,size_t(W)*4);continue;}
   const __m128i wa=_mm_set1_epi16(short(256-mix)),wb=_mm_set1_epi16(short(mix));
   int x=0;
   for(;x+4<=W;x+=4){
    __m128i p=_mm_loadu_si128((const __m128i*)(a+x)),q=_mm_loadu_si128((const __m128i*)(b+x));
    __m128i lo=_mm_add_epi16(_mm_mullo_epi16(_mm_unpacklo_epi8(p,zero),wa),_mm_mullo_epi16(_mm_unpacklo_epi8(q,zero),wb));
    __m128i hi=_mm_add_epi16(_mm_mullo_epi16(_mm_unpackhi_epi8(p,zero),wa),_mm_mullo_epi16(_mm_unpackhi_epi8(q,zero),wb));
    _mm_storeu_si128((__m128i*)(to+x),_mm_packus_epi16(_mm_srli_epi16(_mm_add_epi16(lo,half),8),_mm_srli_epi16(_mm_add_epi16(hi,half),8)));
   }
   for(;x<W;x++){
    unsigned c=0;for(int k=0;k<24;k+=8)c|=(((a[x]>>k&255)*(256-mix)+(b[x]>>k&255)*mix+128)>>8)<<k;
    to[x]=c;
   }
  }
  return out.data();
 }
};
static void (*refreshApple)();
static bool previewing;
static int recordAction;

static unsigned buttons;
static int pointerX,pointerY;
static bool touched;

static vector<int16_t> sound;
static HWAVEOUT device;
// One frame can be pending. Rendering a late frame never holds the emulator lock.
struct FramePacket {
 vector<unsigned> rgb;unsigned w=0,h=0;RECT dest{};bool smooth=false;
};
struct Role {
 HANDLE registration=nullptr;
 void set(bool on,LPCWSTR name){
  if(on&&!registration){
   DWORD index=0;registration=AvSetMmThreadCharacteristicsW(name,&index);
   if(registration)AvSetMmThreadPriority(registration,AVRT_PRIORITY_HIGH);
  }else if(!on&&registration){AvRevertMmThreadCharacteristics(registration);registration=nullptr;}
 }
 ~Role(){set(false,nullptr);}
};
struct Playback {
 Role game;
 HANDLE timer=nullptr,picture=nullptr,ready=nullptr;
 bool period=false,boosted=false;
 atomic<bool> stopping{false},playing{false};
 atomic<unsigned> skipped{0},empty{0},lost{0};
 thread drawThread,soundThread;
 mutex fm,am;
 FramePacket pending;
 deque<vector<int16_t>> packets;
 unsigned sampleRate=0;
 atomic<int> trimPpm{0};
 double depthSum=0;
 unsigned depthCount=0,refills=0;
 Playback(){
  timer=CreateWaitableTimerExW(nullptr,nullptr,CREATE_WAITABLE_TIMER_HIGH_RESOLUTION,TIMER_MODIFY_STATE|SYNCHRONIZE);
  picture=CreateEventW(nullptr,FALSE,FALSE,nullptr);ready=CreateEventW(nullptr,FALSE,FALSE,nullptr);
 }
 void speed(bool on){
  if(boosted==on)return;
  boosted=on;playing=on;
  // All core workers inherit this process priority class, including threads created at startup.
  SetPriorityClass(GetCurrentProcess(),on?HIGH_PRIORITY_CLASS:NORMAL_PRIORITY_CLASS);
  PROCESS_POWER_THROTTLING_STATE p{};
  p.Version=PROCESS_POWER_THROTTLING_CURRENT_VERSION;
  p.ControlMask=on?PROCESS_POWER_THROTTLING_EXECUTION_SPEED:0;
  SetProcessInformation(GetCurrentProcess(),ProcessPowerThrottling,&p,sizeof(p));
  game.set(on,L"Games");
  if(ready)SetEvent(ready);
  if(picture)SetEvent(picture);
 }
 void waitUntil(Clock::time_point target){
  for(;;){
   auto ns=chrono::duration_cast<chrono::nanoseconds>(target-Clock::now()).count();
   if(ns<=0)return;
   if(timer&&ns>160000){
    LARGE_INTEGER due{};due.QuadPart=-((ns-110000)/100);
    if(SetWaitableTimer(timer,&due,0,nullptr,nullptr,FALSE)){
     WaitForSingleObject(timer,INFINITE);continue;
    }
    CloseHandle(timer);timer=nullptr;
   }
   if(!timer){
    if(!period)period=timeBeginPeriod(1)==TIMERR_NOERROR;
    Sleep(ns>1500000?1:0);
   }else YieldProcessor();
  }
 }
 void post(){
  if(!window||!width||!height||!drawThread.joinable()||stopping)return;
  RECT r;GetClientRect(window,&r);if(!r.right||!r.bottom)return;
  unique_lock<mutex> l(fm,try_to_lock);
  if(!l){++skipped;return;}
  if(pending.w)++skipped;
  pending.w=width;pending.h=height;pending.dest=viewport(r);pending.smooth=effect==1;
  pending.rgb=pixels;
  // Keep the paused source pristine. Each preview starts from the same pixels.
  if(effect==2)scanlines(pending.rgb,width,height);
  l.unlock();SetEvent(picture);
 }
 void display(){
  FramePacket local;Smoother smoother;
  while(!stopping){
   WaitForSingleObject(picture,INFINITE);if(stopping)break;
   {lock_guard<mutex> l(fm);if(!pending.w)continue;swap(local,pending);pending.w=0;}
   auto v=local.dest;int w=v.right-v.left,h=v.bottom-v.top;
   HDC dc=GetDC(window);if(!dc){++skipped;continue;}
   BITMAPINFO info{};info.bmiHeader={sizeof(BITMAPINFOHEADER),LONG(local.w),-LONG(local.h),1,32,BI_RGB};
   // On a 4K screen every second point is enough: the plain doubling of it is too fine to see.
   const int part=double(w)*h>3.4e6?2:1,W=(w+part-1)/part,H=(h+part-1)/part;
   const unsigned* bits=local.rgb.data();
   if(local.smooth&&Smoother::fits(local.w,local.h,W,H)){
    bits=smoother.draw(local.rgb,local.w,local.h,W,H);info.bmiHeader.biWidth=local.w=W;info.bmiHeader.biHeight=-H;local.h=H;
   }
   if(int(local.w)==w&&int(local.h)==h)SetDIBitsToDevice(dc,v.left,v.top,w,h,0,0,0,h,bits,&info,DIB_RGB_COLORS);
   else{
    bool less=w<int(local.w)||h<int(local.h);
    SetStretchBltMode(dc,local.smooth&&less?HALFTONE:COLORONCOLOR);if(local.smooth&&less)SetBrushOrgEx(dc,0,0,nullptr);
    StretchDIBits(dc,v.left,v.top,w,h,0,0,local.w,local.h,bits,&info,DIB_RGB_COLORS,SRCCOPY);
   }
   ReleaseDC(window,dc);
  }
 }
 void enqueue(){
  {lock_guard<mutex> l(am);
   if(packets.size()>=10){packets.pop_front();++lost;}
   packets.emplace_back();packets.back().swap(sound);
  }
  SetEvent(ready);
 }
 void stream(){
  Role audio;
  constexpr int N=10;
  vector<int16_t> chunks[N];WAVEHDR wave[N]{};
  unsigned pos=0,inFlight=0;
  double filtered=59;
  auto previousPacket=Clock::now();
  bool started=false,running=false;
  while(!stopping){
   bool on=playing;
   if(on!=running){
    running=on;audio.set(on,L"Pro Audio");
    if(!on){
     waveOutReset(device);started=false;inFlight=0;trimPpm=0;filtered=59;
     lock_guard<mutex> l(am);packets.clear();
    }
   }
   if(running){
    unsigned outstanding=0;
    for(auto& header:wave)if(header.dwFlags&WHDR_INQUEUE)++outstanding;
    if(started&&inFlight&&!outstanding){
     if(qa)fprintf(stderr,"audio gap after %.2f ms, %u blocks\n",chrono::duration<double,milli>(Clock::now()-previousPacket).count(),audioBlocks);
     ++empty;started=false;trimPpm=0;filtered=59;
    }
    inFlight=outstanding;
    bool submitted=false;
    while(inFlight<N&&!stopping){
     auto& header=wave[pos];if(header.dwFlags&WHDR_INQUEUE)break;
     if((header.dwFlags&WHDR_PREPARED)&&waveOutUnprepareHeader(device,&header,sizeof(header)))break;
     {lock_guard<mutex> l(am);
      if(packets.empty())break;
      if(!started){
       size_t queued=0;
       for(const auto& packet:packets)queued+=packet.size()/2;
       if(queued*1000<sampleRate*54&&packets.size()<N)break;
       ++refills;
      }
      chunks[pos].swap(packets.front());packets.pop_front();
     }
     header={};header.lpData=(LPSTR)chunks[pos].data();header.dwBufferLength=DWORD(chunks[pos].size()*2);
     if(waveOutPrepareHeader(device,&header,sizeof(header))||waveOutWrite(device,&header,sizeof(header))){++lost;continue;}
     started=true;submitted=true;++inFlight;++audioBlocks;pos=(pos+1)%N;
    }
    if(submitted){
     previousPacket=Clock::now();
     // The device, not the frame timer, retires headers. Estimate half
     // of the oldest block left; sample once per submission, not per wake.
     double framesLeft=0;
     for(unsigned i=0;i<inFlight;i++)
      framesLeft+=wave[(pos+N-inFlight+i)%N].dwBufferLength*(i?0.25:0.125);
     double ms=framesLeft*1000/sampleRate;
     depthSum+=ms;++depthCount;
     filtered+=(ms-filtered)*0.08;
     // 59 ms just after submitting a frame is about 51 ms on average.
     trimPpm=int(clamp((59-filtered)*420.0,-5000.,5000.));
    }
   }
   WaitForSingleObject(ready,INFINITE);
  }
  waveOutReset(device);
  for(auto& h:wave)if(h.dwFlags&WHDR_PREPARED)waveOutUnprepareHeader(device,&h,sizeof(h));
 }
 void finish(){
  if(stopping.exchange(true))return;
  speed(false);
  if(ready)SetEvent(ready);if(picture)SetEvent(picture);
  if(soundThread.joinable())soundThread.join();
  if(drawThread.joinable())drawThread.join();
  if(device){waveOutClose(device);device=nullptr;}
  if(period)timeEndPeriod(1);
  for(auto h:{ready,picture,timer})if(h)CloseHandle(h);
  underruns=lost;
 }
 ~Playback(){finish();}
};
static Playback* playback;
static vector<int16_t> halfBlock;

static void queueSound() {
 if(sound.empty()||!device){sound.clear();return;}
 if(qa||muted)fill(sound.begin(),sound.end(),0);
 // At twice the emulation rate feed the same number of samples per real second.
 if(fast){size_t i=0;for(size_t j=0;j+3<sound.size();j+=4){
  sound[i++]=int16_t((int(sound[j])+sound[j+2])/2);
  sound[i++]=int16_t((int(sound[j+1])+sound[j+3])/2);
  }sound.resize(i);if(!i)return;
  if(halfBlock.empty()){halfBlock.swap(sound);return;}
  halfBlock.insert(halfBlock.end(),sound.begin(),sound.end());halfBlock.swap(sound);halfBlock.clear();
 }else halfBlock.clear();
 playback->enqueue();
}
static size_t samples(const int16_t* p,size_t n) {
 if(p&&n<1000000){
  for(size_t i=0;i<2*n;++i)peak=max(peak,unsigned(abs(int(p[i]))));
  if(sound.size()<2000000)sound.insert(sound.end(),p,p+2*n);
 }
 return n;
}
#include "Loading.h"
static void sample(int16_t a,int16_t b){int16_t p[]={a,b};samples(p,1);}
static void video(const void* p,unsigned w,unsigned h,size_t stride) {
 if(!p||p==RETRO_HW_FRAME_BUFFER_VALID||!w||!h||w>8192||h>8192)return;
 // AppleWin uses two physical rows per text line even for VS_NONE.
 if(systemId=="apple2"&&h==384&&effect!=2&&!(hardware[2]&8)){h/=2;stride*=2;}
 width=rotation%2?h:w;height=rotation%2?w:h;
 pixels.resize(size_t(width)*height);bool different=false;
 for(unsigned y=0;y<h;y++){
  auto line=(const unsigned char*)p+y*stride;
  for(unsigned x=0;x<w;x++){
   unsigned v;
   if(fmt==RETRO_PIXEL_FORMAT_XRGB8888)v=((const unsigned*)line)[x];
   else{
    unsigned s=((const unsigned short*)line)[x];
    v=((s&31)<<3)|(fmt==RETRO_PIXEL_FORMAT_RGB565?((s&2016)<<5)|((s&63488)<<8):((s&992)<<6)|((s&31744)<<9));
   }

   auto &dest=pixels[rotation==1?(w-1-x)*h+y:rotation==3?x*h+h-1-y:rotation==2?w*h-1-y*w-x:y*w+x];
   different|=dest!=v;dest=v;
  }
 }
 if(!previewing){frames++;changes+=different;}
 if(window)playback->post();
}
// DOSBox Pure cannot restore until a program is running. Observe the same
// transitions that set dbp_game_running. Never persist the program name.
static atomic<bool> dosProgram{false};
static void RETRO_CALLCONV dosLog(enum retro_log_level level,const char* format,...) {
 va_list args;va_start(args,format);
 char text[512];vsnprintf(text,sizeof(text),format,args);va_end(args);
 const char prefix[]="[DOSBOX STATUS] Program: ";
 if(!strncmp(text,prefix,sizeof(prefix)-1)){
  const char *name=text+sizeof(prefix)-1;
  dosProgram=strncmp(name,"PUREMENU -",10)!=0&&strncmp(name,"DOSBOX -",8)!=0;
 }
 static int said=0;
 if(qa&&(systemId=="dos"||(level>=RETRO_LOG_INFO&&said++<2000)))fputs(text,stderr);
}
// DOSBox Pure advertises MIDI choices by enumerating the system directory at
// retro_init. Expose just the staged instruments, with no access to other folders.
struct retro_vfs_dir_handle { int index=-1; };
static bool listingMidi;
static const char* const instruments[]={"dosbox.sf2","MT32_CONTROL.ROM","CM32L_CONTROL.ROM"};
static bool midiCatalog(retro_vfs_interface_info* info){
 if(!listingMidi||!info||info->required_interface_version!=3)return false;
 static retro_vfs_interface ops{};
 ops.opendir=[](const char* path,bool)->retro_vfs_dir_handle*{
  return path && assets==path ? new retro_vfs_dir_handle{} : nullptr;
 };
 ops.readdir=[](retro_vfs_dir_handle* dir){
  while(++dir->index<3){
   error_code ec;
   if(fs::is_regular_file(fs::u8path(assets)/instruments[dir->index],ec))return true;
  }
  return false;
 };
 ops.dirent_get_name=[](retro_vfs_dir_handle* dir){return instruments[dir->index];};
 ops.dirent_is_dir=[](retro_vfs_dir_handle*){return false;};
 ops.closedir=[](retro_vfs_dir_handle* dir){delete dir;return 0;};
 ops.remove=[](const char*){return -1;};
 info->iface=&ops;
 return true;
}
static bool unpaced; // the check of a game: as fast as it goes
static bool environment(unsigned cmd,void* data) {
 switch(cmd){
 case RETRO_ENVIRONMENT_GET_VFS_INTERFACE:return midiCatalog((retro_vfs_interface_info*)data);
 case RETRO_ENVIRONMENT_GET_LOG_INTERFACE:
  if(systemId!="dos"&&!unpaced)return false;
  ((retro_log_callback*)data)->log=dosLog;return true;
 case RETRO_ENVIRONMENT_GET_CAN_DUPE: *(bool*)data=true;return true;
 case RETRO_ENVIRONMENT_GET_OVERSCAN: *(bool*)data=false;return true;
 case RETRO_ENVIRONMENT_SET_ROTATION:rotation=*(unsigned*)data%4;updateGeometry();return true;
 case RETRO_ENVIRONMENT_SET_PIXEL_FORMAT:fmt=*(retro_pixel_format*)data;return fmt<=RETRO_PIXEL_FORMAT_RGB565;
 case RETRO_ENVIRONMENT_GET_SYSTEM_DIRECTORY:*(const char**)data=assets.c_str();return true;
 case RETRO_ENVIRONMENT_GET_CORE_ASSETS_DIRECTORY:*(const char**)data=assets.c_str();return true;
 case RETRO_ENVIRONMENT_GET_SAVE_DIRECTORY:*(const char**)data=saves.c_str();return true;
 case RETRO_ENVIRONMENT_GET_LIBRETRO_PATH:*(const char**)data=dll.c_str();return true;
 case RETRO_ENVIRONMENT_GET_INPUT_BITMASKS:return true;
 case RETRO_ENVIRONMENT_GET_LANGUAGE:*(unsigned*)data=RETRO_LANGUAGE_ENGLISH;return true;
 case RETRO_ENVIRONMENT_SET_KEYBOARD_CALLBACK:keyboard=*(retro_keyboard_callback*)data;return true;
 case RETRO_ENVIRONMENT_SET_FRAME_TIME_CALLBACK:frameTime=*(retro_frame_time_callback*)data;return true;
 case RETRO_ENVIRONMENT_SET_AUDIO_BUFFER_STATUS_CALLBACK:bufferStatus=data?*(retro_audio_buffer_status_callback*)data:retro_audio_buffer_status_callback{};return true;
 case RETRO_ENVIRONMENT_GET_AUDIO_VIDEO_ENABLE:*(int*)data=3;return true;
 // DOSBox Pure goes at the speed of a clock of its own, except for this.
 case RETRO_ENVIRONMENT_GET_THROTTLE_STATE:if(!unpaced)return false;*(retro_throttle_state*)data={RETRO_THROTTLE_FAST_FORWARD,0};return true;
 case RETRO_ENVIRONMENT_SHUTDOWN:quit=true;return true;
 case RETRO_ENVIRONMENT_GET_CORE_OPTIONS_VERSION:*(unsigned*)data=systemId=="dos"?2:0;return true;
 case RETRO_ENVIRONMENT_SET_CORE_OPTIONS_V2:{
  // Consume the dynamic DOS instrument list before any conversion to legacy strings.
  const auto list=static_cast<retro_core_options_v2*>(data);
  if(!list||!list->definitions)return false;
  for(auto d=list->definitions;d->key;d++){
   const char* value=d->default_value?d->default_value:d->values[0].value;
   if(value)options.emplace(d->key,value);
   if(qa){
    string choices="|";
    for(const auto& v:d->values){if(!v.value)break;choices+=string(v.value)+"|";}
    declared[d->key]=choices;
   }
  }
  return true;
 }
 case RETRO_ENVIRONMENT_SET_VARIABLES:
  for(auto v=(retro_variable*)data;v&&v->key&&v->value;v++){
   string val=v->value;auto i=val.find("; ");if(i==string::npos)continue;
   val=val.substr(i+2);if(qa)declared[v->key]="|"+val+"|";options.emplace(v->key,val.substr(0,val.find('|')));
  }return true;
 case RETRO_ENVIRONMENT_GET_VARIABLE:{
  auto v=(retro_variable*)data;auto i=options.find(v->key);v->value=i==options.end()?nullptr:i->second.c_str();return v->value!=nullptr;
 }
 case RETRO_ENVIRONMENT_GET_DISK_CONTROL_INTERFACE_VERSION:*(unsigned*)data=1;return true;
 case RETRO_ENVIRONMENT_SET_DISK_CONTROL_INTERFACE:disks=data?*(retro_disk_control_callback*)data:retro_disk_control_callback{};return true;
 case RETRO_ENVIRONMENT_SET_DISK_CONTROL_EXT_INTERFACE:{
  auto d=(retro_disk_control_ext_callback*)data;
  disks=d?retro_disk_control_callback{d->set_eject_state,d->get_eject_state,d->get_image_index,d->set_image_index,d->get_num_images,d->replace_image_index,d->add_image_index}:retro_disk_control_callback{};
  return true;
 }
 case RETRO_ENVIRONMENT_GET_VARIABLE_UPDATE:*(bool*)data=optionsChanged;optionsChanged=false;return true;
 case RETRO_ENVIRONMENT_SET_SUPPORT_NO_GAME:
 case RETRO_ENVIRONMENT_SET_INPUT_DESCRIPTORS:return true;
 case RETRO_ENVIRONMENT_SET_CONTROLLER_INFO:{
  auto ports=(retro_controller_info*)data;
  if(ports&&ports[0].types)for(unsigned i=0;i<ports[0].num_types;i++){
   const auto& d=ports[0].types[i];
   if(d.desc&&strstr(d.desc,"DualShock"))dualShock=d.id;
  }
  return true;
 }
 case RETRO_ENVIRONMENT_SET_GEOMETRY:geometry=*(retro_game_geometry*)data;updateGeometry();return true;
 case RETRO_ENVIRONMENT_SET_SYSTEM_AV_INFO:geometry=((retro_system_av_info*)data)->geometry;updateGeometry();return true;
 case RETRO_ENVIRONMENT_SET_MESSAGE:fprintf(stderr,"%s\n",((retro_message*)data)->msg);return true;
 }
 return false;
}
static bool active(){return window&&GetForegroundWindow()==window;}
static bool persist(const fs::path&,const void*,size_t);
// The image is optional. Save files and the record export format stay unchanged.
namespace records {
static fs::path path(int slot){
 return fs::u8path(saves)/(slot?"slot"+to_string(slot)+".state":"auto.state");
}
struct Stamp {
 DWORD low,high,bytes;
 bool operator==(const Stamp& x)const{return low==x.low&&high==x.high&&bytes==x.bytes;}
};
static Stamp stamp(const fs::path& file){
 WIN32_FILE_ATTRIBUTE_DATA a{};
 if(!GetFileAttributesExW(file.c_str(),GetFileExInfoStandard,&a)||a.nFileSizeHigh||
    a.dwFileAttributes&(FILE_ATTRIBUTE_DIRECTORY|FILE_ATTRIBUTE_REPARSE_POINT))return {};
 return {a.ftLastWriteTime.dwLowDateTime,a.ftLastWriteTime.dwHighDateTime,a.nFileSizeLow};
}
constexpr int tw=160,th=120;
struct ImageData {Stamp stamp;unsigned rgb[tw*th];};
static fs::path imagePath(fs::path file){file+=L".preview";return file;}
static unique_ptr<ImageData> snapshot(){
 if(!width||!height||pixels.size()!=size_t(width)*height)return {};
 auto image=make_unique<ImageData>();
 RECT r=viewport({0,0,tw,th+barHeight});r.top-=barHeight;r.bottom-=barHeight;
 for(int y=r.top;y<r.bottom;y++)for(int x=r.left;x<r.right;x++){
  unsigned u=(x-r.left)*width/(r.right-r.left),v=(y-r.top)*height/(r.bottom-r.top);
  image->rgb[y*tw+x]=pixels[v*width+u];
 }
 return image;
}
static int lastSlot=-1;
static Stamp last{};
static bool loaded;
static ImageData current;
static wstring timeLabel;
static void select(int slot){
 auto file=path(slot);auto meta=stamp(file);
 if(lastSlot==slot&&meta==last)return;
 lastSlot=slot;last=meta;loaded=false;timeLabel.clear();
 if(!meta.bytes)return;
 FILETIME utc{meta.low,meta.high};
 SYSTEMTIME t{},local{};
 if(FileTimeToSystemTime(&utc,&t)&&SystemTimeToTzSpecificLocalTime(nullptr,&t,&local)){
  wchar_t label[40];
  swprintf_s(label,L"%04u-%02u-%02u  %02u:%02u:%02u",local.wYear,local.wMonth,local.wDay,local.wHour,local.wMinute,local.wSecond);
  timeLabel=label;
 }
 auto preview=imagePath(file);
 if(stamp(preview).bytes!=sizeof(current))return;
 ifstream stream(preview,ios::binary);
 loaded=stream.read((char*)&current,sizeof(current))&&current.stamp==meta;
}
}

#include "GameBar.h"
static void poll(){
 if(qa||arcade())return;
 buttons=secondButtons=0;
 if(!active()||rail::keyboardMode||rail::kind){for(auto& s:controls::state)s={};return;}
 if(controls::update())rail::feedback(PCText(L"조이스틱 연결이 끊겼습니다."));
 buttons=controls::sample(0)|keypad::mask();secondButtons=controls::sample(1);
 if(automatic&&(beat&2))buttons&=~rapidMask;
 if(systemId=="msx")buttons&=~(1u<<RETRO_DEVICE_ID_JOYPAD_SELECT);

}
// The stick of an Apple II: as far as the pad's own stick goes. Its cross and the keypad push it all the way.
static int16_t appleStick(unsigned id){
 const int x=controls::analog(0,0,0),y=controls::analog(0,0,1);
 if((x||y)&&!(keypad::mask()&0xf0))return int16_t(id?y:x);
 const unsigned way=buttons>>(id?RETRO_DEVICE_ID_JOYPAD_UP:RETRO_DEVICE_ID_JOYPAD_LEFT)&3;
 return way==1?-32767:way==2?32767:0;
}
static int16_t input(unsigned port,unsigned type,unsigned idx,unsigned id){
 if(port>1||port&&type==RETRO_DEVICE_KEYBOARD)return 0;
 unsigned buttons=port?secondButtons : ::buttons;
 switch(type&RETRO_DEVICE_MASK){
 case RETRO_DEVICE_JOYPAD:return id==RETRO_DEVICE_ID_JOYPAD_MASK?int16_t(buttons):id<16?(buttons>>id)&1:0;
 case RETRO_DEVICE_ANALOG:return systemId=="apple2"&&!port&&!idx&&id<2?appleStick(id):controls::analog(port,idx,id);
 case RETRO_DEVICE_KEYBOARD:return id<RETROK_LAST?keys[id]:0;
 case RETRO_DEVICE_POINTER:return id==0?pointerX:id==1?pointerY:id==2?touched:0;
 }
 return 0;
}
static LRESULT CALLBACK proc(HWND h,UINT msg,WPARAM k,LPARAM lp){
 static bool altEnter=false;
 if(msg==WM_KEYDOWN||msg==WM_SYSKEYDOWN||msg==WM_KEYUP||msg==WM_SYSKEYUP){
  const bool down=msg==WM_KEYDOWN||msg==WM_SYSKEYDOWN;
  // The full screen has this one key. F11 and F12 mark a moment and go back to it.
  if(k==VK_RETURN&&(altEnter||(lp&(1L<<29))||(GetKeyState(VK_MENU)&0x8000))){
   altEnter=down;
   if(down&&!(lp&(1L<<30)))rail::toggleFull();
   return 0;
  }
 }
 switch(msg){
 case WM_DISPLAYCHANGE:rail::refreshDisplay=nullptr;break;
 case WM_GETMINMAXINFO:{
  auto m=(MINMAXINFO*)lp;m->ptMinTrackSize={640,360};return 0;
 }
 case WM_WINDOWPOSCHANGING:{
  auto p=(WINDOWPOS*)lp;
  if(!full&&!(p->flags&SWP_NOSIZE)&&p->cx>=640&&p->cy>p->cx)p->cy=p->cx*3/4;
  break;
 }
 case WM_DPICHANGED:{auto r=(RECT*)lp;SetWindowPos(h,0,r->left,r->top,r->right-r->left,r->bottom-r->top,SWP_NOZORDER|SWP_NOACTIVATE);rail::layout();return 0;}
 case WM_MOUSEWHEEL:if(rail::kind==114){rail::settings::wheel(short(HIWORD(k))>0?-1:1);return 0;}if(rail::kind==103){rail::guideScroll(-int(short(HIWORD(k)))*rail::px(88)/120);return 0;}if(rail::listing()){rail::scrollList(k,lp);return 0;}break;
 case WM_CLOSE:requestExit=true;return 0;
 case WM_ACTIVATEAPP:if(!k){memset(rail::settings::heldKeys,0,sizeof(rail::settings::heldKeys));rail::settings::lastPad=~0u;clearKeys();escConsumed=false;rail::progress(0);}break;
 case WM_SYSCOMMAND:if((arcade()||guestEsc())&&(k&0xfff0)==SC_KEYMENU)return 0;break;
 case WM_SYSCHAR:if(guestEsc())return 0;break;
 case WM_KILLFOCUS:
  altEnter=false;clearKeys(GetAncestor((HWND)k,GA_ROOT)!=window);rail::progress(0);
  touched=false;return 0;
 case WM_PAINT:{PAINTSTRUCT ps;BeginPaint(h,&ps);if(paused||rail::kind||!playback->playing)playback->post();EndPaint(h,&ps);return 0;}
 case WM_SIZE:rail::layout();InvalidateRect(h,nullptr,TRUE);return 0;
 case WM_LBUTTONDBLCLK:
  if(!rail::pointing()&&!rail::kind&&!rail::keyboardMode&&short(HIWORD(lp))>=rail::top+rail::sizeY()){
   touched=false;rail::toggleFull();return 0;
  }
  if(!rail::pointing())return 0;
  msg=WM_LBUTTONDOWN;
  [[fallthrough]];
 case WM_LBUTTONDOWN:case WM_MOUSEMOVE:case WM_LBUTTONUP:{
  rail::moved();
  if(rail::kind==114){if(msg==WM_LBUTTONDOWN)rail::settings::closePanel();return 0;}
  if(rail::kind||rail::keyboardMode){if(msg==WM_LBUTTONDOWN)rail::dismiss();return 0;}
  RECT r;GetClientRect(h,&r);auto v=viewport(r);
  pointerX=clamp(int((2*short(LOWORD(lp))-v.left-v.right)*32767LL/(v.right-v.left)),-32767,32767);
  pointerY=clamp(int((2*short(HIWORD(lp))-v.top-v.bottom)*32767LL/(v.bottom-v.top)),-32767,32767);
  touched=(k&MK_LBUTTON)!=0;return 0;
 }
 case WM_SYSKEYDOWN:case WM_SYSKEYUP:
  if((k==VK_F4&&GetKeyState(VK_MENU)<0)||k==VK_TAB)return DefWindowProcW(h,msg,k,lp);
  [[fallthrough]];
 case WM_KEYDOWN:case WM_KEYUP:{
  bool down=msg==WM_KEYDOWN||msg==WM_SYSKEYDOWN,repeat=down&&(lp&(1L<<30));
  if(rail::kind==114){
   if(k==VK_ESCAPE)escConsumed=down;
   rail::settings::key(int(k),lp,down,repeat);return 0;
  }
  if(k==VK_ESCAPE){
   if(!down){
    escConsumed=false;
    if(escStart){escStart=0;escRelease=true;rail::progress(0);}
   }else if(!repeat&&!escConsumed){
    escConsumed=true;
    if(rail::kind||rail::keyboardMode)rail::dismiss();
    else if(guestEsc()){escStart=GetTickCount64();escRelease=false;sendKey(RETROK_ESCAPE,true);}
    else requestExit=true;
   }
   return 0;
  }
  if(const int want=marks::asked(k)){
   if(down&&!repeat&&!rail::kind&&!rail::keyboardMode)marks::wanted=want;
   return 0;
  }
  // A key the game holds is let go in the game, whatever is on the screen by now.
  const unsigned code=guestEsc()?keyOf(k,lp):0;
  const int stick=keypad::at(lp);
  if(!down&&stick>=0&&keypad::held>>stick&1){keypad::press(stick,false);return 0;}
  if(!down&&code&&keys[code]){keys[code]=false;if(keyboard.callback)keyboard.callback(false,code,0,modifiers());return 0;}
  const int f=k>=VK_F1&&k<=VK_F12?int(k-VK_F1)+1:0;
  if(!f||!gameHasKey(f)||GetKeyState(VK_CONTROL)<0||rail::kind||rail::keyboardMode){
   if(rail::key(k,down,repeat))return 0;
   if(k==VK_F7||k==VK_F9||k==VK_F10){
    if(down&&!repeat)rail::command(k==VK_F7?108:k==VK_F9?109:111);
    return 0;
   }
   if(k==VK_F2){if(down&&!repeat)rail::command(101);return 0;}
   if(down&&!repeat){
    if(k==VK_F1){rail::command(103);return 0;}
    if(k==VK_PAUSE){paused=!paused;return 0;}
    if(k==VK_F5){saveNow=true;return 0;}if(k==VK_F8){loadNow=true;return 0;}
   }
   if(f&&gameHasKey(f)&&f!=3&&f!=4)return 0;
  }
  if(arcade()){
   if(k==VK_PROCESSKEY)k=MapVirtualKeyW((lp>>16)&255,MAPVK_VSC_TO_VK);
   if(k=='P'){if(down&&!repeat)paused=!paused;return 0;}
   if(k==VK_SHIFT)k=(lp>>16&255)==0x36?VK_RSHIFT:VK_LSHIFT;
   if(k==VK_CONTROL)k=(lp&(1L<<24))?VK_RCONTROL:VK_LCONTROL;
   if(k==VK_MENU)k=(lp&(1L<<24))?VK_RMENU:VK_LMENU;
   static const int out[2][16]={{RETROK_LALT,RETROK_LSHIFT,0,0,RETROK_UP,RETROK_DOWN,RETROK_LEFT,RETROK_RIGHT,RETROK_LCTRL,' ','z','x'},
    {'s','w',0,0,'r','f','d','g','a','q'}};
   if(!repeat)for(int p=0;p<2;p++)for(int i=0;i<16;i++){
    int v=controls::vk[p][i];if(!v)continue;
    if(k!=v&&!((i==2||i==3)&&v>=48&&v<=57&&k==v-48+VK_NUMPAD0))continue;
    if(i==2||i==3){if(down)credit[p*2+i-2].add();}
    else if(auto c=out[p][i]){held[c]=down;if(down)tap[c]=true;}
   }
   return 0;
  }
  if(!guestEsc()||!down)return 0;
  manualInput=true;
  if(stick>=0){keypad::press(stick,true);return 0;}
  if(code&&code<RETROK_LAST){keys[code]=true;if(keyboard.callback)keyboard.callback(true,code,letterOf(k,lp,code),modifiers());}
  return 0;
 }
 }
 return DefWindowProcW(h,msg,k,lp);
}

static vector<unsigned char> readFile(const fs::path& path){
 ifstream f(path,ios::binary|ios::ate);
 if(!f||f.tellg()<=0||f.tellg()>1024LL*1024*1024)return {};
 vector<unsigned char> result(size_t(f.tellg()));f.seekg(0);f.read((char*)result.data(),result.size());
 if(!f)result.clear();return result;
}
static bool persist(const fs::path& path,const void* bytes,size_t n){
 SaveActivity writing;
 if(!bytes||!n)return false;
 auto tmp=path;tmp+=L".tmp";
 ofstream f(tmp,ios::binary|ios::trunc);f.write((const char*)bytes,n);f.close();
 return f&&MoveFileExW(tmp.c_str(),path.c_str(),MOVEFILE_REPLACE_EXISTING|MOVEFILE_WRITE_THROUGH);
}
// A moment of a DS that fell into the middle of a memory transfer. melonDS leaves out which table of timings the transfer
// went by, so in a program started anew it reads from nowhere and ends. A transfer said to begin its burst (2 instead of
// 1) looks the table up again. The moment is a chain of sections: name, length, eight bytes, data.
static void mendTransfers(vector<unsigned char>& moment){
 auto number=[&](size_t at){unsigned v;memcpy(&v,moment.data()+at,4);return size_t(v);};
 for(size_t at=16;at+16<=moment.size();){
  const size_t length=number(at+4);
  if(length<16||length>moment.size()-at)return;
  auto name=moment.data()+at;
  if(length==72&&!memcmp(name,"DMA",3)&&name[3]>='0'&&name[3]<='7'&&number(at+56)==1)moment[at+56]=2;
  at+=length;
 }
}
// How far a start had come, in ms since the process began. For timing.txt: a slow drive shows here.
static string steps;
static void step(const char* name){
 FILETIME born,x,now;GetProcessTimes(GetCurrentProcess(),&born,&x,&x,&x);GetSystemTimePreciseAsFileTime(&now);
 auto n=[](FILETIME t){return (unsigned long long)(t.dwHighDateTime)<<32|t.dwLowDateTime;};
 steps+=(steps.empty()?"":",")+string(name)+":"+to_string((long long)(n(now)-n(born))/10000);
}
#include <array>
#include "Check.h"
// A game that ends the program by a fault: crash.txt beside its saves says in which part and where, for whoever repairs it.
static wchar_t crashFile[MAX_PATH*2];
static LONG WINAPI crashed(EXCEPTION_POINTERS* e){
 const auto r=e->ExceptionRecord;HMODULE part=nullptr;wchar_t name[MAX_PATH]=L"?";
 GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS|GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,(LPCWSTR)r->ExceptionAddress,&part);
 if(part)GetModuleFileNameW(part,name,MAX_PATH);
 const wchar_t* leaf=wcsrchr(name,L'\\');char text[300];DWORD done;
 const int n=snprintf(text,sizeof(text),"system=%s code=%08lx part=%ls at=%llx address=%llx picture=%u\r\n",systemId.c_str(),r->ExceptionCode,leaf?leaf+1:name,
  (unsigned long long)((char*)r->ExceptionAddress-(char*)part),r->NumberParameters>1?(unsigned long long)r->ExceptionInformation[1]:0ull,frames);
 HANDLE f=CreateFileW(crashFile,GENERIC_WRITE,0,nullptr,CREATE_ALWAYS,0,nullptr);
 if(f!=INVALID_HANDLE_VALUE){WriteFile(f,text,DWORD(clamp(n,0,int(sizeof(text)-1))),&done,nullptr);CloseHandle(f);}
 if(check::on)check::write("crash");
 return EXCEPTION_EXECUTE_HANDLER;
}
int wmain(int argc,wchar_t**argv)try{
 step("main");
 SetCurrentProcessExplicitAppUserModelID(L"GnSoftTech.VuvoRetro.Desktop");
 SetErrorMode(SEM_FAILCRITICALERRORS|SEM_NOGPFAULTERRORBOX|SEM_NOOPENFILEERRORBOX);
 SetDllDirectoryW(L""); // the program works in the folder of the saves: no library is ever loaded from there
 if(argc==4&&wstring(argv[1])==L"--disks"){systemId=fs::path(argv[3]).u8string();return more::dialog(HWND(_wcstoui64(argv[2],nullptr,10)));}
 ImmDisableIME(GetCurrentThreadId());
 if(!windowArgs(argc,argv)||(argc!=4&&argc!=5))return 2;
 bool audioTest=argc==5&&wstring(argv[4])==L"--audio-test";
 const char* duration=audioTest?getenv("VUVO_AUDIO_SECONDS"):nullptr;
 const int testSeconds=duration?clamp(atoi(duration),0,1800):0;
 check::again=argc==5&&wstring(argv[4])==L"--check-again";unpaced=check::on=check::again||(argc==5&&wstring(argv[4])==L"--check");
 qa=audioTest||check::on||(argc==5&&wstring(argv[4])==L"--test");
 bool fresh=argc==5&&wstring(argv[4])==L"--fresh";
 if(argc==5&&!qa&&!fresh)return 2;
 systemId=fs::path(argv[1]).u8string();string key=fs::path(argv[3]).u8string();
 if(!cores.count(systemId)||key.empty()||key.size()>80||key.find_first_not_of("0123456789abcdef")!=string::npos)return 3;
 Playback run;playback=&run;run.speed(!qa||audioTest);
 life.start();
 auto root=fs::absolute(argv[0]).parent_path();auto content=fs::absolute(argv[2]);if(!fs::is_regular_file(content))return 4;
 auto folder=dataFolder(root)/"Saves"/systemId/key;
 fs::create_directories(folder);fs::current_path(folder);
 wcscpy_s(crashFile,(folder/"crash.txt").c_str());SetUnhandledExceptionFilter(crashed);
 if(check::on){
  FILE* log=nullptr;_wfreopen_s(&log,(folder/(check::again?"log-again.txt":"log.txt")).c_str(),L"w",stderr); // what the core says
  wcscpy_s(check::file,(folder/(check::again?"check-again.txt":"check.txt")).c_str());wcscpy_s(check::film,(folder/"shots.bin").c_str());check::began=Clock::now();check::watch();
 }
 if(auto file=_wgetenv(L"VUVO_BIND"))controls::profile=file;
 controls::read();
 base=root.u8string();saves=folder.u8string();assets=(root/"System").u8string();
 auto lib=root/"Cores"/(cores.at(systemId)+"_libretro.dll");dll=lib.u8string();
 auto module=LoadLibraryExW(lib.c_str(),nullptr,LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR|LOAD_LIBRARY_SEARCH_SYSTEM32);
 if(systemId=="apple2"&&module)refreshApple=(void(*)())GetProcAddress(module,"vuvo_refresh_video");
 step("core");
 if(!module){fprintf(stderr,"dll error %lu\n",GetLastError());return 5;}
#define IMPORT(x) const Kept<decltype(&::x)> x{(decltype(&::x))GetProcAddress(module,#x)};if(!x.f)return 6
 IMPORT(retro_reset);IMPORT(retro_init);IMPORT(retro_deinit);IMPORT(retro_set_environment);IMPORT(retro_set_video_refresh);
 IMPORT(retro_set_audio_sample);IMPORT(retro_set_audio_sample_batch);IMPORT(retro_set_input_poll);
 IMPORT(retro_set_input_state);IMPORT(retro_load_game);IMPORT(retro_unload_game);IMPORT(retro_run);
 IMPORT(retro_get_system_info);IMPORT(retro_get_system_av_info);IMPORT(retro_get_memory_data);
 IMPORT(retro_get_memory_size);IMPORT(retro_serialize_size);IMPORT(retro_serialize);IMPORT(retro_unserialize);
 if(auto line=getenv("VUVO_DEFAULTS")){
  int values[10]={};istringstream data(line);
  bool ok=true;for(auto& n:values)if(!(data>>n)||n<0||n>16131)ok=false;
  if(ok){
   automatic=values[0]==1;rapidMask=values[1]&fireMask();shape=values[2]%4;effect=values[3]%3;
   slotIndex=values[4]%4;muted=values[5]==1;fast=values[6]==1;
   for(int i=0;i<3;i++)hardware[i]=values[7+i]%(systemId=="apple2"&&i==2?128:9);
  }
 }else effect=arcade()?1:0;
 ifstream prefs(folder/"controls-v1.txt");
 int on=0;unsigned mask=257;
 if(prefs>>on>>mask>>shape>>effect>>slotIndex){
  automatic=on==1;rapidMask=mask&fireMask();shape=clamp(shape,0,3);effect=clamp(effect,0,2);slotIndex=clamp(slotIndex,0,3);
 }
 prefs.close();
 ifstream machineSettings(folder/"machine-v1.txt");
 if(machineSettings)for(int i=0;i<3;i++){
  int limit=systemId=="apple2"&&i==2?127:8;
  if(!(machineSettings>>hardware[i])||hardware[i]<0||hardware[i]>limit)hardware[i]=0;
 }
 machineSettings.close();
 options={{"ppsspp_backend","none"},{"ppsspp_software_rendering","enabled"},{"ppsspp_cpu_core","JIT"},{"melonds_opengl_renderer","disabled"},
 {"melonds_touch_mode","Touch"},{"mame_mouse_enable","disabled"},
 {"mame_read_config","disabled"},{"mame_write_config","disabled"},
 {"mgba_sgb_borders","OFF"},{"mgba_use_bios","OFF"},
 {"dosbox_pure_menu_time",getenv("VUVO_DOS_MENU")?"-1":"0"},{"bluemsx_msxtype","MSX2"},{"bluemsx_vdp_synctype","60Hz"},
 {"pcsx_rearmed_bios","HLE"},{"applewin_machine","Apple //e (enhanced)"},{"applewin_disk_control_drive","Drive 1"},
 {"applewin_floppy_multidrive","disabled"},{"applewin_floppy_write_protect","disabled"}};
 const string prefix=cores.at(systemId)+"_";
 for(auto i=options.begin();i!=options.end();)if(i->first.rfind(prefix,0)!=0)i=options.erase(i);else ++i;
 // A check tries the options of a core: VUVO_OPTIONS=name=value;name=value
 auto tryOptions=[]{
  auto more=qa?getenv("VUVO_OPTIONS"):nullptr;if(!more)return;
  istringstream list(more);
  for(string one;getline(list,one,';');)if(const auto is=one.find('=');is!=string::npos)options[one.substr(0,is)]=one.substr(is+1);
 };
 tryOptions();
 if(systemId=="msx"){
  auto model=getenv("VUVO_MODEL");
  if(model&&(*model)&& (string(model)=="MSX"||string(model)=="MSX2"||string(model)=="MSX2+"||string(model)=="MSXturboR")){
   auto local=content.parent_path()/"System";
   if(!fs::is_regular_file(local/"Machines"/model/"config.ini"))return 4;
   assets=local.u8string();options["bluemsx_msxtype"]=model;
  }
  const char* models[]={"","MSX","MSX2","MSX2+","MSXturboR"};
  auto machines=fs::u8path(assets)/"Machines";
  if(hardware[0]>0&&hardware[0]<=4&&fs::exists(machines/models[hardware[0]]/"config.ini"))options["bluemsx_msxtype"]=models[hardware[0]];
  const string& selected=options["bluemsx_msxtype"];
  liveMsx=fs::u8path(selected).wstring();
  if(hardware[2]==2)options["bluemsx_vdp_synctype"]="50Hz";
  int pack=hardware[1];
  if(pack==2||pack==5)options["bluemsx_additional_cart"]="sccplus";
  auto active=machines/selected;
  bool staged=model&&fs::exists(active/"config.ini.base");
  ifstream original(active/(staged?"config.ini.base":"config.ini"),ios::binary);
  vector<string> lines;
  auto music=[](const string& line){return line.find(" 2 2 78 \"")!=string::npos;};
  for(string line;getline(original,line);){
   if(!line.empty()&&line.back()=='\r')line.pop_back();
   internalMusic|=music(line);
   lines.push_back(line);
  }
  if(lines.empty()||original.bad())return 4;
  if(staged){
   // Both devices own ports 7C/7D. Only install one. On MSX2+ and
   // turbo R the built-in device wins even for a saved FM-PAC choice.
   const auto pac=content.parent_path()/"extra-fmpac.rom";
   const bool slotFree=pack==0||pack==1;
   externalMusic=slotFree&&fs::is_regular_file(pac)&&fs::file_size(pac)==65536&&
      (!internalMusic||(selected=="MSX2"&&pack==1));
   if(externalMusic)internalMusic=false;
   ofstream cfg(active/"config.ini",ios::binary|ios::trunc);
   for(const auto& line:lines)if(!externalMusic||!music(line))cfg<<line<<"\r\n";
   const char* extra=externalMusic?"fmpac":pack==3?"audio":pack==4?"moon":pack==7?"dos2":nullptr;
   if(extra){
    auto chip=content.parent_path()/(string("extra-")+extra+".rom");
    if(fs::is_regular_file(chip)){
     auto line=string("2 0 ")+(pack==7?"2 2 2":pack==3?"0 4 50":pack==4?"0 0 79":"2 2 16");
     // Only paths starting with Machines/ are anchored by blueMSX.
     // The working directory is the save folder, never the media stage.
     cfg<<line<<" \"Machines/../../"<<chip.filename().string()<<"\" \"\"\r\n";
    }else if(pack==3)cfg<<"2 0 0 0 80 \"\" \"\"\r\n";
   }
   cfg.close();if(!cfg)return 4;
  }
 }
 // The arcade engine looks for every file in mame.zip, mame/roms.zip and mame/bios.zip of its system folder too: that is
 // where the library puts a ZIP which has a needed file but goes by another name than the engine knows.
 if(systemId=="arcade")assets=content.parent_path().u8string();
 if(systemId=="dos"){
  assets=content.parent_path().u8string();
  const char* video[]={"svga","vga","ega","cga","hercules","hercules","hercules","tandy"};
  const char* soundcard[]={"sb16","sbpro2","sb2","none","gb","none"};
  const char* midi[]={"disabled","dosbox.sf2","MT32_CONTROL.ROM","CM32L_CONTROL.ROM"};
  int a=hardware[0]%6,b=hardware[1]%8,c=hardware[2]%4;
  options["dosbox_pure_machine"]=video[b];options["dosbox_pure_sblaster_type"]=soundcard[a];
  options["dosbox_pure_hercules"]=b==5?"amber":b==6?"green":"white";
  options["dosbox_pure_sblaster_adlib_mode"]=a==3?"opl2":a==4?"cms":a==5?"none":"auto";
  options["dosbox_pure_midi"]=c&&fs::exists(content.parent_path()/midi[c])?midi[c]:"disabled";
 }
 if(systemId=="apple2"){
  const char* types[]={"Apple //e (enhanced)","Apple II (original)","Apple II Plus","Apple //e (original)","Apple //e (enhanced)"};
  appleOptions();
  // The computer's ROMs are the player's own files, which the library puts beside the disks.
  // A machine without its files gives way to the newest one that has them.
  const auto local=content.parent_path()/"System",roms=local/"applewin";
  auto have=[&](const char* a,const char* b){return fs::is_regular_file(roms/(string(a)+".rom"))&&fs::is_regular_file(roms/(string(b)+".rom"));};
  const bool can[]={false,have("ii","letters2"),have("plus","letters2"),have("iie","lettersE"),have("enhanced","lettersE")};
  // Without a choice of the player the disk says what it was made for, as in the Android app.
  ifstream list(content);string side;getline(list,side);while(!side.empty()&&side.back()<=' ')side.pop_back();
  const auto disk=appledisk::read(readFile(content.extension()==".m3u"?content.parent_path()/fs::u8path(side):content));
  const unsigned made[]={0,1,2,4,16};int machine=hardware[0]%5;
  if(!machine)for(int i=4;i&&!machine;i--)if(can[i]&&(disk.machines&made[i]))machine=i;
  if(!can[machine])for(machine=4;machine&&!can[machine];)--machine;
  if(!machine||!have("drive","drive")){fprintf(stderr,"no computer ROM\n");return 4;}
  assets=local.u8string();
  options["applewin_machine"]=types[machine];
  options["applewin_drive_start"]=disk.thirteen&&fs::is_regular_file(roms/"drive13.rom")?"13 sectors":"16 sectors";
  options["applewin_slot4"]=hardware[1]==2?"Phasor":hardware[1]==3?"Empty":"Mockingboard C";
  options["applewin_slot5"]=hardware[1]==1?"Mockingboard C":"Empty";
  tryOptions();
 }
 if(systemId=="nds"){
  // What the console remembers: the older core makes it up wrong, and it changes the file. Never in the program's folder.
  const auto own=dataFolder(root)/"System"/"nds";
  if(firmware::prepare(own))assets=own.u8string();
  hardware[2]=hardware[2]==1;dsLayout();
 }
 // Without a memory of chance at the start: what a copier's owner put before a game often counts on it being empty.
 if(systemId=="snes")options["bsnes_entropy"]="None";
 if(qa)requested=options;
 retro_set_environment(environment);retro_set_video_refresh(video);retro_set_audio_sample(sample);retro_set_audio_sample_batch(samples);
 retro_set_input_poll(poll);retro_set_input_state(input);
 retro_system_info info{};retro_get_system_info(&info);fprintf(stderr,"core %s %s path %d\n",info.library_name,info.library_version,info.need_fullpath);fflush(stderr);
 // DualShock is negotiated by RETRO_ENVIRONMENT_SET_CONTROLLER_INFO.
 listingMidi=systemId=="dos" && options["dosbox_pure_midi"]!="disabled";
 retro_init();
 listingMidi=false;
 if(systemId=="snes"){
  auto image=readFile(content);const auto own=folder/"straight.sfc";
  if(cartridge::straighten(image)&&persist(own,image.data(),image.size()))content=own;
 }
 auto name=systemId=="apple2"?content.generic_u8string():content.u8string();vector<unsigned char> bytes;
 if(!info.need_fullpath){bytes=readFile(content);if(bytes.empty())return 7;}
 retro_game_info game{name.c_str(),bytes.empty()?nullptr:bytes.data(),bytes.size(),nullptr};
 step("init");check::part="load";
 if(!retro_load_game(&game)){fprintf(stderr,"load failed\n");retro_deinit();return 8;}
 if(qa&&!validOptions()){retro_unload_game();retro_deinit();return 19;}
 SetUnhandledExceptionFilter(crashed); // a core may have put its own
 // An Apple II of this core has no joystick until one is plugged in.
 if(unsigned device=systemId=="psx"?dualShock:systemId=="apple2"?RETRO_DEVICE_ANALOG:0){
  auto setPort=(decltype(&::retro_set_controller_port_device))GetProcAddress(module,"retro_set_controller_port_device");
  if(setPort)setPort(0,device);
 }
 gameDisks=diskCount();
 blankDisk=(systemId=="msx"||systemId=="apple2")&&gameDisks>1&&fs::is_regular_file(content.parent_path()/"blank.dsk");
 if(blankDisk)--gameDisks;
 more::folder=folder;if(!qa)more::load();
 auto diskLook=systemId=="msx"&&gameDisks>1?(int(*)())GetProcAddress(module,"vuvo_disk_look"):nullptr;
 auto diskForget=(void(*)())GetProcAddress(module,"vuvo_disk_forget");
 retro_system_av_info av{};retro_get_system_av_info(&av);geometry=av.geometry;updateGeometry();
 double fps=av.timing.fps;if(!(fps>=1&&fps<500))fps=60;pulseFrames=max(1,int(.12*fps+.5));
 DWORD rate=DWORD(av.timing.sample_rate+.5);
 // Beetle PCE Fast reports 59.82 even when delivering 734.33 stereo
 // sample frames per video frame at 44100 Hz. Match the NTSC output.
 if(systemId=="pce"&&rate==44100&&abs(fps-59.82)<0.001)fps=60.054;
 run.sampleRate=rate;
 fprintf(stderr,"loaded %ux%u %.3f fps %lu Hz\n",av.geometry.base_width,av.geometry.base_height,fps,rate);fflush(stderr);
 auto mem=retro_get_memory_data(RETRO_MEMORY_SAVE_RAM);auto memsize=retro_get_memory_size(RETRO_MEMORY_SAVE_RAM);
 auto ram=readFile(folder/"battery.sav");if(mem&&memsize&&ram.size()==memsize)memcpy(mem,ram.data(),memsize);
 bool saved=false,loaded=false,protectedState=false;
 // The library found that this game cannot go on from a record (2: just now): it starts anew and keeps none by itself.
 const auto anew=_wgetenv(L"VUVO_NO_MOMENT");
 const int noMoment=anew?_wtoi(anew):0;
 auto stateFile=[&](bool before,bool manual){
  return before?folder/"before.state":records::path(manual?slotIndex:0);
 };
 // Keep the raw core payload intact. The trailer comes after any VD2! drive
 // record, and travels with the save even when the library copies it.
 const bool keyed=systemId=="msx"||systemId=="dos"||systemId=="apple2";
 const unsigned modelId=systemId=="msx"?liveMsx==L"MSX"?1:liveMsx==L"MSX2"?2:liveMsx==L"MSX2+"?3:4:hardware[0];
 const unsigned char signature[]={'V','R','H','5','2',0x1a,(unsigned char)modelId,
    (unsigned char)hardware[1],(unsigned char)(systemId=="apple2"?0:hardware[2]),
    (unsigned char)(internalMusic?1:externalMusic?2:0)};
 bool different=false;
 auto incompatible=[&](const fs::path& file){
  if(!keyed||!fs::exists(file))return false;
  ifstream in(file,ios::binary);unsigned char tail[sizeof(signature)]{};
  if(!in.seekg(-streamoff(sizeof(tail)),ios::end).read((char*)tail,sizeof(tail)))return true;
  if(!memcmp(tail,signature,6))return memcmp(tail,signature,sizeof(tail))!=0;
  auto prefs=folder/"machine-v1.txt";
  return fs::exists(prefs)&&fs::last_write_time(prefs)>fs::last_write_time(file);
 };
 auto preserve=[&](const fs::path& file){
  if(!incompatible(file))return true;
  auto keep=file;keep+=L".hardware-"+to_wstring(fs::last_write_time(file).time_since_epoch().count());
  error_code ec;
  if(!fs::exists(keep)&&!fs::copy_file(file,keep,ec))return false;
  return readFile(file)==readFile(keep);
 };
 future<bool> writer;
 auto flushSave=[&](){
  if(writer.valid()&&!writer.get())rail::notice(PCText(L"저장 실패"));
 };
 // The whole moment: the core's own data, the disks that are in, the hardware it belongs to.
 auto pack=[&](vector<unsigned char>& data){
  auto size=retro_serialize_size();if(qa)fprintf(stderr,"state=%zu\n",size);if(!size||size>512*1024*1024)return false;
  data.reserve(size+16);data.resize(size);
  if(!retro_serialize(data.data(),size))return false;
  if(diskCount()>1){
   int first=mounted(0),second=systemId=="apple2"?mounted(1):-1;chooseDrive(0);
   for(unsigned char c:{'V','D','2','!'})data.push_back(c);
   data.push_back((unsigned char)(first+1));data.push_back((unsigned char)(second+1));
  }
  if(keyed)data.insert(data.end(),begin(signature),end(signature));
  return true;
 };
 auto save=[&](bool before=false,bool manual=false,bool periodic=false){
  flushSave();
  vector<unsigned char> data;
  if(!pack(data))return false;
  const auto file=stateFile(before,manual);
  if(keyed&&!preserve(file))return false;
  // Only immutable bytes cross threads. All core and screen access stays
  // on the game thread. Manual saves, loads and exit serialize with this job.
  auto write=[file,bytes=move(data),image=before?nullptr:records::snapshot()](){
   if(!persist(file,bytes.data(),bytes.size()))return false;
   if(image){
    image->stamp=records::stamp(file);
    if(image->stamp.bytes)persist(records::imagePath(file),image.get(),sizeof(*image));
   }
   return true;
  };
  if(!periodic)return write();
  writer=async(launch::async,move(write));return true;
 };
 auto unpack=[&](const vector<unsigned char>& data){
  size_t n=data.size();if(!n)return false;
  if(keyed&&n>=sizeof(signature)&&!memcmp(data.data()+n-sizeof(signature),signature,sizeof(signature)))n-=sizeof(signature);
  bool restore=n>6&&diskCount()>1&&!memcmp(data.data()+n-6,"VD2!",4);
  if(systemId=="nds"&&n>16&&!memcmp(data.data(),"MELN",4)){
   auto mended=data;mendTransfers(mended);
   if(!retro_unserialize(mended.data(),restore?n-6:n))return false;
  }else if(!retro_unserialize(data.data(),restore?n-6:n))return false;
  if(systemId=="apple2")appleOptions();
  if(restore){
   int a=int(data[n-2])-1,b=int(data[n-1])-1;
   if(a>=0&&!mountDisk(0,a))return false;
   if(systemId=="apple2"&&b>=0&&!mountDisk(1,b))return false;
   chooseDrive(0);
  }
  return true;
 };
 auto load=[&](bool before=false,bool manual=false){
  flushSave();
  auto file=stateFile(before,manual);
  if(incompatible(file)){different=true;return false;}
  return unpack(readFile(file));
 };
 step("game");
 if(!qa)marks::find(signature,keyed?sizeof(signature):0);
 bool resumePending=(!qa||check::again)&&!fresh&&!noMoment&&fs::exists(folder/"auto.state");
 if((!qa||check::again)&&incompatible(folder/"auto.state")){different=true;resumePending=false;}
 // An arcade game sets itself up with its first pictures: some end the program when they are to go on before that.
 if(resumePending&&systemId!="psp"&&systemId!="dos"&&systemId!="arcade"){
  resumePending=false;
  loaded=load();protectedState=!loaded;
 }
 if(!qa||(audioTest&&systemId=="gba")){
  SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
  WNDCLASSEXW wc{};wc.cbSize=sizeof(wc);wc.style=CS_DBLCLKS;wc.lpfnWndProc=proc;wc.hInstance=GetModuleHandleW(nullptr);wc.lpszClassName=L"VuvoRetroNative";
  auto appIcon=[&](int size){return (HICON)LoadImageW(wc.hInstance,MAKEINTRESOURCEW(101),IMAGE_ICON,size,size,LR_SHARED);};
  wc.hIcon=appIcon(GetSystemMetrics(SM_CXICON));
  wc.hIconSm=appIcon(GetSystemMetrics(SM_CXSMICON));
  wc.hbrBackground=(HBRUSH)GetStockObject(BLACK_BRUSH);wc.hCursor=LoadCursor(nullptr,IDC_ARROW);RegisterClassExW(&wc);
  full=startMode==2;
  auto pos=startMode==1?normal:initial;
  if(full){MONITORINFO mi{sizeof(mi)};GetMonitorInfoW(MonitorFromRect(&pos,MONITOR_DEFAULTTONEAREST),&mi);pos=mi.rcMonitor;}
  window=CreateWindowW(wc.lpszClassName,L"VuvoRetro",WS_CLIPCHILDREN|(full?WS_POPUP:WS_OVERLAPPEDWINDOW),
   fromLibrary?pos.left:CW_USEDEFAULT,fromLibrary?pos.top:CW_USEDEFAULT,fromLibrary?pos.right-pos.left:1280,fromLibrary?pos.bottom-pos.top:720,
   nullptr,nullptr,wc.hInstance,nullptr);
  if(!window)return 9;
  if(!rail::create(root,content))return 9;
  step("window");
  SetWindowTextW(window,(wstring(L"VuvoRetro · ")+rail::title).c_str());
  if(arcade()){rail::feedback((controls::badge(0,2)+L" · "+controls::badge(0,3)).c_str());rail::until=rail::labelEnd=GetTickCount64()+3000;}
  else if(guestEsc()){
   wstring tips=PCText(L"도움말");tips+=L" "+fkey(1);
   if(systemId=="dos")tips+=wstring(L" · ")+PCText(L"저장")+L" "+fkey(5);
   else tips=wstring(PCText(L"키패드"))+L" = "+PCText(L"조이스틱")+L" · "+tips;
   rail::feedback(tips.c_str());rail::until=rail::labelEnd=GetTickCount64()+3500;
  }
  if(noMoment==2)rail::notice(PCText(L"이 게임은 이어하기가 되지 않아 처음부터 시작합니다."));
  if(protectedState)rail::notice(withKey(PCText(L"저장 형식이 달라 처음부터 시작합니다. F5를 누르기 전까지 이전 상태를 보존합니다."),5).c_str());
 }
 if(!qa||audioTest){
  if(window&&!run.picture)return 9;
  if(window)run.drawThread=thread([&]{run.display();});
  WAVEFORMATEX format{WAVE_FORMAT_PCM,2,rate,rate*4,4,16,0};
  if(run.ready&&!waveOutOpen(&device,WAVE_MAPPER,&format,(DWORD_PTR)run.ready,0,CALLBACK_EVENT))run.soundThread=thread([&]{run.stream();});
  else if(!qa)rail::notice(PCText(L"소리 장치를 열 수 없습니다."));
 }
 // Retry only while a cold boot still shows the firmware's initial screen
 // and sector buffer. A title waiting for input must never be restarted.
 unsigned bootTick=0,bootChanges=0,attempts=0;
 vector<unsigned char> sector;
 bool bootCheck=systemId=="apple2"&&!loaded&&gameDisks>1;
 step("sound");
 int result=0;double untilSave=20;
 unsigned count=0,activeFrames=0,slowest=0,late=0;double total=0,longest=0;
 auto next=Clock::now();
 const auto testStart=next;
 const unsigned testFrames=check::on?~0u:testSeconds?unsigned(ceil(testSeconds*fps)):200;
 vector<unsigned char> checkMoment;
 if(check::on){check::part="play";check::fps=fps;check::rate=int(rate);check::began=testStart;}
 while(!quit&&(!qa||count<testFrames)){
  life.pulse(frames>0);
  if(window){life.target=window;life.back=rail::tools[0];}
  if(life.closeRequested())requestExit=true;
  MSG msg;while(PeekMessageW(&msg,nullptr,0,0,PM_REMOVE)){TranslateMessage(&msg);DispatchMessageW(&msg);}
  if(quit)break;
  if(window&&rail::kind)reveal();
  if(window&&frames&&different){
   different=false;rail::notice(PCText(L"기기 설정이 달라 이전 기록은 보관하고 새로 시작합니다."));
  }
  if(window)rail::tick();
  if(escStart){
   auto ms=GetTickCount64()-escStart;
   if(ms>=1000){sendKey(RETROK_ESCAPE,false);escStart=0;rail::progress(0);requestExit=true;}
   else if(ms>=300)rail::progress(int(ms/10));
  }
  if(requestExit){
   requestExit=false;clearKeys();
   if(rail::kind==107&&!forceLeave)continue;
   life.closingNow();
   run.speed(false);
   mem=retro_get_memory_data(RETRO_MEMORY_SAVE_RAM);memsize=retro_get_memory_size(RETRO_MEMORY_SAVE_RAM);
   const bool waitingForDos=systemId=="dos"&&!dosProgram.load();
   const bool canSave=frames&&!noMoment&&!resumePending&&!waitingForDos&&retro_serialize_size()!=0;
   if(!forceLeave){
    if(canSave&&!protectedState)saved=save();
    if((canSave&&(!saved||protectedState))||(resumePending&&!waitingForDos)||
       (mem&&memsize&&!persist(folder/"battery.sav",mem,memsize))){
     life.cancel();rail::popup(107,PCText(L"저장 실패"),PCText(L"저장에 실패했습니다. 이전 기록을 남기고 나갈까요?"),{PCText(L"취소"),PCText(L"나가기")});continue;
    }
   }
   exiting=true;break;
  }
  if(restarting){
   restarting=false;
   if(!resumePending&&frames&&save(true)){
    if(!changingHardware||rail::commitHardware()){result=chooseDosProgram?24:23;break;}
   }
   chooseDosProgram=changingHardware=more::reset=false;
   rail::notice(PCText(L"현재 진행을 보관할 수 없어 게임을 유지합니다."));
   next=Clock::now();
  }
  if(more::wanted){
   const int unit=more::wanted-1;more::wanted=0;run.speed(false);
   const int added=more::add();
   if(added>=0)rail::changeDisc(unit,added);
   else if(added==-2)rail::notice(PCText(L"이 파일은 디스크로 쓸 수 없습니다."));
   chooseDrive(0);next=Clock::now();
  }
  if(readPrevious){
   readPrevious=false;
   if(load(true)){resumePending=false;protectedState=false;paused=false;untilSave=20;}
   else rail::notice(PCText(L"기록을 읽지 못했습니다. 게임이 시작된 후 다시 시도하세요."));
   next=Clock::now();
  }
  if(rail::kind==114&&!IsIconic(window)&&active()){
   controls::update();rail::settings::pads();
  }
  if(recordAction){
   bool writing=recordAction==1;recordAction=0;
   bool ok=!resumePending&&frames&&(writing?save(false,true):load(false,true));
   if(ok&&(!writing||!slotIndex)){protectedState=false;resumePending=false;untilSave=20;}
   if(ok&&!writing&&refreshApple)refreshApple();
   rail::settings::error=ok?(writing?PCText(L"저장됨"):PCText(L"이어하기")):
    (writing?PCText(L"이 게임은 상태를 저장할 수 없습니다"):PCText(L"기록을 읽지 못했습니다. 게임이 시작된 후 다시 시도하세요."));
   rail::settings::invalidate();
  }
  if(marks::wanted){
   const int want=marks::wanted;marks::wanted=0;
   const auto none=PCText(L"이 게임은 상태를 저장할 수 없습니다");
   if(!frames||resumePending||(systemId=="dos"&&!dosProgram.load()))rail::note(want,PCText(L"게임이 시작된 뒤에 눌러 주세요."));
   else if(want==marks::MARK){
    vector<unsigned char> data;
    if(pack(data)){marks::add(move(data));rail::note(want,PCText(L"마크"));}else rail::note(want,none);
   }else if(want==marks::RECALL&&marks::list.empty())rail::note(want,retro_serialize_size()?PCText(L"아직 마크가 없습니다"):none);
   else if(want==marks::RECALL||marks::undo.kept){
    const int index=marks::next(),count=int(marks::list.size());
    const bool first=want==marks::RECALL&&!marks::chain();
    auto& goal=want==marks::RECALL?marks::list[index]:marks::undo;
    const auto data=marks::get(goal);
    // Where the player is now: for changing their mind, and if the mark cannot be read after all.
    vector<unsigned char> now;marks::Mark here;
    if(first&&data&&pack(now))here=marks::moment(move(now));
    if(data&&unpack(*data)){
     // A DOS game hears of a key only when it goes down or up: what is held at just one of the two moments is told again.
     if(systemId=="dos"&&keyboard.callback)for(unsigned i=1;i<RETROK_LAST;i++){
      const bool was=std::find(goal.keys.begin(),goal.keys.end(),i)!=goal.keys.end(),is=keys[i]!=0;
      if(was!=is){keyboard.callback(was,i,0,0);keyboard.callback(is,i,0,0);}
     }
     paused=false;untilSave=20;manualInput=true;halfBlock.clear();
     if(want==marks::UNDO){marks::undo={};marks::at=-1;rail::note(want,PCText(L"리콜 취소"));}
     else{
      if(first)marks::undo=here;
      marks::went(index);wstring word=PCText(L"리콜");
      if(count>1)word+=L"  "+to_wstring(count-index)+L"/"+to_wstring(count);
      rail::note(want,word);
     }
    }else{
     if(here.kept)unpack(*here.kept);
     if(want==marks::RECALL){marks::list.erase(marks::list.begin()+index);marks::at=-1;}else marks::undo={};
     rail::note(want,PCText(L"저장 기록을 읽을 수 없습니다"));
    }
   }
   next=Clock::now();
  }
  // The new arrangement of the screens is seen at once, also behind the settings and in a paused game.
  if(redraw){redraw=false;if(frames&&(rail::kind||paused)){retro_run();sound.clear();if(rail::kind==114)rail::settings::invalidate();}}
  bool idle=rail::kind||paused||(!qa&&IsIconic(window));
  run.speed(!idle&&(!qa||audioTest));
  if(idle){halfBlock.clear();MsgWaitForMultipleObjects(0,nullptr,FALSE,rail::moving()?max(1,int(chrono::duration_cast<chrono::milliseconds>(rail::nextSlide-Clock::now()).count())):rail::kind==114?20:50,QS_ALLINPUT);next=Clock::now();continue;}
  if(check::on){
   if(check::stage==3)check::every(count+unsigned(4*fps)-check::until);
   else if(check::stage||(check::again&&count<unsigned(4*fps)))check::rest();
   else if(!bootCheck)check::press(count);
  }
  else if(qa&&systemId=="arcade")buttons=count==50?4:count==70?8:0;
  else if(qa&&systemId=="dos"){
   bool press=(count==40||count==70||count==90);
   buttons=press?257:0;
   keys[RETROK_RETURN]=press;
   if(keyboard.callback&&(press||count==41||count==71||count==91))keyboard.callback(press,RETROK_RETURN,press?13:0,0);
  }
  if(qa&&count%50==0){fprintf(stderr,"tick=%d\n",count);fflush(stderr);}
  auto start=Clock::now();
  if(frameTime.callback)frameTime.callback(int64_t(1000000/fps));
  if(bufferStatus.callback)bufferStatus.callback(true,50,false);
  if(arcade()&&!qa){
   if(active()&&!rail::keyboardMode){
    if(controls::update())rail::feedback(PCText(L"조이스틱 연결이 끊겼습니다."));
    for(int p=0;p<2;p++)stick[p]=controls::sample(p);
   }else stick[0]=stick[1]=0;
   arcadeFrame();
  }
  retro_run();
  if(systemId=="psx"&&check::on)loading::now(changes,sound);
  else if(systemId=="psx"&&!fast&&!loading::off&&!(qa&&!audioTest)){
   // At most two thirds of the time of a picture; with an earlier turn's silence dropped, the sound stays as long as the time.
   const auto until=start+chrono::nanoseconds(int64_t(1e9/fps*2/3));
   while(loading::now(changes,sound)&&!buttons&&!resumePending&&Clock::now()<until){sound.clear();loading::skipped++;retro_run();}
  }
  if(bootCheck){
   ++bootTick;
   if(manualInput||touched||buttons||protectedState)bootCheck=false;
   else if(bootTick==120||bootTick==1600){
    auto data=(unsigned char*)retro_get_memory_data(RETRO_MEMORY_SYSTEM_RAM);
    if(!data||retro_get_memory_size(RETRO_MEMORY_SYSTEM_RAM)<0x900)bootCheck=false;
    else if(bootTick==120){sector.assign(data+0x800,data+0x900);bootChanges=changes;}
    else if(changes>bootChanges+2||memcmp(data+0x800,sector.data(),256))bootCheck=false;
    else if(++attempts<gameDisks&&mountDisk(0,(mounted(0)+1)%gameDisks)){
     retro_reset();bootTick=0;untilSave=20;
    }else bootCheck=false;
   }
  }
  // The game waits for its next disk: put it in. Never the empty one, and once around at most
  // until the game reads on. A disk the player chose stays.
  if(diskLook)if(const int seen=diskLook()){
   const int at=mounted(0);
   if(seen==1)more::turns=0;
   else if(more::turns<int(gameDisks)-1&&at>=0&&at<int(gameDisks)&&mountDisk(0,(at+1)%gameDisks)){
    ++more::turns;if(diskForget)diskForget();
    if(window){rail::updateDisc();rail::feedback(rail::discTitle(mounted(0)).c_str());}
   }
  }
  ++beat;
  if(escRelease){sendKey(RETROK_ESCAPE,false);escRelease=false;}
  if(count==0||(frames&&steps.find("picture")==string::npos))step(frames?"picture":"first");
  if(check::on)check::hear(sound);
  if(window&&frames&&!(resumePending&&systemId=="arcade"))reveal();
  queueSound();
  auto finish=Clock::now();++count;
  if(count==30&&!qa&&systemId!="dos"){marks::can=retro_serialize_size()!=0;InvalidateRect(rail::strip,nullptr,FALSE);}
  if(count>30){
   double ms=chrono::duration<double,milli>(finish-start).count();total+=ms;if(ms>longest){longest=ms;slowest=count;}if(ms>100)late++;activeFrames++;
  }
  if(resumePending&&count>=4&&(systemId!="dos"||dosProgram.load())){loaded=load();protectedState=!loaded;resumePending=false;
   if(!loaded)rail::notice(withKey(PCText(L"이전 저장 상태를 읽지 못했습니다. F5로 새로 저장하세요."),5).c_str());
  }
  if(check::on){
   check::turns=count;check::look(pixels,width,height);
   // The PSP core opens a disc on a thread of its own, the first time with its firmware, and gives empty pictures meanwhile.
   if(systemId=="psp"&&!check::first&&!check::stage)Sleep(DWORD(900/fps));
   if(!check::again)check::shoot(pixels,width,height,aspect);check::mean=total/max(1u,activeFrames);check::worst=longest;
   const double played=count/fps,spent=chrono::duration<double>(Clock::now()-testStart).count();
   const bool slow=spent>(check::longer?400:75);
   if(check::again){
    if(!resumePending&&check::back<0){check::back=loaded;check::stage=1;check::until=count+unsigned(4*fps);}
    if(check::stage==1&&count>=check::until)check::stage=0;
    if(played>=8||spent>40)break;
   }else if(!check::stage){
    // Fifty seconds, or what this computer manages in the time. Longer for a game that did not answer.
    if(played>=50+(check::longer?27:10)*check::tries||slow){
     check::part="keep";check::cut=slow;checkMoment.clear();const bool ok=pack(checkMoment);
     check::stateSize=checkMoment.size();check::kept=ok&&persist(folder/"auto.state",checkMoment.data(),checkMoment.size());check::part="play";
     if(check::kept!=1)break;
     check::tries++;check::stage=1;check::until=count+unsigned(4*fps);
     for(auto& c:check::course)c.clear();
    }
   }else if(count>=check::until){
    if(check::stage<3){
     check::part="back";check::rest();check::back=unpack(checkMoment);check::part="play";
     if(check::back!=1)break;
     check::stage++;check::until=count+unsigned(4*fps);
    }else{
     check::judge();check::rest();check::stage=0;
     if(*check::hears=='y'||(*check::hears=='?'&&!check::longer)||check::tries>=(check::longer?8:3)||slow)break;
    }
   }
  }
  if(writer.valid()&&writer.wait_for(chrono::seconds(0))==future_status::ready)flushSave();
  if((!qa||testSeconds)&&!noMoment&&!bootCheck&&!resumePending&&!protectedState&&(untilSave-=1.0/fps)<=0){
   untilSave=20;
   if(!writer.valid()){
    auto startSave=Clock::now();
    bool queued=save(false,false,true);
    if(retro_serialize_size()>16777216)untilSave=60; // 40 MB of a PSP: three times a minute is too much for a drive
    if(testSeconds)fprintf(stderr,"autosave %u %.3f ms ok=%d empty=%u drops=%u\n",count,chrono::duration<double,milli>(Clock::now()-startSave).count(),queued,run.empty.load(),run.lost.load());
   }
  }
  if((qa&&!testSeconds&&!check::on&&count==140)||saveNow){
   saved=save(false,true);saveNow=false;if(saved&&!slotIndex){protectedState=false;resumePending=false;}
   if(!qa)rail::feedback(saved?PCText(L"저장됨"):PCText(L"이 게임은 상태를 저장할 수 없습니다"));
  }
  if((qa&&!testSeconds&&saved&&count==160)||loadNow){
   loaded=load(false,true);loadNow=false;if(loaded){resumePending=false;protectedState=false;}
   if(!qa)rail::feedback(loaded?PCText(L"이어하기"):PCText(L"저장 기록을 읽을 수 없습니다"));
  }
  if(!qa||audioTest||((systemId=="psp"||systemId=="dos")&&!check::on)){
   auto step=chrono::nanoseconds(int64_t(1e9/fps/(fast?2:1)/(1.+run.trimPpm.load()*1e-6)));
   next+=step;
   auto now=Clock::now();
   // Don't throw away two frames of audio lead after a late timer wake.
   // Long interruptions start a new timeline instead of fast forwarding.
   if(now-next>chrono::milliseconds(60))next=now;
   while(rail::moving()&&rail::nextSlide<next){
    run.waitUntil(rail::nextSlide);rail::advance();
   }
   run.waitUntil(next);
  }
 }
 flushSave();marks::clerk.finish();
 run.speed(false);
 if(!exiting&&!result&&!qa&&!noMoment&&!resumePending&&!protectedState&&frames)saved=save();
 life.closingNow();life.target=nullptr;
 mem=retro_get_memory_data(RETRO_MEMORY_SAVE_RAM);memsize=retro_get_memory_size(RETRO_MEMORY_SAVE_RAM);
 if(!exiting&&mem&&memsize)persist(folder/"battery.sav",mem,memsize);
 run.finish();
 if(audioTest)fprintf(stderr,"elapsed %.3f s\n",chrono::duration<double>(Clock::now()-testStart).count());
 fprintf(stderr,"audio_queue_ms %.2f refills %u\n",run.depthSum/max(1u,run.depthCount),run.refills);
 if(window){returnToLibrary(result==23||result==24);DestroyWindow(window);Gdiplus::GdiplusShutdown(rail::token);}
 if(qa&&!check::on&&!pixels.empty())persist(folder/"test.rgb",pixels.data(),pixels.size()*4);
 if(check::leaving&&!pixels.empty()){
  // The last picture and the memory of the computer, to read from them what it says when a game does not start.
  if(!check::seen.empty()){pixels=check::seen;width=check::seenWidth;height=check::seenHeight;}
  const auto ram=(const unsigned char*)retro_get_memory_data(RETRO_MEMORY_SYSTEM_RAM);const unsigned size=ram?unsigned(retro_get_memory_size(RETRO_MEMORY_SYSTEM_RAM)):0,head[]={width,height,size};
  vector<unsigned char> all(sizeof(head)+size_t(width)*height*4+size);memcpy(all.data(),head,sizeof(head));
  memcpy(all.data()+sizeof(head),pixels.data(),min(pixels.size(),size_t(width)*height)*4);if(size)memcpy(all.data()+all.size()-size,ram,size);
  persist(folder/"last.bin",all.data(),all.size());
 }
 check::part="end";
 retro_unload_game();retro_deinit();
 check::over=true;if(check::on)check::write("ok");
 if(more::reset)more::restore();
 ofstream out(folder/"timing.txt");
 out<<"system="<<systemId<<" count="<<count<<" video="<<frames<<" changes="<<changes<<" loading="<<loading::skipped<<"/"<<loading::stood<<"/"<<loading::silent<<"/"<<loading::most<<" resolution="<<width<<"x"<<height<<" signal="<<peak<<" audio="<<audioBlocks<<" empty="<<run.empty.load()<<" skipped="<<run.skipped.load()<<" drops="<<underruns<<" save="<<saved<<" restore="<<loaded<<" mean="<<(total/max(1u,activeFrames))<<" max="<<longest<<" at="<<slowest<<" late="<<late<<" start="<<steps<<"\n";
 return result?result:frames?0:10;
}catch(...){return 11;}
