// VuvoRetro SDL3 controller adapter. Called on the owning thread, during game or input setup only.
#define NOMINMAX
#include <windows.h>
#include <setupapi.h>
#include <cfgmgr32.h>
#include <tlhelp32.h>
#include <SDL3/SDL.h>
#include <algorithm>
#include <map>
#include <sstream>
#include <array>
#include <string>
namespace {
using namespace std;
struct Device {
 SDL_Gamepad *g=nullptr;
 SDL_Joystick *j=nullptr;
 wstring title,id;
 int family=0;
 bool sony=false,x360=false,copy=false;
 Device(SDL_JoystickID n) {
  if(SDL_IsGamepad(n))g=SDL_OpenGamepad(n);
  j=g?SDL_GetGamepadJoystick(g):SDL_OpenJoystick(n);
  if(!j)return;
  sony=g&&SDL_GetJoystickVendor(j)==0x054c;
  x360=SDL_GetJoystickVendor(j)==0x045e&&SDL_GetJoystickProduct(j)==0x028e;
  auto name=g?SDL_GetGamepadName(g):SDL_GetJoystickName(j);
  wchar_t buffer[512]{};
  if(name)MultiByteToWideChar(CP_UTF8,0,name,-1,buffer,512);
  title=wstring(buffer).substr(0,80);
  for(auto& c:title)if(c<32||c==L'|')c=L' ';
  string identity=to_string(SDL_GetJoystickVendor(j))+"."+to_string(SDL_GetJoystickProduct(j))+":";
  if(auto serial=SDL_GetJoystickSerial(j);serial&&*serial)identity+=serial;
  else if(auto path=SDL_GetJoystickPath(j);path&&*path)identity+=path;
  else if(name)identity+=name;
  unsigned long long hash=14695981039346656037ull;
  for(unsigned char c:identity)hash=(hash^c)*1099511628211ull;
  id=to_wstring(hash);
  if(g)switch(SDL_GetGamepadType(g)){
   case SDL_GAMEPAD_TYPE_PS3:case SDL_GAMEPAD_TYPE_PS4:case SDL_GAMEPAD_TYPE_PS5:family=2;break;
   case SDL_GAMEPAD_TYPE_NINTENDO_SWITCH_PRO:case SDL_GAMEPAD_TYPE_NINTENDO_SWITCH_JOYCON_LEFT:
   case SDL_GAMEPAD_TYPE_NINTENDO_SWITCH_JOYCON_RIGHT:case SDL_GAMEPAD_TYPE_NINTENDO_SWITCH_JOYCON_PAIR:family=3;break;
   default: family=1;
  }
 }
 ~Device(){if(g)SDL_CloseGamepad(g);else if(j)SDL_CloseJoystick(j);}
 void sample(wostringstream& out){
  if(!j||!SDL_JoystickConnected(j))return;
  int hat=0,axis[8]{};unsigned long long bits=0;
  if(g){
   const SDL_GamepadButton b[]={SDL_GAMEPAD_BUTTON_SOUTH,SDL_GAMEPAD_BUTTON_EAST,SDL_GAMEPAD_BUTTON_WEST,SDL_GAMEPAD_BUTTON_NORTH,
    SDL_GAMEPAD_BUTTON_LEFT_SHOULDER,SDL_GAMEPAD_BUTTON_RIGHT_SHOULDER,SDL_GAMEPAD_BUTTON_INVALID,SDL_GAMEPAD_BUTTON_INVALID,
    SDL_GAMEPAD_BUTTON_BACK,SDL_GAMEPAD_BUTTON_START,SDL_GAMEPAD_BUTTON_LEFT_STICK,SDL_GAMEPAD_BUTTON_RIGHT_STICK,
    SDL_GAMEPAD_BUTTON_DPAD_UP,SDL_GAMEPAD_BUTTON_DPAD_DOWN,SDL_GAMEPAD_BUTTON_DPAD_LEFT,SDL_GAMEPAD_BUTTON_DPAD_RIGHT,
    SDL_GAMEPAD_BUTTON_MISC1,SDL_GAMEPAD_BUTTON_LEFT_PADDLE1,SDL_GAMEPAD_BUTTON_RIGHT_PADDLE1,SDL_GAMEPAD_BUTTON_LEFT_PADDLE2,SDL_GAMEPAD_BUTTON_RIGHT_PADDLE2};
   for(int i=0;i<int(size(b));i++)if(b[i]!=SDL_GAMEPAD_BUTTON_INVALID&&SDL_GetGamepadButton(g,b[i]))bits|=1ull<<i;
   for(int i=0;i<6;i++)axis[i]=SDL_GetGamepadAxis(g,SDL_GamepadAxis(i));
   if(axis[4]>14000)bits|=64;if(axis[5]>14000)bits|=128;
  }else{
   int count=min(64,SDL_GetNumJoystickButtons(j));
   for(int i=0;i<count;i++)if(SDL_GetJoystickButton(j,i))bits|=1ull<<i;
   for(int i=0;i<min(8,SDL_GetNumJoystickAxes(j));i++)axis[i]=SDL_GetJoystickAxis(j,i);
   constexpr int dir[]={0,1,3,2,5,0,4,0,7,8,0,0,6,0,0,0};
   if(SDL_GetNumJoystickHats(j))hat=dir[SDL_GetJoystickHat(j,0)&15];
  }
  out<<id<<L'|'<<title<<L'|'<<(g?1:0)<<L'|'<<bits<<L'|'<<hat;
  for(auto a:axis)out<<L'|'<<clamp(a,-32767,32767);
  out<<L'|'<<family<<L'|'<<int(SDL_GetJoystickConnectionState(j))<<L'\n';
 }
};
map<SDL_JoystickID,Device> pads;
bool started=false;ULONGLONG refresh=0;
bool running(const wchar_t* exe){
 HANDLE list=CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS,0);if(list==INVALID_HANDLE_VALUE)return false;
 PROCESSENTRY32W e{};e.dwSize=sizeof(e);bool found=false;
 for(BOOL ok=Process32FirstW(list,&e);ok&&!found;ok=Process32NextW(list,&e))found=!_wcsicmp(e.szExeFile,exe);
 CloseHandle(list);return found;
}
// Xbox 360 pads present: {made by the ViGEm bus, real ones}.
array<int,2> xboxPads(){
 array<int,2> n{};
 HDEVINFO set=SetupDiGetClassDevsW(nullptr,L"USB",nullptr,DIGCF_ALLCLASSES|DIGCF_PRESENT);
 if(set==INVALID_HANDLE_VALUE)return n;
 SP_DEVINFO_DATA d{};d.cbSize=sizeof(d);
 for(DWORD i=0;SetupDiEnumDeviceInfo(set,i,&d);i++){
  wchar_t id[256]{};if(!SetupDiGetDeviceInstanceIdW(set,&d,id,256,nullptr))continue;
  constexpr wchar_t want[]=L"USB\\VID_045E&PID_028E\\";
  if(_wcsnicmp(id,want,size(want)-1))continue;
  DEVINST parent=0;wchar_t service[64]{};ULONG bytes=sizeof(service)-sizeof(wchar_t);
  bool made=CM_Get_Parent(&parent,d.DevInst,0)==CR_SUCCESS&&
   CM_Get_DevNode_Registry_PropertyW(parent,CM_DRP_SERVICE,nullptr,service,&bytes,0)==CR_SUCCESS&&!_wcsicmp(service,L"ViGEmBus");
  n[made?0:1]++;
 }
 SetupDiDestroyDeviceInfoList(set);return n;
}
// DS4Windows shows a Sony pad a second time as an Xbox 360 pad. One pad must not fill both
// players: keep the real one. Anything unclear (a real Xbox 360 pad too) stays listed.
void markCopies(){
 int sony=0,x360=0;
 for(auto& p:pads){p.second.copy=false;sony+=p.second.sony;x360+=p.second.x360;}
 if(!sony||!x360)return;
 auto n=xboxPads();
 if(n[1]||n[0]!=x360||x360>sony||!running(L"DS4Windows.exe"))return;
 for(auto& p:pads)p.second.copy=p.second.x360;
}
void stop(){
 pads.clear();refresh=0;
 if(started)SDL_QuitSubSystem(SDL_INIT_GAMEPAD);
 started=false;
}
}
extern "C" __declspec(dllexport) int __stdcall ReadControllers(wchar_t* dest,int capacity) noexcept {
 try{
  if(!capacity){stop();return 0;}
  if(!started){
   SDL_SetHint(SDL_HINT_JOYSTICK_HIDAPI_PS3,"1");
   SDL_SetHint(SDL_HINT_JOYSTICK_HIDAPI_PS3_SIXAXIS_DRIVER,"1");
   SDL_SetHint(SDL_HINT_JOYSTICK_HIDAPI_JOY_CONS,"1");
   SDL_SetHint(SDL_HINT_JOYSTICK_HIDAPI_SWITCH,"1");
   SDL_SetHint(SDL_HINT_JOYSTICK_ALLOW_BACKGROUND_EVENTS,"1");
   if(!SDL_InitSubSystem(SDL_INIT_GAMEPAD))return -1;
   SDL_SetGamepadEventsEnabled(false);SDL_SetJoystickEventsEnabled(false);
   started=true;
  }
  SDL_UpdateJoysticks();
  ULONGLONG now=GetTickCount64();
  if(now>=refresh){
   refresh=now+350;
   bool changed=false;int count=0;auto ids=SDL_GetJoysticks(&count);
   if(ids){
    for(auto it=pads.begin();it!=pads.end();)if(!it->second.j||!SDL_JoystickConnected(it->second.j)){it=pads.erase(it);changed=true;}else ++it;
    for(int i=0;i<count&&pads.size()<16;i++){
     auto [it,added]=pads.try_emplace(ids[i],ids[i]); // construct mapped or raw exactly once
     if(added){
      changed=true;
      auto& d=it->second;
      auto base=d.id;int suffix=0;
      while(any_of(pads.begin(),pads.end(),[&](auto& x){return &x.second!=&d&&x.second.id==d.id;}))d.id=base+to_wstring(++suffix);
     }
    }
    SDL_free(ids);
    if(changed)markCopies();
   }
  }
  wostringstream out;
  for(auto& item:pads)if(!item.second.copy)item.second.sample(out);
  auto data=out.str();if(capacity<=int(data.size())||!dest)return -1;
  copy(data.c_str(),data.c_str()+data.size()+1,dest);return int(data.size());
 }catch(...){return -1;}
}