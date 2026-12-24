// VuvoRetro Engine: does this game work?
// Copyright (C) 2026 GNSOFTECH. GPL-3.0-or-later.
//
// --check plays a game for a minute with nobody there: no window, no sound device. It presses the buttons one after the
// other and writes down in check.txt what came of it. Then it keeps the moment and plays the next four seconds three
// times: twice with no button and once with all of them. A game that shows nothing new for all the buttons does not hear
// them any more. A second look (VUVO_CHECK_LONG) goes on for minutes and asks up to eight times: a film ends some time.
// --check-again does what the next day does: a new process goes on from the moment that was kept.
// A game that ends the program or never answers is written down as well.
#pragma once
namespace check {
static bool on,again;
static const bool longer=GetEnvironmentVariableW(L"VUVO_CHECK_LONG",nullptr,0)>0; // a second look at the ones that did not answer
static const bool leaving=GetEnvironmentVariableW(L"VUVO_CHECK_LAST",nullptr,0)>0; // leaves the last picture behind (last.bin)
static const char* part="start";           // what the program is at
static atomic<unsigned> turns{0};          // times the game was asked for a picture
static atomic<bool> over{false};
static double fps=60,mean=0,worst=0;
static int rate=44100;
static unsigned plain,first,last,longest,kinds,changed; // pictures: of one colour only, the first other one, the last new one
static unsigned seenAt,seenWidth,seenHeight;static vector<unsigned> seen; // the last one that was not of one colour only
static unsigned long long shown,known[8192];
static unsigned loudSeconds,soundSeconds,looping;
static vector<int16_t> heard;              // the last four seconds, one side
static size_t heardAt;
static int low=32767,high=-32768;static unsigned inSecond;
static size_t stateSize;static int kept=-1,back=-1;
static int stage,tries;                    // 0 plays, 1 to 3 the four seconds
static unsigned played;                    // the turn of the last picture of the minute
static unsigned until;                     // the turn a stage ends
static vector<unsigned long long> course[4]; // the pictures of a stage
static int newer[4];                       // how many of them no stage before it had shown
static const char* hears="?";              // yes, no, or ? for a game that never runs twice the same way
static bool cut;                           // it took too long for a whole minute
static Clock::time_point began;
static wchar_t file[MAX_PATH*2];

static int loop();
static void look(const vector<unsigned>& p,unsigned width,unsigned height){
 const unsigned now=turns.load();
 if(p.empty()||!width||!height)return;
 unsigned long long h=1469598103934665603ull,v,one;const unsigned long long rgb=0x00ffffff00ffffffull;
 const unsigned p0=p[0]&0xffffff;one=(unsigned long long)p0<<32|p0;bool same=true;
 for(size_t i=0;i+1<p.size();i+=2){memcpy(&v,&p[i],8);v&=rgb;same&=v==one;h=(h^v)*1099511628211ull;h^=h>>29;}
 if(stage){course[stage].push_back(h);last++;return;}
 played=now;if(same)plain++;
 else{if(!first)first=now;seenAt=now;if(leaving){seen.assign(p.begin(),p.begin()+min(p.size(),size_t(width)*height));seenWidth=width;seenHeight=height;}}
 if(h==shown)return;
 if(first)longest=max(longest,now-last);
 shown=h;last=now;changed++;
 for(size_t i=h&8191,n=0;n<64;n++,i=(i+1)&8191){if(known[i]==h)return;if(!known[i]){known[i]=h;kinds++;return;}}
}
// VUVO_CHECK_SHOTS: the same minute also gives pictures for the list, for a game that has none: up to 20 that differ,
// spread over the time. shots.bin, one after the other: second, shape * 10000, width, height, then blue green red.
static const bool shooting=GetEnvironmentVariableW(L"VUVO_CHECK_SHOTS",nullptr,0)>0;
static wchar_t film[MAX_PATH*2];
static void shoot(const vector<unsigned>& p,unsigned w,unsigned h,float shape){
 static const unsigned when[]={2,4,6,9,12,15,19,23,27,31,36,41,46,51,60,75,95,120,150,180};
 static vector<array<unsigned char,32*24*3>> had;static size_t next;
 const unsigned now=turns.load();
 if(!shooting||stage||now%5||next>=size(when)||!w||!h||p.size()<size_t(w)*h)return;
 const double second=now/fps;if(second<when[next])return;
 while(next+1<size(when)&&second>=when[next+1])next++;
 array<unsigned char,32*24*3> tiny;int dark[]={255,255,255},light[3]={};
 for(unsigned y=0;y<24;y++)for(unsigned x=0;x<32;x++){
  unsigned sum[3]={},n=0;
  for(unsigned b=0;b<4;b++)for(unsigned a=0;a<4;a++,n++){const unsigned v=p[size_t((y*4+b)*h/96)*w+(x*4+a)*w/128];for(int c=0;c<3;c++)sum[c]+=v>>8*c&255;}
  for(int c=0;c<3;c++){const int v=int(sum[c]/n);tiny[(y*32+x)*3+c]=(unsigned char)v;dark[c]=min(dark[c],v);light[c]=max(light[c],v);}
 }
 if(max({light[0]-dark[0],light[1]-dark[1],light[2]-dark[2]})<14)return; // nothing on it yet
 for(const auto& o:had){int d=0;for(size_t i=0;i<tiny.size();i++)d+=abs(tiny[i]-o[i]);if(d<int(tiny.size())*5)return;}
 had.push_back(tiny);next++;
 const unsigned k=max(1u,(max(w,h)+511)/512),W=w/k,H=h/k,head[]={unsigned(second),unsigned(max(0.f,shape)*10000),W,H};
 vector<unsigned char> out(sizeof(head)+size_t(W)*H*3);memcpy(out.data(),head,sizeof(head));auto to=out.data()+sizeof(head);
 for(unsigned y=0;y<H;y++)for(unsigned x=0;x<W;x++)for(int c=0;c<3;c++){
  unsigned sum=0;for(unsigned b=0;b<k;b++)for(unsigned a=0;a<k;a++)sum+=p[size_t(y*k+b)*w+x*k+a]>>8*c&255;
  *to++=(unsigned char)(sum/(k*k));
 }
 HANDLE f=CreateFileW(film,FILE_APPEND_DATA,0,nullptr,OPEN_ALWAYS,0,nullptr);DWORD d;
 if(f!=INVALID_HANDLE_VALUE){WriteFile(f,out.data(),DWORD(out.size()),&d,nullptr);CloseHandle(f);}
}
static void hear(const vector<int16_t>& s){
 if(stage)return;
 if(heard.empty())heard.assign(size_t(max(8000,rate))*4,0);
 for(size_t i=0;i+1<s.size();i+=2){
  heard[heardAt]=s[i];heardAt=(heardAt+1)%heard.size();
  low=min(low,int(s[i]));high=max(high,int(s[i]));
  if(++inSecond>=unsigned(rate)){soundSeconds++;loudSeconds+=high-low>200;low=32767;high=-32768;inSecond=0;looping=loop()?looping+1:0;}
 }
}
// The last second again and again: the length of what repeats in ms, or 0. A sound that never changes is silence.
static int loop(){
 const size_t n=heard.size();if(!n)return 0;
 auto at=[&](size_t back){return heard[(heardAt+n-1-back)%n];};
 const size_t one=n/4;int a=32767,b=-32768;
 for(size_t i=0;i<one;i++){a=min(a,int(at(i)));b=max(b,int(at(i)));}
 if(b-a<=200)return 0;
 long long left=40000000; // steps: a long silence with a click in it would take minutes
 for(size_t p=32;p<=2*one&&left>0;p++){
  size_t i=0;for(;i<one&&at(i)==at(i+p);i+=one/64);
  left-=64;if(i<one)continue;
  for(i=0;i<one&&at(i)==at(i+p);i++);
  left-=(long long)i;if(i==one)return max(1,int(p*1000/rate));
 }
 return 0;
}
// After the third stage.
static void judge(){
 vector<unsigned long long> all;
 for(int k=1;k<4;k++){
  auto c=course[k];sort(c.begin(),c.end());c.erase(unique(c.begin(),c.end()),c.end());
  newer[k]=0;for(auto h:c)newer[k]+=!binary_search(all.begin(),all.end(),h);
  all.insert(all.end(),c.begin(),c.end());sort(all.begin(),all.end());
 }
 hears=!newer[3]?"no":!newer[2]||newer[3]>3*newer[2]+2?"yes":"?";
}
static void write(const char* end){
 char text[900];const unsigned now=turns.load();
 int n=snprintf(text,sizeof(text),"end=%s part=%s system=%s turns=%u fps=%.2f wall=%.1f cut=%d mean=%.2f worst=%.1f size=%ux%u "
  "first=%.1f last=%.1f longest=%.1f kinds=%u changed=%u plain=%u loud=%u/%u loop=%u state=%zu kept=%d back=%d hears=%s new=%d,%d,%d tries=%d dark=%.1f course=%016llx\r\n",
  end,part,systemId.c_str(),now,fps,chrono::duration<double>(Clock::now()-began).count(),cut,mean,worst,width,height,
  first/fps,last/fps,max(longest,first?now-last:0)/fps,kinds,changed,plain,loudSeconds,soundSeconds,looping,stateSize,kept,back,hears,newer[1],newer[2],newer[3],tries,(played-seenAt)/fps,course[1].empty()?0ull:course[1].back());
 HANDLE f=CreateFileW(file,GENERIC_WRITE,0,nullptr,CREATE_ALWAYS,0,nullptr);DWORD d;
 if(f!=INVALID_HANDLE_VALUE){WriteFile(f,text,DWORD(max(0,min(n,int(sizeof(text)-1)))),&d,nullptr);CloseHandle(f);}
}
// A game that does not come back: after 25 seconds without a picture asked for (90 while it is being opened) it is over.
static void watch(){
 thread([]{
  unsigned seen=~0u;auto since=Clock::now();
  while(!over){
   Sleep(200);
   if(turns!=seen){seen=turns;since=Clock::now();}
   else if(Clock::now()-since>chrono::seconds(seen?25:90)){write("hang");TerminateProcess(GetCurrentProcess(),40);}
  }
 }).detach();
}

// What is pressed: a letter lasts three quarters of a second, the first quarter of it down.
//  s start  c select or a coin  a b x y l r  u d < > the cross  * a finger somewhere on the touch screen
//  _ space  n return  e escape  f F1  i the figure 1  j Y  . nothing
static const char* plan(){
 if(systemId=="arcade")return "..cccsas.ccsabsaxcsas.a>a>b<a<bu>xd>ya>aubdas>a<b>a>bua>";
 // No figure in the first half minute: BASIC would take it for the number of the line with which a disk starts.
 if(systemId=="msx")return "...._n_a_n._an._a_n_a>_>a<_<ad_u_>a>_<_ani>_<af_u_d_>a";
 if(systemId=="apple2")return "....n_en_injn_a_n_en_a>_<_>_u_d_n_>_<_>a<a>_n_>_<_>_<_";
 if(systemId=="psx"||systemId=="psp")return "....sbsbabsbabdbsbabubs>b>a<b<xdbub>y>r<l>b>a>b<bs>b>a>b";
 if(systemId=="nds")return "....sa*a*ab*s*ada*s*a*b*as>a*b<a*xda*uay*r>al<*a*>as*a>*b*a**";
 return "....sasa.abs.ab.da.sa.abas>a>b<a<xda.uay>ar>al<a.>as>a>b>a";
}
static unsigned touches; // the next place: they fall evenly over the whole screen, however many there are
static void touch(bool down){
 const double x=fmod(.5+touches*.7548776662466927,1),y=fmod(.5+touches*.5698402909980532,1);if(!down)touches++;
 const bool wide=width>height; // the touch screen of a DS is the lower half, or the right one
 pointerX=int16_t(65534*((wide?.5+x/2:x)-.5));pointerY=int16_t(65534*((wide?y:.5+y/2)-.5));touched=down;
}
static void put(char c,bool down){
 unsigned pad=0,key=0;
 if(c=='*'){touch(down);return;}
 switch(c){
 case 'b':pad=1;break;case 'y':pad=2;break;case 'c':pad=4;break;case 's':pad=8;break;
 case 'u':pad=16;break;case 'd':pad=32;break;case '<':pad=64;break;case '>':pad=128;break;
 case 'a':pad=256;break;case 'x':pad=512;break;case 'l':pad=1024;break;case 'r':pad=2048;break;
 case '_':key=RETROK_SPACE;break;case 'n':key=RETROK_RETURN;break;case 'e':key=RETROK_ESCAPE;break;
 case 'f':key=RETROK_F1;break;case 'i':key=RETROK_1;break;case 'j':key=RETROK_y;break;
 }
 if(down)buttons|=pad;else buttons&=~pad;
 if(key)sendKey(key,down);
}
static char held;
static void rest(){if(held)put(held,false);held=0;}
// All of them, quickly.
static void every(unsigned turn){
 static const string all=systemId=="msx"||systemId=="apple2"||systemId=="dos"?"_na>eij<fbud_":systemId=="arcade"?"csa>b<uxdycsa":"sa>b.d<.uxc.y";
 if(systemId=="nds"){
  // Two seconds of buttons and two of the touch screen, 20 places.
  static const string pad="sa>bd<uxcylra";const unsigned half=unsigned(2*fps),step=turn<half?9:6,at=(turn<half?turn:turn-half)%step;
  if(at==0){rest();put(held=turn<half?pad[turn/step%pad.size()]:'*',true);}else if(at==step/2)rest();
  return;
 }
 const unsigned step=max(6u,unsigned(fps*.3)),at=turn%step;
 if(at==0){rest();put(held=all[turn/step%all.size()],true);}else if(at==step*2/3)rest();
}
static void press(unsigned turn){
 static const string all=plan();
 // The second look has another rhythm: a key at a certain moment ends some games, or lets them wait for ever.
 const unsigned step=max(8u,unsigned(fps*(longer?.8:.75))),down=max(3u,unsigned(fps*.2)),at=turn%step;
 const char c=all[(turn/step+(again?4:0))%all.size()];
 if(at==0){rest();put(held=c,true);}else if(at==(strchr("ud<>",c)?step-1:down))rest();
}
}
