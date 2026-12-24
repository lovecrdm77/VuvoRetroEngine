// VuvoRetro Engine: the keyboard, the joystick and the disks of the computers (MSX, Apple II, DOS).
// Copyright (C) 2026 GNSOFTECH. GPL-3.0-or-later.
#pragma once
#include <commdlg.h>
#pragma comment(lib,"comdlg32.lib")
static bool persist(const fs::path&,const void*,size_t);

// Function keys a computer has belong to its games. Ours are pressed together with Ctrl there.
static bool gameHasKey(int n){return systemId=="dos"?n<=10:systemId=="msx"&&n<=5;}
static wstring fkey(int n){return (gameHasKey(n)?L"Ctrl+F":L"F")+to_wstring(n);}
static wstring withKey(wstring text,int n){
 const auto plain=L"F"+to_wstring(n);auto at=text.find(plain);
 if(at!=wstring::npos)text.replace(at,plain.size(),fkey(n));
 return text;
}

// MSX and Apple II: the numeric keypad is the joystick, 0 and . are its buttons. The keys are known by
// their place, so Num Lock makes no difference and the arrow keys stay keys of the computer.
namespace keypad { // held: in Engine.cpp, let go of with all other keys
static int at(LPARAM lp){
 static const int place[]={0x48,0x50,0x4b,0x4d,0x47,0x49,0x4f,0x51,0x52,0x53,0x4c};
 if((systemId!="msx"&&systemId!="apple2")||(lp&(1L<<24)))return -1;
 for(int i=0;i<11;i++)if(((lp>>16)&255)==place[i])return i;
 return -1;
}
static void press(int i,bool down){held=down?held|1u<<i:held&~(1u<<i);}
static unsigned mask(){
 // 8 2 4 6, the corners 7 9 1 3, 0, . and 5, which lets go of nothing and is not typed
 static const unsigned what[]={16,32,64,128,16|64,16|128,32|64,32|128,1u<<RETRO_DEVICE_ID_JOYPAD_A,1u<<RETRO_DEVICE_ID_JOYPAD_B,0};
 unsigned m=0;for(int i=0;i<11;i++)if(held>>i&1)m|=what[i];
 if((m&48)==48)m&=~48u;if((m&192)==192)m&=~192u;
 return m;
}
}

static unsigned keyOf(WPARAM k,LPARAM lp){
 const bool second=(lp&(1L<<24))!=0;const unsigned place=(lp>>16)&255;
 static const unsigned pad[]={RETROK_KP7,RETROK_KP8,RETROK_KP9,RETROK_KP_MINUS,RETROK_KP4,RETROK_KP5,RETROK_KP6,RETROK_KP_PLUS,RETROK_KP1,RETROK_KP2,RETROK_KP3,RETROK_KP0,RETROK_KP_PERIOD};
 if(!second&&place>=0x47&&place<=0x53)return pad[place-0x47];
 if(k>='A'&&k<='Z')return unsigned(k+32);
 if(k>='0'&&k<='9')return unsigned(k);
 if(k>=VK_NUMPAD0&&k<=VK_NUMPAD9)return RETROK_KP0+unsigned(k-VK_NUMPAD0);
 if(k>=VK_F1&&k<=VK_F12)return RETROK_F1+unsigned(k-VK_F1);
 const bool apple=systemId=="apple2",msx=systemId=="msx";
 switch(k){
 case VK_LEFT:return RETROK_LEFT;case VK_RIGHT:return RETROK_RIGHT;case VK_UP:return RETROK_UP;case VK_DOWN:return RETROK_DOWN;
 case VK_BACK:return RETROK_BACKSPACE;case VK_TAB:return RETROK_TAB;case VK_SPACE:return RETROK_SPACE;
 case VK_RETURN:return second&&!apple?RETROK_KP_ENTER:RETROK_RETURN;
 case VK_SHIFT:return place==0x36?RETROK_RSHIFT:RETROK_LSHIFT;
 case VK_CONTROL:return second&&!msx?RETROK_RCTRL:RETROK_LCTRL;
 case VK_MENU:return second&&!msx?RETROK_RALT:RETROK_LALT;
 // the same two keys on a Korean keyboard
 case VK_HANJA:return msx?RETROK_LCTRL:RETROK_RCTRL;case VK_HANGUL:return msx?RETROK_LALT:RETROK_RALT;
 case VK_INSERT:return RETROK_INSERT;case VK_DELETE:return RETROK_DELETE;
 case VK_PRIOR:return RETROK_PAGEUP;case VK_NEXT:return RETROK_PAGEDOWN;
 // this core restarts the Apple II with one and writes its settings with the other
 case VK_HOME:return apple?0:RETROK_HOME;case VK_END:return apple?0:RETROK_END;
 case VK_CAPITAL:return RETROK_CAPSLOCK;case VK_NUMLOCK:return RETROK_NUMLOCK;case VK_SCROLL:return RETROK_SCROLLOCK;
 case VK_MULTIPLY:return RETROK_KP_MULTIPLY;case VK_DIVIDE:return RETROK_KP_DIVIDE;case VK_ADD:return RETROK_KP_PLUS;case VK_SUBTRACT:return RETROK_KP_MINUS;case VK_DECIMAL:return RETROK_KP_PERIOD;
 case VK_OEM_PERIOD:return '.';case VK_OEM_COMMA:return ',';case VK_OEM_MINUS:return '-';case VK_OEM_PLUS:return '=';
 case VK_OEM_1:return ';';case VK_OEM_2:return '/';case VK_OEM_3:return 96;case VK_OEM_4:return '[';case VK_OEM_5:return 92;case VK_OEM_6:return ']';case VK_OEM_7:return 39;
 case VK_OEM_102:return RETROK_LESS;
 }
 return 0;
}
// What the key writes on the player's own keyboard: the Apple II takes signs from here.
static unsigned letterOf(WPARAM k,LPARAM lp,unsigned code){
 BYTE state[256];wchar_t text[8]{};
 if(GetKeyboardState(state)&&ToUnicode(UINT(k),(lp>>16)&255,state,text,8,4)==1&&text[0]>=32&&text[0]<127)return text[0];
 return code<128?code:0;
}
static uint16_t modifiers(){
 return uint16_t((GetKeyState(VK_SHIFT)<0?RETROKMOD_SHIFT:0)|(GetKeyState(VK_CONTROL)<0?RETROKMOD_CTRL:0)|
  (GetKeyState(VK_MENU)<0?RETROKMOD_ALT:0)|(GetKeyState(VK_CAPITAL)&1?RETROKMOD_CAPSLOCK:0));
}

// The disks of a game: its own, an empty one to save on (blank.dsk, from the library), then those the
// player adds. These are kept with the saves of the game: ownNN.ext and their names in own.txt.
static unsigned gameDisks;
static bool blankDisk;
static unsigned realDisks(){return blankDisk?gameDisks:diskCount();}
namespace more {
static fs::path folder;
static vector<wstring> names;
static int wanted;     // the drive a disk is being chosen for, from 1
static bool reset;     // start again with the disks as they came
static int turns;      // disks put in by itself since the game last read on

static wstring wide(const string& s){
 for(UINT page:{UINT(CP_UTF8),GetOEMCP(),UINT(949)}){
  const DWORD how=page==CP_UTF8||page==949?MB_ERR_INVALID_CHARS:0;
  int n=MultiByteToWideChar(page,how,s.data(),int(s.size()),nullptr,0);
  if(n>0){wstring t(n,L' ');MultiByteToWideChar(page,how,s.data(),int(s.size()),t.data(),n);return t;}
 }
 return L"";
}
static wstring lower(wstring s){for(auto& c:s)c=towlower(c);return s;}
static bool known(const wstring& ext){
 static const vector<wstring> msx={L".dsk",L".di1",L".di2",L".360",L".720"},apple={L".dsk",L".do",L".po",L".nib",L".woz",L".2mg",L".2img"};
 const auto& all=systemId=="msx"?msx:apple;return find(all.begin(),all.end(),ext)!=all.end();
}
static bool fits(const wstring& ext,const vector<unsigned char>& d){
 const size_t n=d.size();
 if(systemId=="msx")return n%512==0&&n>=163840&&n<=1474560;
 if(ext==L".woz")return n>1536&&!memcmp(d.data(),"WOZ",3);
 if(ext==L".2mg"||ext==L".2img")return n>64&&!memcmp(d.data(),"2IMG",4);
 if(ext==L".nib")return n==232960||n==223440;
 return n>=143105&&n<=163840;
}

// The deflate method of ZIP files (RFC 1951). The file may be anything, so every step is checked.
class Inflate {
 const unsigned char *in,*end;unsigned long long bits=0;int have=0;size_t limit;
 struct Tree{unsigned short count[16]{},symbol[288]{};};
 int take(int n){
  while(have<n){if(in==end)throw 1;bits|=(unsigned long long)*in++<<have;have+=8;}
  int v=int(bits&((1ull<<n)-1));bits>>=n;have-=n;return v;
 }
 static Tree plant(const unsigned char* length,int n){
  Tree t;for(int i=0;i<n;i++)t.count[length[i]]++;
  int left=1;for(int i=1;i<16;i++){left=left*2-t.count[i];if(left<0)throw 1;}
  int start[16]{};for(int i=1;i<15;i++)start[i+1]=start[i]+t.count[i];
  for(int i=0;i<n;i++)if(length[i])t.symbol[start[length[i]]++]=(unsigned short)i;
  t.count[0]=0;return t;
 }
 int next(const Tree& t){
  int code=0,first=0,index=0;
  for(int i=1;i<16;i++){
   code|=take(1);const int n=t.count[i];
   if(code-n<first)return t.symbol[index+code-first];
   index+=n;first=(first+n)<<1;code<<=1;
  }
  throw 1;
 }
 void block(const Tree& letters,const Tree& distances){
  static const short base[]={3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258},
   extra[]={0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0},
   reach[]={1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577},
   spread[]={0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13};
  for(;;){
   int s=next(letters);
   if(s==256)return;
   if(s<256){if(out.size()>=limit)throw 1;out.push_back((unsigned char)s);continue;}
   if((s-=257)>=29)throw 1;
   int n=base[s]+take(extra[s]);s=next(distances);if(s>=30)throw 1;
   const size_t back=size_t(reach[s])+take(spread[s]);
   if(back>out.size()||out.size()+n>limit)throw 1;
   while(n--)out.push_back(out[out.size()-back]);
  }
 }
public:
 vector<unsigned char> out;
 Inflate(const unsigned char* data,size_t n,size_t size):in(data),end(data+n),limit(size){
  out.reserve(size);
  bool last;
  do{
   last=take(1)!=0;const int kind=take(2);
   if(!kind){
    bits=0;have=0;if(end-in<4)throw 1;
    const size_t n=in[0]|in[1]<<8;if((n^0xffff)!=size_t(in[2]|in[3]<<8)||size_t(end-in-4)<n||out.size()+n>limit)throw 1;
    out.insert(out.end(),in+4,in+4+n);in+=4+n;
   }else if(kind==1){
    unsigned char a[288],b[30];for(int i=0;i<288;i++)a[i]=i<144?8:i<256?9:i<280?7:8;memset(b,5,30);
    block(plant(a,288),plant(b,30));
   }else if(kind==2){
    static const unsigned char order[]={16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15};
    const int a=take(5)+257,b=take(5)+1,c=take(4)+4;unsigned char length[320]{};
    if(a>286||b>30)throw 1;
    for(int i=0;i<c;i++)length[order[i]]=(unsigned char)take(3);
    const Tree tree=plant(length,19);memset(length,0,sizeof(length));
    for(int i=0;i<a+b;){
     int s=next(tree);
     if(s<16){length[i++]=(unsigned char)s;continue;}
     if(s==16&&!i)throw 1;
     const unsigned char v=s==16?length[i-1]:0;int n=s==16?3+take(2):s==17?3+take(3):11+take(7);
     if(i+n>a+b)throw 1;while(n--)length[i++]=v;
    }
    block(plant(length,a),plant(length+a,b));
   }else throw 1;
  }while(!last);
  if(out.size()!=size)throw 1;
 }
};
struct Disk{wstring name,ext;vector<unsigned char> data;};
static void unzip(const vector<unsigned char>& z,vector<Disk>& found){
 auto u16=[&](size_t i){return i+2<=z.size()?unsigned(z[i]|z[i+1]<<8):throw 1;};
 auto u32=[&](size_t i){return size_t(u16(i))|size_t(u16(i+2))<<16;};
 if(z.size()<22)return;
 size_t tail=z.size()-22,stop=tail>65535?tail-65535:0;
 while(u32(tail)!=0x06054b50){if(tail==stop)return;--tail;}
 size_t at=u32(tail+16);
 for(unsigned i=0,n=u16(tail+10);i<n&&found.size()<16;i++){
  if(u32(at)!=0x02014b50)return;
  const unsigned flags=u16(at+8),method=u16(at+10),length=u16(at+28);
  const size_t packed=u32(at+20),size=u32(at+24),head=u32(at+42),name=at+46;
  at+=46+length+u16(at+30)+u16(at+32);
  if(at>z.size()||(flags&1)||(method&&method!=8)||size>4194304)continue;
  const fs::path path(wide(string(z.begin()+name,z.begin()+name+length)));
  Disk d{path.stem().wstring(),lower(path.extension().wstring())};
  if(!known(d.ext)||u32(head)!=0x04034b50)continue;
  const size_t start=head+30+u16(head+26)+u16(head+28);
  if(start>z.size()||packed>z.size()-start)continue;
  if(method)try{d.data=Inflate(z.data()+start,packed,size).out;}catch(int){continue;}
  else d.data.assign(z.begin()+start,z.begin()+start+packed);
  if(fits(d.ext,d.data))found.push_back(move(d));
 }
 sort(found.begin(),found.end(),[](const Disk& a,const Disk& b){return CompareStringEx(LOCALE_NAME_USER_DEFAULT,LINGUISTIC_IGNORECASE|SORT_DIGITSASNUMBERS,a.name.c_str(),-1,b.name.c_str(),-1,nullptr,nullptr,0)==CSTR_LESS_THAN;});
}
static vector<Disk> open(const fs::path& file){
 vector<Disk> found;error_code ec;const auto n=fs::file_size(file,ec);if(ec||!n||n>64*1048576)return found;
 vector<unsigned char> data(size_t(n),0);ifstream f(file,ios::binary);if(!f.read((char*)data.data(),data.size()))return found;
 const auto ext=lower(file.extension().wstring());
 if(ext==L".zip")try{unzip(data,found);}catch(int){}
 else if(known(ext)&&fits(ext,data))found.push_back({file.stem().wstring(),ext,move(data)});
 return found;
}
// The file window of Windows also loads what other programs added to it, and asks the network drives. It
// runs in a second process: what goes wrong there does not touch the game. This is that process. It
// writes the length of its answer and the names, one per line.
static int dialog(HWND owner){
 SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
 vector<wchar_t> name(65536,0);wstring filter=PCText(L"디스크 파일");filter+=L'\0';
 filter+=systemId=="msx"?L"*.dsk;*.di1;*.di2;*.360;*.720;*.zip":L"*.dsk;*.do;*.po;*.nib;*.woz;*.2mg;*.2img;*.zip";filter+=L'\0';
 OPENFILENAMEW o{};o.lStructSize=sizeof(o);o.hwndOwner=owner;o.lpstrFilter=filter.c_str();o.lpstrFile=name.data();o.nMaxFile=DWORD(name.size());
 o.lpstrInitialDir=_wgetenv(L"VUVO_FOLDER");
 o.Flags=OFN_EXPLORER|OFN_ALLOWMULTISELECT|OFN_FILEMUSTEXIST|OFN_PATHMUSTEXIST|OFN_HIDEREADONLY|OFN_NOCHANGEDIR;
 wstring all;
 if(GetOpenFileNameW(&o)){
  const fs::path first=name.data();const wchar_t* p=name.data()+wcslen(name.data())+1;
  if(!*p)all=first.wstring()+L"\n";
  else for(;*p;p+=wcslen(p)+1)all+=(first/p).wstring()+L"\n";
 }
 DWORD n=DWORD(all.size()*2),done;const auto out=GetStdHandle(STD_OUTPUT_HANDLE);
 WriteFile(out,&n,4,&done,nullptr);WriteFile(out,all.data(),n,&done,nullptr);
 return 0;
}
static vector<fs::path> choose(){
 vector<fs::path> files;
 SECURITY_ATTRIBUTES share{sizeof(share),nullptr,TRUE};HANDLE in=nullptr,out=nullptr;
 if(!CreatePipe(&in,&out,&share,1<<18))return files;
 SetHandleInformation(in,HANDLE_FLAG_INHERIT,0);
 wchar_t self[32768];GetModuleFileNameW(nullptr,self,32768);
 wstring line=wstring(L"\"")+self+L"\" --disks "+to_wstring(UINT_PTR(window))+L" "+wide(systemId);
 STARTUPINFOW start{};start.cb=sizeof(start);start.dwFlags=STARTF_USESTDHANDLES;start.hStdOutput=out;
 PROCESS_INFORMATION other{};
 const bool ok=CreateProcessW(self,line.data(),nullptr,nullptr,TRUE,0,nullptr,nullptr,&start,&other)!=0;
 CloseHandle(out);
 if(ok){
  AllowSetForegroundWindow(other.dwProcessId);
  string got;DWORD n=0;
  while(!requestExit&&!life.closeRequested()){
   life.pulse();
   MsgWaitForMultipleObjects(0,nullptr,FALSE,40,QS_ALLINPUT);
   MSG msg;while(PeekMessageW(&msg,nullptr,0,0,PM_REMOVE)){TranslateMessage(&msg);DispatchMessageW(&msg);}
   if(!PeekNamedPipe(in,nullptr,0,nullptr,&n,nullptr))break;
   if(n){const auto at=got.size();got.resize(at+n);if(!ReadFile(in,got.data()+at,n,&n,nullptr))break;got.resize(at+n);}
   if(got.size()>=4&&got.size()-4>=*(const DWORD*)got.data()){
    wstring all((const wchar_t*)(got.data()+4),(got.size()-4)/2),one;
    for(wchar_t c:all)if(c==L'\n'){files.push_back(one);one.clear();}else one+=c;
    break;
   }
  }
  if(files.empty())TerminateProcess(other.hProcess,0);
  CloseHandle(other.hThread);CloseHandle(other.hProcess);
  EnableWindow(window,TRUE);SetForegroundWindow(window);SetFocus(window);
 }
 CloseHandle(in);
 return files;
}
static int choices(){return blankDisk?int(gameDisks)+1:int(gameDisks);} // the first of the player's
static bool enter(const fs::path& file){
 if(!disks.add_image_index||!disks.replace_image_index||!disks.set_eject_state)return false;
 const int at=mounted(0);
 disks.set_eject_state(true);
 bool ok=disks.add_image_index();
 if(ok){
  const auto path=file.generic_u8string();retro_game_info g{};g.path=path.c_str();
  ok=disks.replace_image_index(diskCount()-1,&g);
 }
 if(at>=0)mountDisk(0,at);
 return ok;
}
static fs::path place(size_t n,const wstring& ext){wchar_t t[16];swprintf_s(t,L"own%02u",unsigned(n+1));return folder/(t+ext);}
// Those of an earlier day, in the same order.
static void load(){
 names.clear();if(!blankDisk)return;
 ifstream f(folder/"own.txt",ios::binary);string line;
 while(names.size()<40&&getline(f,line)){
  const auto bar=line.find('|');if(bar==string::npos)break;
  if(!enter(place(names.size(),wide(line.substr(0,bar)))))break;
  names.push_back(wide(line.substr(bar+1)));
 }
}
// The number of the first new disk, or -1.
static int add(){
 const auto files=choose();
 vector<Disk> found;for(auto& file:files)for(auto& d:open(file))if(found.size()<16)found.push_back(move(d));
 error_code ec;fs::current_path(folder,ec);
 string list;{ifstream f(folder/"own.txt",ios::binary);list.assign(istreambuf_iterator<char>(f),{});}
 int first=files.empty()?-1:-2; // -1 nothing chosen, -2 nothing usable in it
 for(auto& d:found){
  if(names.size()>=40)break;
  const wstring ext=systemId=="msx"?L".dsk":d.ext;const auto file=place(names.size(),ext);
  for(auto& c:d.name)if(c<32)c=L' ';
  if(!persist(file,d.data.data(),d.data.size())||!enter(file))break;
  auto utf8=[](const wstring& s){return fs::path(s).u8string();};
  list+=utf8(ext)+"|"+utf8(d.name.substr(0,120))+"\n";
  if(!persist(folder/"own.txt",list.data(),list.size()))break;
  names.push_back(d.name.substr(0,120));
  if(first<0)first=choices()+int(names.size())-1;
 }
 return first;
}
// What a game wrote on its disks and on the empty one goes aside, one step back.
static void restore(){
 vector<fs::path> files;error_code ec;
 for(auto& e:fs::directory_iterator(folder,ec)){
  const auto n=e.path().filename().wstring();
  if((n.compare(0,4,L"side")&&n.compare(0,9,L"blank.dsk"))||e.path().extension()==L".before")continue;
  files.push_back(e.path());
 }
 for(auto& f:files){auto to=f;to+=L".before";MoveFileExW(f.c_str(),to.c_str(),MOVEFILE_REPLACE_EXISTING);}
}
}
