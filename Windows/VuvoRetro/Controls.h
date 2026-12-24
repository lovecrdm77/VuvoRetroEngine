// Input profiles are resolved by the PC settings page before each launch.
// Buttons 1..64, signed axes 65..80, hat 81..84, standard directions 85..88.
namespace controls {
struct Pad {
 wstring id,name;bool standard=false;unsigned long long bits=0;int hat=0,axis[8]{};
 bool down(int code,int dz)const{
  if(code<=0)return false;
  if(code<=64)return (bits>>(code-1))&1;
  if(code<=80){int k=code-65;return axis[k/2]*(k%2?1:-1)>dz;}
  if(code>88)return false;
  int dir=(code-81)%4;
  int d[]={1,5,7,3},delta=abs(hat-d[dir]);
  if(hat&&(delta<=1||delta==7))return true;
  if(code<=84)return false;
  if(standard&&down(13+dir,dz))return true;
  int v=axis[dir<2?1:0]*(dir%2?1:-1);
  return v>dz&&v*5>=abs(axis[dir<2?0:1])*2;
 }
};
static int vk[2][16],binding[2][16],dz[2],sticks[2][4];
static wstring fixedId[2],autoId[2];
static Pad state[2];
static bool linked[2];
static vector<Pad> connected;
static fs::path profile;
static int fallbackNumber(int p,int index,bool useArcade){
 int normal[]={90,65,160,13,38,40,37,39,88,83,67,86,81,87,69,82};
 int first[]={164,160,53,49,38,40,37,39,162,32,90,88,0,0,0,0};
 int second[]={83,87,54,50,82,70,68,71,65,81,0,0,0,0,0,0};
 int buttons[]={1,3,9,10,85,86,87,88,2,4,5,6,7,8,11,12};
 if(index==0)return 0;if(index==1)return 24;
 if(index<18)return useArcade?(p?second:first)[index-2]:(p?0:normal[index-2]);
 return index<34?buttons[index-18]:index-34;
}
static string fallback(int p,int i,bool useArcade){return to_string(fallbackNumber(p,i,useArcade));}
static void read(){
 ifstream f(profile);
 auto take=[&](int fallback,int cap){int value;return (f>>value)&&value>=0&&value<=cap?value:fallback;};
 for(int p=0;p<2;p++){
  string id;f>>id;fixedId[p]=id.empty()||id=="0"?L"":wstring(id.begin(),id.end());
  dz[p]=clamp(take(24,75),5,75)*32767/100;
  for(int i=0;i<16;i++)vk[p][i]=take(fallbackNumber(p,i+2,arcade()),255);
  for(int i=0;i<16;i++)binding[p][i]=take(fallbackNumber(p,i+18,false),88);
  for(int i=0;i<4;i++)sticks[p][i]=take(i,7);
  if(!fixedId[p].empty())autoId[p].clear();
 }
}
static wstring keyName(int v){
 if(!v)return L"—";
 if(v>=48&&v<=90)return wstring(1,wchar_t(v));
 if(v>=37&&v<=40)return wstring(1,L"←↑→↓"[v-37]);
 if(v==VK_LCONTROL)return L"Ctrl";if(v==VK_LMENU)return L"Alt";if(v==VK_LSHIFT)return L"Shift";
 wchar_t key[64]{};GetKeyNameTextW(MapVirtualKeyW(v,MAPVK_VK_TO_VSC_EX)<<16,key,64);return key;
}
static wstring badge(int p,int i){
 wstring name=i==2?PCText(L"동전 5"):PCText(L"시작 1");
 auto n=name.rfind(i==2?L'5':L'1');if(n!=wstring::npos)name.replace(n,1,keyName(vk[p][i]));
 return name;
}
static wstring names(int p){
 wstring s=(p?L"2P   ":L"1P   ");
 if(arcade())s+=badge(p,2)+L"  "+badge(p,3)+L"    ";
 for(int i:{4,5,6,7})s+=keyName(vk[p][i])+L" ";
 s+=L"\n";
 if(arcade()){
  int n=0;for(int i:{8,0,9,1,10,11})s+=to_wstring(++n)+L"·"+keyName(vk[p][i])+L"  ";
 }else{
  for(int i:{0,8,1,9,10,11})s+=wstring(1,L"BY      AXLR"[i])+L"·"+keyName(vk[p][i])+L"  ";
  s+=L"\n"+wstring(PCText(L"시작 · 선택"))+L"   "+keyName(vk[p][3])+L" · "+keyName(vk[p][2]);
 }
 return s;
}
static void assign(const vector<Pad>& pads){
 for(int p=0;p<2;p++){
  state[p]={};
  auto want=fixedId[p].empty()?autoId[p]:fixedId[p];
  auto other=fixedId[1-p].empty()?autoId[1-p]:fixedId[1-p];
  if(fixedId[p].empty()&&want==fixedId[1-p])want=autoId[p]=L"";
  for(auto& pad:pads){
   if(pad.id==other&&fixedId[p].empty())continue;
   if(!want.empty()&&pad.id!=want)continue;
   if(p&&pad.id==state[0].id)continue;
   state[p]=pad;if(fixedId[p].empty())autoId[p]=pad.id;break;
  }
 }
}
static bool update(){
 using Fn=int(WINAPI*)(wchar_t*,int);
 static HMODULE lib=LoadLibraryExW((fs::u8path(base)/"VuvoPads.dll").c_str(),nullptr,LOAD_LIBRARY_SEARCH_SYSTEM32|LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR);
 static Fn get=lib?(Fn)GetProcAddress(lib,"ReadControllers"):nullptr;
 wchar_t buf[8192];vector<Pad> list;
 if(get&&get(buf,8192)>=0){
  wistringstream lines(buf);wstring line;
  while(getline(lines,line)){
   wistringstream row(line);Pad d;wstring title;
   getline(row,d.id,L'|');getline(row,title,L'|');d.name=title;
   wchar_t x;row>>d.standard>>x>>d.bits>>x>>d.hat;
   for(auto& a:d.axis)row>>x>>a;
   if(row)list.push_back(d);
  }
 }else{
  // Only fall back when SDL3 itself is unavailable.
  for(int i=0;i<4;i++){
   XINPUT_STATE raw{};if(XInputGetState(i,&raw))continue;
   auto g=raw.Gamepad;Pad d;d.id=to_wstring(1+i);d.standard=true;
   const WORD bits[]={4096,8192,16384,32768,256,512,0,0,32,16,64,128,1,2,4,8};
   for(int k=0;k<16;k++)if(g.wButtons&bits[k])d.bits|=1ull<<k;
   if(g.bLeftTrigger>70)d.bits|=64;if(g.bRightTrigger>70)d.bits|=128;
   d.axis[0]=g.sThumbLX;d.axis[1]=-g.sThumbLY;d.axis[2]=g.sThumbRX;d.axis[3]=-g.sThumbRY;list.push_back(d);
  }
 }
 connected=move(list);assign(connected);bool gone=false;
 for(int p=0;p<2;p++){
  bool now=!state[p].id.empty();if(!now&&linked[p])gone=true;linked[p]=now;
 }
 return gone;
}
static unsigned sample(int p){
 unsigned mask=0;
 for(int i=0;i<16;i++){
  int k=vk[p][i];
  if((!arcade()&&!guestEsc()&&k&&GetAsyncKeyState(k)&0x8000)||state[p].down(binding[p][i],dz[p]))mask|=1u<<i;
 }
 if((mask&48)==48)mask&=~48;if((mask&192)==192)mask&=~192;
 return mask;
}
static int16_t analog(unsigned player,unsigned idx,unsigned id){
 if(idx==RETRO_DEVICE_INDEX_ANALOG_BUTTON&&id<16){
  int k=binding[player][id];
  if(state[player].standard&&(k==7||k==8))return int16_t(state[player].axis[k-3]);
  return state[player].down(k,dz[player])?32767:0;
 }
 if(idx>1||id>1)return 0;
 const auto& a=state[player].axis;int x=a[sticks[player][idx*2]],y=a[sticks[player][idx*2+1]];
 return 1LL*x*x+1LL*y*y<dz[player]*dz[player]?0:int16_t(clamp(id?y:x,-32767,32767));
}
}
