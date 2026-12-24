// Included by GameBar.h in namespace rail. The card is a child of the game HWND.
// No secondary owner, nested message loop or asynchronous close acknowledgement.
namespace settings {
constexpr int panel=114;
static int fireCursor;
static bool padHints;
static vector<int> fireList;
static int page,selected,first,scope,port,capture,question;
static bool pickYes,armed,program,changed;
static unsigned lastPad;
static bool heldKeys[256],previous[89];
static wstring error,saved;
static bool sequence;
static int values[10],initial[10],masks[3],available[2];
// Everything, the system, the board of an arcade game, this one game. The nearest one that is set counts.
enum {EVERY,SYSTEM,BOARD,GAME,LEVELS};
static string layers[LEVELS][2][38],edits[10];
static wstring board; // name of the arcade board, "-" when only known to be the same one, empty without
static bool fresh[2][2]; // [player][pad]: no fire button was set for all arcade games when the page opened
static ULONGLONG opened;
static vector<int> pages;
struct Row {wstring name,value;int action;bool lit=false;
 vector<wstring> options;vector<int> indices;
 int index=0;bool toggle=false,on=false,restart=false;
};
static int combo=-1,cursor,scroll;
static void collapse(){combo=-1;cursor=scroll=0;}
static vector<Row> rows;
static void invalidate(){InvalidateRect(card,nullptr,FALSE);}
static void reset(){collapse();selected=first=question=0;capture=-1;sequence=false;error.clear();saved.clear();invalidate();}
static bool joystick(){return port>=2;}
static int player(){return port%2;}
static int field(){return joystick()?18:2;}
static string resolve(int p,int index,int level){
 for(int l=level;l>=0;--l)if(layers[l][p][index]!="-1")return layers[l][p][index];
 return controls::fallback(p,index,level!=0&&arcade());
}
static int number(int p,int i){return atoi(resolve(p,i,scope).c_str());}
static int mask(int p){return scope?available[joystick()?0:p]:65535;}
static bool fireIndex(int n){return n==0||n==1||n>=8;}
// What is taught in one arcade game is meant for its board, and for all arcade games as long as nothing is set there.
static void setValue(int p,int index,const string& v){
 if(scope==BOARD){
  const bool key=index>=2&&index<18,pad=index>=18&&index<34;
  auto& wide=layers[SYSTEM][p][index];
  if((key||pad)&&fireIndex(key?index-2:index-18)?fresh[p][pad]:wide=="-1")wide=v;
 }
 if(scope>=SYSTEM)for(int l=scope+1;l<LEVELS;l++)layers[l][p][index]="-1";
 layers[scope][p][index]=v;changed=true;
}
static wstring format(wstring s,wstring arg){
 auto i=s.find(L"{0}");if(i!=wstring::npos)s.replace(i,3,arg);return s;
}
static wstring button(int i){
 if(i>=4&&i<=7)return wstring(1,L"↑↓←→"[i-4]);
 if(i==2)return scope&&arcade()?PCText(L"동전"):PCText(L"선택");
 if(i==3)return PCText(L"시작");
 if(scope&&arcade()){int n=0;for(int j:{8,0,9,1,10,11}){++n;if(i==j)return to_wstring(n);}}
 const wchar_t* names[]={L"B",L"Y",L"",L"",L"",L"",L"",L"",L"A",L"X",L"L",L"R",L"L2",L"R2",L"L3",L"R3"};
 if(scope){
  if(systemId=="psx"||systemId=="psp"){names[0]=L"×";names[1]=L"□";names[8]=L"○";names[9]=L"△";names[10]=L"L1";names[11]=L"R1";}
  if(systemId=="md"){names[10]=L"Z";names[11]=L"C";}
  if(systemId=="gg"||systemId=="sms"){names[0]=L"2";names[8]=L"1";}
  if(systemId=="pce"){names[0]=L"II";names[8]=L"I";}
  if(systemId=="apple2"){names[0]=L"2";names[1]=L"↵";names[8]=L"1";names[9]=L"Esc";}
  if(systemId=="dos"){names[0]=L"Ctrl";names[1]=L"Shift";names[8]=L"Alt";names[9]=L"Space";names[10]=L"2";names[11]=L"3";names[12]=L"1";names[13]=L"4";}
 }
 return names[i];
}
static wstring padLabel(int v){
 if(!v)return L"—";
 if(v<=64)return format(PCText(L"단추 {0}"),to_wstring(v));
 if(v<=80)return format(PCText(L"축 {0}"),to_wstring((v-65)/2+1))+(v%2?L"−":L"+");
 return wstring(v<=84?L"POV ":L"✥ ")+L"↑↓←→"[(v-81)%4];
}
static string padId(const wstring& id){
 string out;for(wchar_t c:id){if(c<L'0'||c>L'9')return "0";out.push_back(char(c));}
 return out;
}
static const controls::Pad* device(int p){
 string id=resolve(p,0,scope),other=resolve(1-p,0,scope);
 for(auto& d:controls::connected){
  string key=padId(d.id);
  if(id!="0"?key==id:key!=other&&(!p||key!=padId(controls::state[0].id)))return &d;
 }
 return nullptr;
}
static void fetch(){
 changed=false;
 int actual[]={int(automatic),int(rapidMask),shape,effect,slotIndex,int(muted),int(fast),hardware[0],hardware[1],hardware[2]};
 copy(actual,actual+10,values);copy(actual,actual+10,initial);
 capabilities(masks);
 for(auto& l:layers)for(auto& p:l)for(auto& v:p)v="-1";
 for(auto& e:edits)e="-1";
 available[0]=available[1]=65535;
 if(!controls::profile.empty()){
  auto path=controls::profile;path+=L".edits";bool edited=fs::exists(path);
  if(!edited){path=controls::profile;path+=L".layers";}
  ifstream input(path);
  if(input>>available[0]>>available[1]){
   for(auto& l:layers)for(auto& p:l)for(auto& v:p)input>>v;
   if(edited)for(auto& e:edits)input>>e;
  }
 }
 if(auto name=_wgetenv(L"VUVO_BOARD"))board=name;
 // A game with buttons of its own keeps them. Otherwise what is set here is for every game of the board or system.
 bool own=false;for(auto& p:layers[GAME])for(auto& v:p)own|=v!="-1";
 scope=own?GAME:board.empty()?SYSTEM:BOARD;
 for(int p=0;p<2;p++)for(int pad=0;pad<2;pad++){
  bool& none=fresh[p][pad];none=true;
  for(int i=0;i<16;i++)if(fireIndex(i)&&layers[SYSTEM][p][(pad?18:2)+i]!="-1")none=false;
 }
}
static void begin(int tab=0){
 fireCursor=0;padHints=false;
 clearKeys();touched=false;progress(0);memset(heldKeys,0,sizeof(heldKeys));
 pages={0};if(guestEsc())pages.push_back(1);pages.push_back(2);pages.push_back(3);
 page=tab;port=controls::state[0].id.empty()?0:2;program=false;lastPad=~0u;
 fetch();reset();opened=GetTickCount64();
 popup(panel,PCText(L"설정"),L"",{});SetFocus(window);
}
static bool publish(){
 if(controls::profile.empty())return true;
 if(!changed&&equal(values,values+10,initial))return true;
 string data=to_string(available[0])+" "+to_string(available[1]);
 for(auto& l:layers)for(auto& p:l)for(auto& v:p)data+=" "+v;
 for(auto& e:edits)data+=" "+e;
 auto path=controls::profile;path+=L".edits";
 if(!persist(path,data.data(),data.size()))return false;
 if(changed){
  string flat;
  for(int p=0;p<2;p++)for(int i=0;i<38;i++){
   if(!flat.empty())flat+=" ";
   flat+=resolve(p,i,GAME);
  }
  if(!persist(controls::profile,flat.data(),flat.size()))return false;
  controls::read();updateBindings();
 }
 return true;
}
static void apply(){
 automatic=values[0]!=0;rapidMask=values[1];shape=values[2];effect=values[3];
 slotIndex=values[4];muted=values[5]!=0;fast=values[6]!=0;
 if(systemId=="apple2"){
  hardware[2]=values[9];appleOptions();if(refreshApple){previewing=true;refreshApple();previewing=false;}
 }
 if(systemId=="nds"&&hardware[2]!=values[9]){hardware[2]=values[9];dsLayout();}
 for(int i:{8,9,13,16})InvalidateRect(tools[i],nullptr,FALSE);
 InvalidateRect(window,nullptr,TRUE);
}
static bool needsRestart(){return program||!equal(values+7,values+10,hardware);}
static bool store(){
 for(int i=0;i<10;i++)if(values[i]!=initial[i])edits[i]=to_string(values[i]);
 if((systemId=="apple2"||systemId=="nds")&&hardware[2]!=initial[9]){
  auto data=to_string(hardware[0])+" "+to_string(hardware[1])+" "+to_string(hardware[2]);
  if(!persist(fs::u8path(saves)/"machine-v1.txt",data.data(),data.size()))return false;
 }
 return publish();
}
// One value changed from the bar. It is kept like one changed in the window.
static void quick(int index,int value){
 fetch();values[index]=value;apply();
 if(!store())notice(PCText(L"저장 실패"));
}
static void close(bool accepted=false){
 if(!accepted&&needsRestart()){question=1;pickYes=false;capture=-1;invalidate();return;}
 if(!store()){
  dismiss();notice(PCText(L"저장 실패"));return;
 }
 clearKeys();touched=false;dismiss();
 if(!equal(values,values+5,initial))remember();
 InvalidateRect(window,nullptr,TRUE);
}
static void answer(bool yes);
static void closePanel(){
 if(combo>=0){collapse();invalidate();return;}
 if(question==1){answer(false);return;}
 capture=-1;sequence=false;question=0;close();
}
static void back(){
 if(combo>=0){collapse();invalidate();return;}
 if(question){answer(false);return;}
 if(capture>=0){capture=-1;sequence=false;error.clear();invalidate();return;}
 close();
}
static vector<int> conflicts(int i,int value){
 vector<int> found;if(!value)return found;
 for(int p=0;p<2;p++)if(!joystick()||p==player())for(int j=0;j<16;j++){
  int old=number(p,field()+j);
  if((mask(p)&(1<<j))&&(i!=j||p!=player())&&(old==value||
   (!joystick()&&arcade()&&(j==2||j==3)&&old>=48&&old<=57&&value==old+48)))found.push_back(p*16+j);
 }
 return found;
}
static void build(int edit=-1,int delta=0,int exact=-1);
// The next line of the list waits for its button.
static void nextButton(){
 build();
 for(int k=selected+1;k<int(rows.size());k++)if(rows[k].action>=60){selected=k;capture=rows[k].action-60;armed=false;return;}
 sequence=false;capture=-1;
}
// A button in use changes places with the old one: no question, nothing without a button. -1 is the button it came with.
static void assignButton(int i,int v){
 const int p=player();const string mine=resolve(p,field()+i,scope);
 if(v<0){
  const string base=controls::fallback(p,field()+i,scope!=EVERY&&arcade());
  setValue(p,field()+i,"-1");
  if(resolve(p,field()+i,scope)!=base)setValue(p,field()+i,base);
  v=atoi(base.c_str());
 }else setValue(p,field()+i,to_string(v));
 saved=PCText(L"저장됨");bool swapped=false;
 for(int j:conflicts(i,v)){
  setValue(j/16,field()+j%16,swapped?"0":mine);
  saved+=wstring(L"   ")+(j/16!=p?to_wstring(j/16+1)+L"P ":L"")+button(j%16)+L" ⇄ "+button(i);swapped=true;
 }
 error.clear();
 if(sequence)nextButton();else capture=-1;
 if(!publish())error=PCText(L"저장 실패");
 invalidate();
}
static void answer(bool yes){
 int mode=question;question=0;
 if(mode==1){
  if(!yes){copy(hardware,hardware+3,values+7);program=false;}
  close(true);
  if(yes&&!kind){copy(values+7,values+10,pendingHardware);chooseDosProgram=program;changingHardware=restarting=true;}
 }else if(yes){
  // The main loop executes the record action even when the game was already paused.
  recordAction=mode-2;
 }
 invalidate();
}
static wstring tabName(int n){
 switch(n){case 0:return PCText(L"화면");case 1:return PCText(L"기종 설정");case 2:return PCText(L"조작");default:return PCText(L"저장 기록");}
}
static void nextPage(int step){
 int n=int(pages.size()),at=int(find(pages.begin(),pages.end(),page)-pages.begin());
 page=pages[(at+step+n)%n];reset();
}
static void build(int edit,int delta,int exact){
 rows.clear();
 auto put=[](wstring a,wstring b,int id,bool lit=false){rows.push_back({a,b,id,lit});};
 auto choice=[&](wstring name,int id,int value,vector<wstring> opts,int valid=-1,bool restart=false){
  int count=int(opts.size());if(value<0||value>=count)value=0;

  if(edit==id){
   if(exact>=0&&exact<count&&(valid&(1<<exact)))value=exact;
   else for(int i=0;i<count;i++){value=(value+count+delta)%count;if(valid&(1<<value))break;}
   if(id<10)values[id]=value;
   else if(id<14){
    int shifts[]={0,3,4,5},bits[]={7,1,1,3},k=id-10;
    values[9]=(values[9]&~(bits[k]<<shifts[k]))|(value<<shifts[k]);
   }else if(id==14)scope=value;else if(id==15)port=value;
  }
  put(name,opts[value],id);
  auto& r=rows.back();r.restart=restart;
  for(int i=0;i<count;i++)if(valid&(1<<i)){
   if(value==i)r.index=int(r.options.size());
   r.options.push_back(opts[i]);r.indices.push_back(i);
  }
  r.toggle=count==2&&(id==0||id==5||id==11||id==12);
  r.on=(id==5||id==12)?!value:value!=0;
 };
 vector<wstring> on={PCText(L"끔"),PCText(L"켬")},off={on[1],on[0]};
 if(page==0){
  choice(PCText(L"화면 효과"),3,values[3],{PCText(L"픽셀"),PCText(L"부드럽게"),PCText(L"CRT 주사선")});
  choice(PCText(L"화면 비율"),2,values[2],{PCText(L"자동"),L"4:3",L"16:9",PCText(L"원본 픽셀")});
  if(systemId=="nds")choice(PCText(L"화면 배치"),9,values[9],{PCText(L"세로 (위아래)"),PCText(L"가로 (양옆)")});
  choice(PCText(L"소리"),5,values[5],off);
  choice(PCText(L"속도"),6,values[6],{L"1×",L"2×"});
  choice(PCText(L"자동 발사"),0,values[0],on);
  fireList.clear();
  for(int i:{8,0,9,1,10,11,12,13})if(available[0]&fireMask()&(1<<i))fireList.push_back(i);
  if(!fireList.empty())put(PCText(L"자동 발사 단추"),L"",40);
 }else if(page==1){
  if(systemId=="apple2"){
   choice(PCText(L"화면 방식"),10,values[9]&7,{PCText(L"컬러(RGB)"),PCText(L"컬러(합성, 선명)"),PCText(L"컬러(TV)"),PCText(L"흑백"),PCText(L"녹색"),PCText(L"호박색")});
   choice(PCText(L"줄 효과"),11,(values[9]>>3)&1,on);
   choice(PCText(L"디스크 빨리 읽기"),12,(values[9]>>4)&1,off);
   choice(PCText(L"본체 속도"),13,(values[9]>>5)&3,{L"1×",L"1.5×",L"2×",L"4×"});
   choice(PCText(L"본체"),7,values[7],{PCText(L"자동"),L"Apple II",L"Apple II Plus",L"Apple IIe",L"Apple IIe (enhanced)"},-1,true);
   choice(PCText(L"소리 카드"),8,values[8],{L"Mockingboard (4)",L"Mockingboard (4 + 5)",L"Phasor (4)",PCText(L"없음")},-1,true);
  }else if(systemId=="msx"){
   wstring automaticModel=PCText(L"자동");
   if(!hardware[0]&&!liveMsx.empty())automaticModel+=L" ("+wstring(PCText(L"현재"))+L" "+liveMsx+L")";
   choice(PCText(L"본체"),7,values[7],{automaticModel,L"MSX",L"MSX2",L"MSX2+",L"MSXturboR"},masks[0],true);
   if(values[7]==hardware[0]&&hardware[0]&&!(masks[0]&(1<<hardware[0])))rows.back().value=liveMsx;
   const wstring onboard=PCText(L"내장 FM");
   wstring basePack=internalMusic?onboard:externalMusic?L"FM-PAC":PCText(L"없음");
   const int target=values[7];
   const bool integrated=target>=3||(!target&&(liveMsx==L"MSX2+"||liveMsx==L"MSXturboR"));
   int availablePacks=masks[1]&~32;
   if(integrated&&internalMusic)availablePacks&=~2;
   choice(PCText(L"확장팩"),8,values[8],{basePack,L"FM-PAC",L"SCC-I",L"MSX-AUDIO (Y8950)",L"Moonsound (OPL4)",onboard+L" + SCC-I",L"Game Master 2",L"MSX-DOS 2"},availablePacks,true);
   if(values[8]==hardware[1]&&values[7]==hardware[0]){
    auto& value=rows.back().value;
    if(hardware[1]==1||hardware[1]==0)value=basePack;
    else if(hardware[1]==5)value=internalMusic?onboard+L" + SCC-I":L"SCC-I";
    else if(internalMusic)value=onboard+L" + "+value;
   }
   choice(PCText(L"화면 주파수"),9,values[9],{wstring(PCText(L"자동"))+L" (60 Hz)",L"60 Hz",L"50 Hz"},-1,true);
  }else{
   choice(PCText(L"사운드카드"),7,values[7],{PCText(L"자동 (사운드블라스터 16 + 애드립)"),L"Sound Blaster Pro",L"Sound Blaster 2.0",L"AdLib",L"Game Blaster (CMS)",PCText(L"PC 스피커")},-1,true);
   choice(PCText(L"그래픽카드"),8,values[8],{PCText(L"자동 (SVGA)"),L"VGA",L"EGA",L"CGA",PCText(L"허큘리스 (흰색)"),PCText(L"허큘리스 (호박색)"),PCText(L"허큘리스 (초록색)"),PCText(L"탠디")},-1,true);
   if(masks[2]>1)choice(PCText(L"음악 (MIDI)"),9,values[9],{PCText(L"끔"),L"General MIDI",L"MT-32",L"CM-32L"},masks[2],true);
   if(edit==16)program=!program;
   put(PCText(L"시작 프로그램 고르기"),wstring(program?L"✓  ":L"↻  ")+PCText(L"다시 시작"),16);
  }
 }else if(page==3){
  choice(PCText(L"저장 칸"),4,values[4],{PCText(L"자동"),L"1",L"2",L"3"});
  put(PCText(L"저장"),fkey(5),17);put(PCText(L"이어하기"),fkey(8),18);
 }else{
  wstring same=PCText(L"같은 기판 게임");if(board.size()>1)same+=L" ("+board+L")";
  choice(PCText(L"적용 범위"),14,scope,{PCText(L"전체 기본"),arcade()?PCText(L"아케이드 전체"):PCText(L"기종"),same,PCText(L"이 게임만")},board.empty()?11:15);
  wstring kb=PCText(L"키보드");
  choice(PCText(L"장치 종류"),15,port,{kb+L" 1P",kb+L" 2P",format(PCText(L"조이스틱 {0}"),L"1"),format(PCText(L"조이스틱 {0}"),L"2")});
  if(!joystick()&&guestEsc()&&scope){put(PCText(L"키보드 입력"),fromUtf8(systemId),-1);return;}
  int p=player();auto d=device(p);
  if(joystick()){
   vector<string> ids={"0"};for(auto& pad:controls::connected)ids.push_back(padId(pad.id));
   if(edit==19){
    int n=int(ids.size()),j=int(find(ids.begin(),ids.end(),resolve(p,0,scope))-ids.begin());
    const string id=ids[exact>=0&&exact<n?exact:(j+n+delta)%n];
    if(id!="0"&&id==resolve(1-p,0,scope))setValue(1-p,0,"0");
    setValue(p,0,id);d=device(p);
   }
   wstring title=d&&!d->name.empty()?d->name:PCText(L"연결 안 됨");
   if(resolve(p,0,scope)=="0")title=wstring(PCText(L"자동"))+L" · "+title;
   put(PCText(L"장치"),title,19);
   auto& devices=rows.back();
   for(int i=0;i<int(ids.size());++i){
    devices.options.push_back(i?controls::connected[i-1].name:PCText(L"자동"));devices.indices.push_back(i);
    if(ids[i]==resolve(p,0,scope))devices.index=i;
   }
   if(edit==20)setValue(p,1,to_string(clamp(exact>=0?exact:number(p,1)+delta,5,75)));
   put(PCText(L"데드존"),to_wstring(number(p,1))+L"%",20);
   for(int i=5;i<=75;i++){rows.back().options.push_back(to_wstring(i)+L"%");rows.back().indices.push_back(i);}
   rows.back().index=clamp(number(p,1)-5,0,70);
   if(!scope||systemId=="psx"||systemId=="psp")for(int i=0;i<4;i++){
    if(edit==21+i)setValue(p,34+i,to_string(exact>=0?exact:(number(p,34+i)+delta+8)%8));
    put(i==0?L"L ↔":i==1?L"L ↕":i==2?L"R ↔":L"R ↕",format(PCText(L"축 {0}"),to_wstring(1+number(p,34+i))),21+i);
    for(int v=0;v<8;v++){rows.back().options.push_back(format(PCText(L"축 {0}"),to_wstring(v+1)));rows.back().indices.push_back(v);}
    rows.back().index=clamp(number(p,34+i),0,7);
   }
  }
  put(PCText(L"차례로 지정"),L"▶",26);
  for(int i:{4,5,6,7,2,3,8,0,9,1,10,11,12,13,14,15})if(mask(p)&(1<<i)){
   int v=number(p,field()+i);
   bool lit=joystick()?d&&d->down(v,number(p,1)*32767/100):v>0&&v<256&&heldKeys[v];
   put(button(i),capture==i?PCText(L"입력을 기다리는 중"):joystick()?padLabel(v):controls::keyName(v),60+i,lit);
  }
  put(PCText(L"전체 초기화"),L"↺",25);
 }
}
static void chooseFire(int index){
 if(index<0||index>=int(fireList.size()))return;
 fireCursor=index;values[1]^=1<<fireList[index];
 rapidMask=values[1];invalidate();
}
static void step(int delta,int part=0,int exact=-1){
 build();if(selected>=int(rows.size()))return;
 int id=rows[selected].action;if(id<0)return;
 error.clear();saved.clear();sequence=false;
 if(id==40){chooseFire(fireCursor);return;}
 if(id>=60){
  if(part)assignButton(id-60,part==1?0:-1);
  else{capture=id-60;armed=false;}
 }else if(id==25){
  // Back to the buttons the program comes with, also when something is set for more games than these.
  const int p=player();
  for(int i=0;i<38;i++)if(joystick()?(i<2||i>=18):(i>=2&&i<18)){
   const string base=controls::fallback(p,i,scope!=EVERY&&arcade());
   setValue(p,i,"-1");if(resolve(p,i,scope)!=base)setValue(p,i,base);
  }
  saved=PCText(L"저장됨");if(!publish())error=PCText(L"저장 실패");
 }else if(id==26){
  sequence=true;nextButton();
 }else if(id==17||id==18){question=id-14;pickYes=false;}
 else{
  build(id,delta,exact);
  if(id<7||id>=10&&id<=13||id>=40||id==9&&systemId=="nds")apply();
 }
 invalidate();
}
struct Layout {
 int w,h,m,header,top,row,count,half,tail,end;
 Layout(int x,int y):w(x),h(y){
  m=px(20);header=px(52);top=px(100);row=px(42);
  tail=h-px(40);row=max(1,min(row,(tail-top)/3));count=max(1,(tail-top)/row);
  end=page!=2&&(page==3||w>=px(535))?w*69/100:w;
  half=end*40/100;
 }
};
static void activate(){
 build();if(selected>=int(rows.size()))return;
 auto& r=rows[selected];
 if(!r.toggle&&r.options.size()>=2){
  combo=selected;cursor=r.index;scroll=0;error.clear();invalidate();
 }else if(r.options.empty()||r.toggle)step(1);
}
static void commit(int i){
 if(combo<0||combo>=int(rows.size())){collapse();invalidate();return;}
 auto& r=rows[combo];if(i<0||i>=int(r.indices.size()))return;
 int exact=r.indices[i];selected=combo;collapse();step(0,0,exact);
}
struct Dropdown {
 RECT rect;int unit,visible;
 Dropdown(const Layout& a){
  const int y=a.top+(combo-first)*a.row,margin=px(6),bottom=y+a.row;
  int below=a.h-bottom-margin,above=y-margin,n=int(rows[combo].options.size());
  unit=px(32);
  bool up=n*unit>below&&above>below;
  int room=up?above:below;
  visible=max(1,min(n,room/unit));
  cursor=clamp(cursor,0,max(0,n-1));
  scroll=clamp(scroll,max(0,cursor-visible+1),min(cursor,max(0,n-visible)));
  int right=a.end-a.m-px(8),left=max(a.m,min(a.half,right-px(306)));
  int top=up?y-visible*unit:bottom;
  rect={left,top,right,top+visible*unit};
 }
};
static void wheel(int dir){
 if(combo<0){if(!question&&capture<0){build();selected=clamp(selected+dir,0,max(0,int(rows.size())-1));invalidate();}return;}
 build();if(combo>=int(rows.size())){collapse();return;}
 int n=int(rows[combo].options.size());
 cursor=clamp(cursor+dir,0,max(0,n-1));invalidate();
}
static RECT fireBox(const Layout& a,int index,int y){
 const int right=a.w-a.m-px(7),n=int(fireList.size());
 int step=min(px(48),(right-max(px(106),a.w*31/100))/n);
 int x=right-step*(n-index);
 return {x+px(2),y+px(5),x+step-px(2),y+a.row-px(5)};
}

static void valueText(HDC dc,const wstring& value,RECT r,COLORREF color){
 text(dc,value,r,15,color,DT_SINGLELINE|DT_VCENTER|DT_END_ELLIPSIS|DT_CENTER);
}
static void paint(HDC dc,int w,int h){
 Layout a(w,h);build();
 int n=int(rows.size()),m=a.m;
 selected=clamp(selected,0,max(0,n-1));first=clamp(first,0,max(0,n-a.count));
 if(selected<first)first=selected;if(selected>=first+a.count)first=selected-a.count+1;
 const auto navy=RGB(18,44,76),blue=RGB(34,80,134),line=RGB(217,228,240),light=RGB(235,243,253),white=RGB(255,255,255);
 int flags=DT_SINGLELINE|DT_VCENTER|DT_END_ELLIPSIS;
 auto fill=[&](RECT r,COLORREF c){auto b=CreateSolidBrush(c);FillRect(dc,&r,b);DeleteObject(b);};
 auto box=[&](RECT r,COLORREF color){
  Graphics g(dc);g.SetSmoothingMode(SmoothingModeAntiAlias);
  roundBox(g,Color(GetRValue(color),GetGValue(color),GetBValue(color)),float(r.left),float(r.top),float(r.right-r.left),float(r.bottom-r.top),px(8));
 };
 text(dc,heading,{m,0,w-px(120),a.header},22,navy,flags,true);
 RECT closeBox{w-m-px(96),px(9),w-m,a.header-px(7)};
 box(closeBox,light);text(dc,PCText(L"닫기"),closeBox,14,blue,flags|DT_CENTER,true);
 int tw=(w-2*m)/int(pages.size()),x=m;
 for(int tab:pages){
  RECT r{x,a.header,x+tw-px(3),a.top-px(8)};
  auto name=tabName(tab);
  if(tab==1&&name.size()>15)name=PCText(L"기종");
  box(r,page==tab?blue:light);text(dc,name,r,tw<px(162)&&name.size()>10?13:15,tab==page?white:navy,flags|DT_CENTER,true);x+=tw;
 }
 if(page==3){
  records::select(slotIndex);
  int left=a.end+px(4),right=w-m,top=a.top;
  int pw=right-left,ph=min(a.tail-a.top-px(51),pw*3/4);
  fill({left,top,right,top+ph},light);
  if(records::loaded){
   BITMAPINFO info{};info.bmiHeader={sizeof(BITMAPINFOHEADER),records::tw,-records::th,1,32,BI_RGB};
   int dw=min(pw,ph*4/3),dh=dw*3/4;
   fill({left,top,right,top+ph},RGB(9,17,29));
   int old=SetStretchBltMode(dc,HALFTONE);
   StretchDIBits(dc,left+(pw-dw)/2,top+(ph-dh)/2,dw,dh,0,0,records::tw,records::th,records::current.rgb,&info,DIB_RGB_COLORS,SRCCOPY);
   SetStretchBltMode(dc,old);
  }else{
   text(dc,records::last.bytes?PCText(L"저장됨"):PCText(L"비어 있음"),{left,top,right,top+ph},15,blue,flags|DT_CENTER,true);
  }
  if(records::last.bytes){
   top+=ph+px(3);
   text(dc,PCText(L"저장 시각"),{left,top,right,top+px(20)},13,blue,flags|DT_CENTER,true);
   text(dc,records::timeLabel,{left,top+px(20),right,top+px(43)},pw<px(144)?10:13,navy,flags|DT_CENTER);
  }
 }else if(a.end<w&&width&&height&&!pixels.empty()){
  int x=a.end+px(5),pw=w-m-x,ph=min(a.tail-a.top,pw*3/4);
  if(page==0&&!fireList.empty()&&first+a.count>=n)ph=min(ph,(n-1-first)*a.row-px(6));
  fill({x,a.top,x+pw,a.top+ph},RGB(9,17,29));
  auto rect=viewport({0,0,pw,ph+barHeight});
  int old=SetStretchBltMode(dc,effect==1?HALFTONE:COLORONCOLOR);
  BITMAPINFO info{};info.bmiHeader={sizeof(BITMAPINFOHEADER),LONG(width),-LONG(height),1,32,BI_RGB};
  vector<unsigned> filtered;
  if(effect==2){filtered=pixels;scanlines(filtered,width,height);}
  StretchDIBits(dc,x+rect.left,a.top+rect.top-barHeight,rect.right-rect.left,rect.bottom-rect.top,0,0,width,height,
   filtered.empty()?pixels.data():filtered.data(),&info,DIB_RGB_COLORS,SRCCOPY);
  SetStretchBltMode(dc,old);
 }
 for(int i=first;i<min(n,first+a.count);i++){
  int y=a.top+(i-first)*a.row,b=y+a.row;
  const auto& row=rows[i];int right=a.end-m-px(8),col=a.half;
  if(row.action==40){
   auto firstBox=fireBox(a,0,y);
   text(dc,row.name,{m+px(10),y,firstBox.left-px(4),b},row.name.size()>15?12:14,navy,row.name.size()>15?DT_WORDBREAK|DT_END_ELLIPSIS:flags,true);
   int level=scope;scope=2;
   for(int k=0;k<int(fireList.size());k++){
    int id=fireList[k];bool on=values[1]&(1<<id);
    auto r=fireBox(a,k,y);
    if(selected==i&&fireCursor==k){box(r,RGB(21,152,136));InflateRect(&r,-px(2),-px(2));}
    box(r,on?blue:light);text(dc,button(id),r,13,on?white:navy,flags|DT_CENTER,true);
   }
   scope=level;continue;
  }
  if(row.lit||selected==i)fill({m,y,a.end-m,b-1},row.lit?RGB(174,241,221):RGB(241,247,254));
  if(selected==i)fill({m,y,m+px(3),b-1},RGB(21,152,136));
  if(row.action>=60){
   col=w/4;
   text(dc,L"↺",{right-px(30),y,right,b},19,blue,flags|DT_CENTER);
   text(dc,L"×",{right-px(64),y,right-px(32),b},19,blue,flags|DT_CENTER);right-=px(70);
  }
  int labelEnd=col-px(5);
  if(row.restart){
   const int mid=(y+b)/2;
   text(dc,row.name,{m+px(10),y,labelEnd,mid+px(2)},14,navy,flags,true);
   text(dc,wstring(L"↻ ")+PCText(L"다시 시작"),{m+px(10),mid-px(1),labelEnd,b},12,blue,flags);
  }else text(dc,row.name,{m+px(10),y,labelEnd,b},15,navy,flags,true);
  RECT fieldBox{col,y+px(4),right,b-px(4)};
  if(row.toggle){
   int x=right-px(54),cy=(y+b)/2;
   box({x,cy-px(11),x+px(44),cy+px(11)},row.on?RGB(17,124,110):RGB(128,144,165));
   int cx=x+px(row.on?33:11);
   box({cx-px(8),cy-px(8),cx+px(8),cy+px(8)},white);
   right=x-px(8);
  }else if(row.options.size()>1){
   box(fieldBox,selected==i?RGB(195,223,249):light);
   int cx=right-px(16),cy=(y+b)/2,s=combo==i?-1:1;
   Graphics g(dc);g.SetSmoothingMode(SmoothingModeAntiAlias);Pen pen(Color(0xff225086),float(px(2)));
   g.DrawLine(&pen,cx-px(5),cy-s*px(2),cx,cy+s*px(3));g.DrawLine(&pen,cx,cy+s*px(3),cx+px(5),cy-s*px(2));
   col+=px(8);right-=px(29);
  }else if(row.action>=0&&row.options.empty()){
   box(fieldBox,light);
  }
  valueText(dc,row.value,{col,y,right,b},blue);
  fill({m,b-1,a.end-m,b},line);
 }
 if(n>a.count){
  int len=a.count*a.row,thumb=max(px(20),len*a.count/n),at=a.top+first*(len-thumb)/(n-a.count);
  int edge=page==0?w:a.end;
  fill({edge-px(12),at,edge-px(7),at+thumb},RGB(154,181,210));
 }
 bool onFire=selected<n&&rows[selected].action==40;
 wstring hint=error.empty()?(capture>=0?wstring(PCText(L"입력을 기다리는 중"))+L"  ·  Esc":
  !saved.empty()?saved:padHints?PCText(L"이동 ↑↓   ·   바꾸기 ‹ ›   ·   선택 A   ·   닫기 B"):
  onFire?PCText(L"이동 ‹ ›   ·   켜기 / 끄기 Enter   ·   닫기 Esc"):PCText(L"이동 ↑↓   ·   선택 Enter   ·   닫기 Esc")):error;
 text(dc,hint,{m,a.tail,w-m,h},13,blue,flags|DT_CENTER);
 if(combo>=0){
  if(combo>=n||rows[combo].options.size()<2){collapse();return;}
  const auto& r=rows[combo];Dropdown d(a);RECT frame=d.rect;
  InflateRect(&frame,px(2),px(2));box(frame,RGB(155,182,212));box(d.rect,white);
  for(int i=0;i<d.visible;i++){
   int j=scroll+i,yt=d.rect.top+i*d.unit;
   RECT lineRect{d.rect.left+px(2),yt+1,d.rect.right-px(6),yt+d.unit-1};
   if(j==cursor)box(lineRect,blue);else if(j==r.index)box(lineRect,light);
   auto color=j==cursor?white:navy;
   if(j==r.index)text(dc,L"✓",{lineRect.left,yt,lineRect.left+px(28),yt+d.unit},16,color,flags|DT_CENTER,true);
   text(dc,r.options[j],{lineRect.left+px(28),yt,lineRect.right-px(6),yt+d.unit},15,color,flags,j==r.index);
  }
  int count=int(r.options.size());
  if(d.visible<count){
   int len=d.visible*d.unit,thumb=max(px(12),len*d.visible/count),at=d.rect.top+scroll*(len-thumb)/(count-d.visible);
   fill({d.rect.right-px(5),at,d.rect.right-px(1),at+thumb},blue);
  }
 }
 if(question){
  int y=(h-px(164))/2;
  RECT r{m,y,w-m,y+px(164)};box(r,navy);
  wstring msg=question==1?restartText().message:question==3?PCText(L"이 칸에 저장할까요?"):PCText(L"저장 기록을 불러올까요?");
  text(dc,msg,{2*m,y+px(12),w-2*m,y+px(101)},15,white,DT_WORDBREAK|DT_CENTER|DT_END_ELLIPSIS);
  for(int i=0;i<2;i++){
   RECT r2{i?w/2+px(4):2*m,y+px(106),i?w-2*m:w/2-px(4),y+px(148)};
   box(r2,i==int(pickYes)?RGB(135,231,202):light);
   text(dc,!i?PCText(L"취소"):question==1?PCText(L"다시 시작"):question==3?PCText(L"저장"):PCText(L"이어하기"),r2,15,navy,flags|DT_CENTER,true);
  }
 }
}
static void click(int x,int y){
 padHints=false;saved.clear();invalidate();
 RECT r;GetClientRect(card,&r);Layout a(r.right,r.bottom);
 if(question){
  int dy=y-(a.h-px(164))/2;
  if(dy>=px(106)&&dy<=px(148)&&x>=2*a.m&&x<a.w-2*a.m)answer(x>=a.w/2);
  return;
 }
 if(combo>=0){
  build();if(combo<int(rows.size())){
   Dropdown d(a);if(PtInRect(&d.rect,{x,y})){commit(scroll+(y-d.rect.top)/d.unit);return;}
  }
  collapse();invalidate();return;
 }
 if(y<a.header){if(x>=a.w-a.m-px(96))closePanel();return;}
 if(y<a.top){
  int index=(x-a.m)/((a.w-2*a.m)/int(pages.size()));
  if(x>=a.m&&index<int(pages.size())){page=pages[index];reset();}
  return;
 }
 if(capture>=0){back();return;}
 build();int index=first+(y-a.top)/a.row;
 if(index>=int(rows.size())||index>=first+a.count||x<a.m)return;
 if(rows[index].action==40){
  for(int i=0;i<int(fireList.size());i++){
   RECT r=fireBox(a,i,a.top+(index-first)*a.row);
   if(PtInRect(&r,{x,y})){selected=index;chooseFire(i);break;}
  }
  return;
 }
 if(x>=a.end-a.m)return;
 selected=index;int dx=a.end-a.m-px(8)-x;
 if(rows[index].action>=60)step(1,dx<32*scale?2:dx<66*scale?1:0);
 else activate();
}
static void navigate(int key,bool repeat=false){
 saved.clear();
 if(key==VK_ESCAPE){if(!repeat)back();return;}
 if(combo>=0){
  if(key==VK_UP||key==VK_DOWN||key==VK_PRIOR||key==VK_NEXT)wheel(key==VK_UP?-1:key==VK_DOWN?1:key==VK_PRIOR?-5:5);
  else if((key==VK_RETURN||key==VK_SPACE)&&!repeat)commit(cursor);
  else if(key==VK_TAB){collapse();invalidate();}
  return;
 }
 if(question){
  if(key==VK_LEFT||key==VK_RIGHT||key==VK_TAB)pickYes=!pickYes;
  if((key==VK_RETURN||key==VK_SPACE)&&!repeat)answer(pickYes);
 }else if(capture<0){
  build();
  if((key==VK_LEFT||key==VK_RIGHT)&&selected<int(rows.size())&&rows[selected].action==40){
   int n=int(fireList.size());fireCursor=(fireCursor+n+(key==VK_LEFT?-1:1))%n;
  }else if(key==VK_TAB)nextPage(GetKeyState(VK_SHIFT)<0?-1:1);
  else if(key==VK_UP||key==VK_DOWN||key==VK_NEXT||key==VK_PRIOR){
   build();selected=clamp(selected+(key==VK_UP?-1:key==VK_DOWN?1:key==VK_NEXT?4:-4),0,max(0,int(rows.size())-1));
  }else if((key==VK_LEFT||key==VK_RIGHT||key==VK_RETURN||key==VK_SPACE||key==VK_DELETE||key==VK_BACK)&&!repeat){
   if(key==VK_DELETE||key==VK_BACK){build();if(rows[selected].action<60)return;}
   if(key==VK_RETURN||key==VK_SPACE)activate();
   else if(key==VK_DELETE||key==VK_BACK||!rows[selected].options.empty())step(key==VK_LEFT?-1:1,key==VK_DELETE?1:key==VK_BACK?2:0);
  }else if(page==3&&!repeat&&(key==VK_F5||key==VK_F8)){selected=key==VK_F5?1:2;step(1);}
 }
 invalidate();
}
static void key(int k,LPARAM lp,bool down,bool repeat){
 if(down)padHints=false;
 if(k==VK_SHIFT)k=(lp>>16&255)==0x36?VK_RSHIFT:VK_LSHIFT;
 if(k==VK_CONTROL)k=(lp&(1L<<24))?VK_RCONTROL:VK_LCONTROL;
 if(k==VK_MENU)k=(lp&(1L<<24))?VK_RMENU:VK_LMENU;
 if(k>0&&k<256)heldKeys[k]=down;
 if(!down){invalidate();return;}
 if(!question&&capture>=0&&!joystick()&&k!=VK_ESCAPE){
  if(repeat)return;
  if(k=='P'||!(k>=48&&k<=90||k>=96&&k<=105||k>=160&&k<=165||k>=186&&k<=192||k>=219&&k<=222||k>=32&&k<=40||k==45||k==46||k==8||k==13))
   error=PCText(L"앱에서 쓰는 키입니다.");
  else assignButton(capture,k);
  invalidate();return;
 }
 navigate(k,repeat);
}
static void pads(){
 if(padHints&&controls::connected.empty()){padHints=false;invalidate();}
 if(!question&&capture>=0&&joystick()){
  auto d=device(player());
  if(!d){armed=false;return;}
  int found=0;
  for(int i=1;i<=84;i++){
   bool pressed=d->down(i,21000);
   if(armed&&pressed&&!previous[i]&&!found)found=i;
   previous[i]=pressed;
  }
  armed=true;lastPad=~0u;
  if(found){
   // A direction taught with the D-pad or the left stick keeps both.
   const int n=capture-4,stick[]={67,68,65,66};
   if(d->standard&&n>=0&&n<4&&(found==13+n||found==81+n||found==stick[n]))found=85+n;
   padHints=true;assignButton(capture,found);
  }
 }else{
  unsigned state=0;
  for(auto& pad:controls::connected){
   int i=0;for(int v:{85,86,87,88,1,2,5,6}){if(pad.down(v,18000))state|=1u<<i;++i;}
  }
  unsigned hit=state&~lastPad;lastPad=state;
  if(hit){padHints=true;invalidate();}
  if(hit&32)navigate(VK_ESCAPE);
  else if(combo<0&&!question&&capture<0&&hit&192)nextPage(hit&64?-1:1);
  else for(int j=0;j<5;j++)if(hit&(1<<j)){const int keys[]={VK_UP,VK_DOWN,VK_LEFT,VK_RIGHT,VK_RETURN};navigate(keys[j]);break;}
 }
 if(page==2&&joystick())invalidate();
}
}
