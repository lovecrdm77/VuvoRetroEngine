// Game window controls. Paint only invalidated child windows, never the video buffer.
#pragma once
#include <objidl.h>
#include <gdiplus.h>
#pragma comment(lib,"gdiplus.lib")
namespace rail {
using namespace Gdiplus;
static HWND strip,card,tip,hover,badgeHint,noteHint;
constexpr int TOOLS=19,CHOICES=5;
static HWND tools[TOOLS],choices[CHOICES];
static fs::path preference;
static bool pinned,compact,keyboardMode,concealed;
static int level,kind,focusIndex,top,widthPx;
static bool suppressClickKey;
static float scale=1,slide=1,origin=1,goal=1,hot[TOOLS];
static ULONGLONG started,motion,until,entered,animation,last;
static wstring title,heading,body,exitLabel;
static int hold;
static bool two;
static int toolsEnd,toolsStart=62;
static vector<int> splits;
static vector<wstring> sides;
static fs::path contentDir;
static wstring fromUtf8(const string& s){
 int n=MultiByteToWideChar(CP_UTF8,0,s.data(),int(s.size()),nullptr,0);
 wstring text(n,L' ');if(n)MultiByteToWideChar(CP_UTF8,0,s.data(),int(s.size()),text.data(),n);return text;
}
static wstring discTitle(int index){
 if(blankDisk&&index>=int(gameDisks)){
  const int n=index-int(gameDisks)-1;
  return n<0?PCText(L"빈 디스크"):n<int(more::names.size())?more::names[n]:L"–";
 }
 wstring name=wstring(PCText(L"디스크"))+L" "+to_wstring(index+1);
 if(index>=0&&index<int(sides.size())&&!sides[index].empty())name+=L" · "+sides[index];
 return name;
}
static void updateDisc(){
 if(!tools[10]||diskCount()<2)return;
 int at=mounted(0);
 const int own=int(realDisks());
 wstring text=at>=own?L"+"+to_wstring(at-own+1):(at<0?wstring(L"–"):to_wstring(at+1))+L"/"+to_wstring(own);
 wchar_t before[32];GetWindowTextW(tools[10],before,32);
 if(before!=text){SetWindowTextW(tools[10],text.c_str());InvalidateRect(tools[10],nullptr,FALSE);}
}
static wstring escLabel(){return guestEsc()?PCText(L"Esc 길게"):L"Esc";}
static int countTools(){return TOOLS;}
static void progress(int v){
 if(v==hold)return;hold=v;until=GetTickCount64()+600;
 if(strip)InvalidateRect(strip,nullptr,FALSE);
}
static ULONG_PTR token;
static int px(int v){return int(v*scale+.5f);}
static int sizeY(){return px(58);}
static bool pointing(){return systemId=="nds"||systemId=="dos"||systemId=="apple2"||systemId=="msx";}
static void roundBox(Graphics& g,Color c,float x,float y,float w,float h,float r){
 GraphicsPath p;float d=2*r;
 p.AddArc(x,y,d,d,180,90);p.AddArc(x+w-d,y,d,d,270,90);p.AddArc(x+w-d,y+h-d,d,d,0,90);p.AddArc(x,y+h-d,d,d,90,90);p.CloseFigure();
 SolidBrush b(c);g.FillPath(&b,&p);
}
static void glyph(Graphics& g,int id,Color c){
 Pen p(c,1.85f);p.SetLineCap(LineCapRound,LineCapRound,DashCapRound);p.SetLineJoin(LineJoinRound);
 auto line=[&](initializer_list<PointF> a){g.DrawLines(&p,a.begin(),int(a.size()));};
 switch(id){
 case 0:line({{11,5},{4,12},{11,19}});line({{4,12},{21,12}});break;
 case 1:g.DrawArc(&p,3,4,18,18,-56,292);line({{12,2},{12,12}});line({{15,9},{17,5},{21,6}});break;
 case 2:line({{3,6},{9,6},{11,8},{21,8},{21,19},{3,19},{3,6}});line({{3,11},{21,11}});break;
 case 3:g.DrawEllipse(&p,2,2,20,20);g.DrawArc(&p,9,6,6,6,180,260);line({{12,12},{12,13}});line({{12,17},{12,17.2f}});break;
 case 4:line({{11,2},{21,12}});line({{12,3},{8,9},{4,10},{13,19},{14,15},{20,11}});line({{2,22},{8.5f,15.5f}});
 if(pinned){p.SetWidth(2.4f);line({{16,20},{18,22},{23,16}});}break;
 case 6:g.DrawEllipse(&p,6,2,12,12);line({{12,6},{12,10}});
  line({{6,13},{3,13},{2,21},{22,21},{21,13},{18,13}});line({{7,17},{17,17}});break;
 case 7:g.DrawEllipse(&p,5,3,7,7);
  line({{2,20},{2,18},{3,15},{6,13},{11,13},{14,15},{15,18},{15,20},{2,20}});
  line({{16,8},{19,5},{19,16}});line({{17,16},{21,16}});break;
 case 8:line({{14,2},{5,14},{11,14},{10,22},{19,9},{13,9},{14,2}});break;
 case 9:line({{3,5},{12,12},{3,19},{3,5}});line({{12,5},{21,12},{12,19},{12,5}});break;
 case 11:line({{7,10},{12,15},{17,10}});break;
 case 12:if(paused)line({{6,4},{19,12},{6,20},{6,4}});else{p.SetWidth(3);line({{8,5},{8,19}});line({{16,5},{16,19}});}break;
 case 14:g.DrawEllipse(&p,5,5,14,14);g.DrawEllipse(&p,9,9,6,6);
  for(int k=0;k<8;k++){float a=k*.78539816f;g.DrawLine(&p,12+7*cosf(a),12+7*sinf(a),12+10*cosf(a),12+10*sinf(a));}break;
 case 13:line({{3,9},{7,9},{12,5},{12,19},{7,15},{3,15},{3,9}});
  if(muted){line({{16,10},{21,15}});line({{21,10},{16,15}});}else g.DrawArc(&p,6,4,15,16,-50,100);break;
 case 15:
  for(float x:{3.f,21.f})for(float y:{3.f,21.f}){
   float dx=x==3?6.f:-6.f,dy=y==3?6.f:-6.f;
   line({{x+dx,y},{full?x+dx:x,full?y+dy:y},{x,y+dy}});
  }break;
 case 5:for(int x:{5,12,19}){SolidBrush b(c);g.FillEllipse(&b,x-2,10,4,4);}break;
 case 16:if(sideBySide()){line({{2,6},{11,6},{11,18},{2,18},{2,6}});line({{13,6},{22,6},{22,18},{13,18},{13,6}});}
  else{line({{5,2},{19,2},{19,11},{5,11},{5,2}});line({{5,13},{19,13},{19,22},{5,22},{5,13}});}break;
 case 17:line({{6,22},{6,3}});line({{6,4},{20,4},{16,9},{20,14},{6,14}});break;
 case 18:line({{8,4},{3,9},{8,14}});line({{3,9},{15,9}});g.DrawArc(&p,10,9,11,11,-90,180);line({{15.5f,20},{9,20}});break;
 }
}
static void text(HDC dc,const wstring& s,RECT r,int sz,COLORREF c,UINT align,bool bold=false){
 const wchar_t* face=InterfaceLanguage()==2?L"Yu Gothic UI":InterfaceLanguage()==7?L"Microsoft YaHei UI":InterfaceLanguage()==0?L"Malgun Gothic":L"Segoe UI";
 auto font=CreateFontW(-px(sz),0,0,0,bold?600:400,0,0,0,DEFAULT_CHARSET,0,0,CLEARTYPE_QUALITY,0,face);
 auto old=SelectObject(dc,font);SetBkMode(dc,TRANSPARENT);SetTextColor(dc,c);
 DrawTextW(dc,s.c_str(),-1,&r,align|DT_NOPREFIX);SelectObject(dc,old);DeleteObject(font);
}
static int textWidth(const wstring& s,int sz,bool bold){
 RECT r{0,0,0,0};HDC dc=GetDC(strip);
 const wchar_t* face=InterfaceLanguage()==2?L"Yu Gothic UI":InterfaceLanguage()==7?L"Microsoft YaHei UI":InterfaceLanguage()==0?L"Malgun Gothic":L"Segoe UI";
 auto font=CreateFontW(-px(sz),0,0,0,bold?600:400,0,0,0,DEFAULT_CHARSET,0,0,CLEARTYPE_QUALITY,0,face);auto old=SelectObject(dc,font);
 DrawTextW(dc,s.c_str(),-1,&r,DT_CALCRECT|DT_SINGLELINE|DT_NOPREFIX);SelectObject(dc,old);DeleteObject(font);ReleaseDC(strip,dc);return r.right;
}
static int guideTop=0,guideMax=0;
static void guideScroll(int dy){
 guideTop=clamp(guideTop+dy,0,guideMax);
 InvalidateRect(card,nullptr,FALSE);
}
static void guide(HDC dc,int w,int h){
 int m=px(24),left=m,right=w-m,top=px(62),bottom=h-px(67),y=top-guideTop,row=px(44);
 const COLORREF navy=RGB(18,44,76),blue=RGB(34,80,134);
 auto fill=[&](RECT r,COLORREF c){auto b=CreateSolidBrush(c);FillRect(dc,&r,b);DeleteObject(b);};
 auto flags=DT_SINGLELINE|DT_VCENTER|DT_END_ELLIPSIS;
 text(dc,heading,{m,0,w-m,top},23,navy,flags,true);
 int state=SaveDC(dc);IntersectClipRect(dc,0,top,w,bottom);
 auto headingRow=[&](wstring a){
  fill({left,y,right,y+row-px(3)},RGB(235,243,253));
  text(dc,a,{left+px(10),y,right-px(8),y+row},16,blue,flags,true);y+=row;
 };
 auto pair=[&](wstring a,wstring b){
  int mid=left+(right-left)*58/100;
  text(dc,a,{left+px(6),y,mid,y+row},15,navy,flags,true);
  text(dc,b,{mid,y,right-px(6),y+row},15,blue,flags|DT_RIGHT);
  y+=row;fill({left,y-1,right,y},RGB(217,228,240));
 };
 const bool split=arcade()&&two&&w>=px(660);
 int start=y,end=y;
 for(int p=0;p<(arcade()&&two?2:1);p++){
  if(split){int half=(w-px(20))/2;y=start;left=p?half+px(20):m;right=p?w-m:half;}
  headingRow(wstring(PCText(L"게임 조작"))+(arcade()?(p?L"   2P":L"   1P"):L""));
  auto bind=[&](wstring name,int i){pair(name,controls::keyName(controls::vk[p][i]));};
  if(guestEsc()){
   pair(PCText(L"키보드 입력"),systemId=="apple2"?L"Apple II":systemId=="dos"?L"DOS":L"MSX");
   if(systemId!="apple2")pair(systemId=="dos"?L"F1 – F10":L"F1 – F5",PCText(L"게임 키"));
   if(systemId!="dos"){
    const wstring keys=PCText(L"키패드");
    pair(PCText(L"조이스틱"),keys+L"  8 4 6 2");pair(wstring(PCText(L"조이스틱"))+L"  1 · 2",keys+L"  0  .");
   }
  }else{
   for(int i=0;i<4;i++)bind(wstring(1,L"↑↓←→"[i]),4+i);
   if(arcade()){
    bind(PCText(L"동전"),2);bind(PCText(L"시작"),3);
    int n=0;for(int i:{8,0,9,1,10,11}){if(p&&n==4)break;bind(to_wstring(++n),i);}
   }else{
    bind(PCText(L"시작"),3);
    if(systemId!="md"&&systemId!="sms"&&systemId!="gg")bind(PCText(L"선택"),2);
    bool sony=systemId=="psp"||systemId=="psx";
    bind(sony?L"×":L"B",0);bind(sony?L"○":L"A",8);
    if(sony||systemId=="snes"||systemId=="nds"||systemId=="md"){bind(sony?L"□":L"Y",1);bind(sony?L"△":L"X",9);}
    if(sony||systemId=="gba"||systemId=="snes"||systemId=="nds"||systemId=="md"){
     bind(systemId=="md"?L"Z":L"L",10);bind(systemId=="md"?L"C":L"R",11);
    }
    if(systemId=="psx"){bind(L"L2",12);bind(L"R2",13);bind(L"L3",14);bind(L"R3",15);}
   }
  }
  end=max(y,end);
 }
 left=m;right=w-m;y=end+px(14);
 headingRow(PCText(L"게임 도구"));
 pair(PCText(L"일시정지"),arcade()?L"P / Pause":L"Pause");
 const wstring pad=guestEsc()?L"":wstring(L"   ")+PCText(L"키패드")+L"  ";
 pair(PCText(L"마크"),L"F11"+(pad.empty()?L"":pad+L"/"));pair(PCText(L"리콜"),L"F12"+(pad.empty()?L"":pad+L"*"));
 pair(PCText(L"저장"),fkey(5));pair(PCText(L"이어하기"),fkey(8));
 pair(PCText(L"자동 발사"),fkey(7));pair(PCText(L"빨리 감기"),fkey(9));
 if(diskCount()>1)pair(PCText(L"디스크"),fkey(10));
 pair(PCText(L"다시 시작"),fkey(2));pair(PCText(L"게임 도구"),fkey(6));
 pair(PCText(L"전체 화면"),L"Alt+Enter");pair(PCText(L"저장하고 나가기"),escLabel());
 text(dc,PCText(L"게임 엔진은 별도 프로그램(GPL)입니다."),{m,y+px(8),right,y+px(31)},13,blue,flags);
 text(dc,L"GPL-3.0+   Engine/COPYING   Engine/Source   Engine/SOURCES.txt",{m,y+px(32),right,y+px(76)},13,blue,DT_WORDBREAK);
 guideMax=max(0,y+px(78)+guideTop-bottom);
 RestoreDC(dc,state);
 if(guideTop>guideMax)guideScroll(0);
 if(guideMax){
  int height=bottom-top,thumb=max(px(24),height*height/(height+guideMax));
  int at=top+(height-thumb)*guideTop/guideMax;
  fill({w-px(12),at,w-px(7),at+thumb},RGB(154,181,210));
 }
}

namespace settings {static void paint(HDC,int,int);static void quick(int,int);}
static int noteIcon=17;
static ULONGLONG noteEnd;
static void draw(HWND h,HDC target,int id){
 RECT r;GetClientRect(h,&r);int w=r.right,y=r.bottom;if(!w||!y)return;
 HDC dc=CreateCompatibleDC(target);auto bitmap=CreateCompatibleBitmap(target,w,y);auto old=SelectObject(dc,bitmap);
 bool button=id>=0,menu=id>=30,press=button&&(SendMessageW(h,BM_GETSTATE,0,0)&BST_PUSHED);
 bool focus=button&&GetFocus()==h&&keyboardMode,on=id==4&&pinned||id==8&&automatic||id==9&&fast||id==12&&paused||id==13&&muted;
 {
  Graphics g(dc);g.SetSmoothingMode(SmoothingModeAntiAlias);
  g.Clear(Color(id==-2||menu?0xffffffff:0xff141e33));
  if(button){
   float t=menu?(h==hover?1.f:0.f):hot[id],pad=press?3.f:1.f;
   if(focus)roundBox(g,Color(0xff9deddb),0,0,float(w),float(y),px(11));
   Color fill=menu?Color(h==hover?0xffdeecff:0xffedf4fe):on?Color(0xff55ceb2):Color(255,BYTE(36+25*t),BYTE(51+27*t),BYTE(76+29*t));
   roundBox(g,fill,pad*scale,pad*scale,w-2*pad*scale,y-2*pad*scale,px(10));
   if(!menu&&id!=10){
    float f=scale*(press?.92f:1.f);
    g.TranslateTransform(w/2.f-12*f,y/2.f-12*f+(press?scale:0));g.ScaleTransform(f,f);
    // Nothing to go back to, or a game that cannot be kept: there, but dim.
    const bool idle=id==17&&!marks::can||id==18&&(!marks::can||marks::list.empty());
    glyph(g,id,Color(on?0xff12263b:idle?0xff8093ad:0xffeff6ff));
   }
  }
 }
 if(menu||id==10){
  wchar_t label[512]={};GetWindowTextW(h,label,512);
  text(dc,label,r,14,IsWindowEnabled(h)?(menu?RGB(22,55,98):RGB(242,248,255)):RGB(150,164,182),DT_CENTER|DT_VCENTER|DT_SINGLELINE|DT_END_ELLIPSIS,true);
 }else if(id==-3){
  wchar_t label[180]={};GetWindowTextW(h,label,180);
  text(dc,label,r,14,RGB(239,246,255),DT_CENTER|DT_VCENTER|DT_SINGLELINE,true);
 }else if(id==-4){
  {Graphics g(dc);g.SetSmoothingMode(SmoothingModeAntiAlias);const float f=scale*.9f;g.TranslateTransform(float(px(14)),y/2.f-12*f);g.ScaleTransform(f,f);glyph(g,noteIcon,Color(0xff6de8cd));}
  wchar_t label[180]={};GetWindowTextW(h,label,180);
  text(dc,label,{px(44),0,w-px(8),y},15,RGB(239,246,255),DT_VCENTER|DT_SINGLELINE|DT_END_ELLIPSIS,true);
 }else if(id==-1){
  int left=px(toolsStart),right=toolsEnd;
  for(int at:splits){RECT line{at,px(17),at+max(1,px(1)),y-px(17)};auto brush=CreateSolidBrush(RGB(112,142,178));FillRect(dc,&line,brush);DeleteObject(brush);}
  if(hold){
   RECT line{left,y-px(6),left+(right-left)*hold/100,y-px(2)};
   auto brush=CreateSolidBrush(RGB(109,232,205));FillRect(dc,&line,brush);DeleteObject(brush);
  }
  if(right-left>px(65))text(dc,hold?PCText(L"계속 누르면 끝내기"):title,{left,0,right,y},15,RGB(234,242,255),DT_CENTER|DT_VCENTER|DT_SINGLELINE|DT_END_ELLIPSIS,true);
 }else if(id==-2&&kind==114){settings::paint(dc,w,y);
 }else if(id==-2&&kind==103){guide(dc,w,y);
 }else if(id==-2){
  text(dc,heading,{px(18),px(11),w-px(16),px(40)},20,RGB(20,44,74),DT_SINGLELINE|DT_VCENTER,true);
  text(dc,body,{px(18),px(46),w-px(18),y-px(52)},15,RGB(36,66,100),DT_WORDBREAK);
 }
 // The controls are still real accessible buttons, but their pixels are
 // part of their parent's single buffered paint, including the first frame.
 if(id==-1||id==-2){
  auto buttons=id==-1?tools:choices;
  for(int i=0;i<(id==-1?countTools():level);++i){
   HWND b=buttons[i];if(!b||!(GetWindowLongPtrW(b,GWL_STYLE)&WS_VISIBLE))continue;
   RECT pos;GetWindowRect(b,&pos);MapWindowPoints(nullptr,h,(POINT*)&pos,2);
   int state=SaveDC(dc);SetViewportOrgEx(dc,pos.left,pos.top,nullptr);
   draw(b,dc,i+(id==-1?0:30));RestoreDC(dc,state);
  }
 }
 // WM_PRINTCLIENT has no window region in the destination DC. Reuse the
 // live window's clip so rounded corners also survive off-screen composition.
 int saved=SaveDC(target);
 if(saved&&h==card&&(kind==103||kind==114)){
  auto region=CreateRectRgn(0,0,0,0);
  if(GetWindowRgn(h,region)!=ERROR){
   POINT origin{};LPtoDP(target,&origin,1);OffsetRgn(region,origin.x,origin.y);
   ExtSelectClipRgn(target,region,RGN_AND);
  }
  DeleteObject(region);
 }
 BitBlt(target,0,0,w,y,dc,0,0,SRCCOPY);if(saved)RestoreDC(target,saved);
SelectObject(dc,old);DeleteObject(bitmap);DeleteDC(dc);
}
// Both popovers use the game window's DPI. No nested OS menu loop.
struct Entry {
 int id;
 wstring label,value;
 bool checked=false;
};
struct Column {
 wstring name;
 vector<Entry> rows;
 int first=0,selected=-1;
 void select(int index,int page){
  selected=clamp(index,0,int(rows.size())-1);
  first=clamp(first,max(0,selected-page+1),selected);
 }
};
static vector<Column> menus;
static HWND flyout;
static int pageId,activeCol,visibleCount,rowH,headH,colW,columns,hoverCol=-1,hoverRow=-1,returnRow,returnScroll;
static bool diskPage;
static bool listing(){return kind==110||kind==111;}
static Column& column(int index){return menus[pageId+index];}
static void pick(int c,int i);
static void positionList(){
 if(!listing())return;
 RECT box,anchor;GetClientRect(window,&box);
 auto source=tools[diskPage&&IsWindowVisible(tools[11])?11:5];
 GetWindowRect(source,&anchor);MapWindowPoints(nullptr,window,(POINT*)&anchor,2);
 columns=diskPage?int(menus.size()):1;
 rowH=px(38);headH=diskPage||pageId?px(41):px(6);
 int margin=px(6),y=sizeY()+margin;
 int end=clamp(int(anchor.right),margin,int(box.right)-margin);
 int w=min(px(diskPage?columns*318:392),end-margin);
 if(w<px(columns*128)){w=min(px(columns*128),int(box.right)-2*margin);end=max(end,w+margin);}
 colW=w/columns;
 int most=1;for(int c=0;c<columns;c++)most=max(most,int(column(c).rows.size()));
 visibleCount=clamp((int(box.bottom)-y-headH-2*margin)/rowH,1,most);
 int height=headH+visibleCount*rowH+margin;
 for(int c=0;c<columns;c++){
  auto& list=column(c);list.first=clamp(list.first,0,max(0,int(list.rows.size())-visibleCount));
  list.select(list.selected,visibleCount);
 }
 SetWindowPos(flyout,HWND_TOP,end-w,y,w,height,SWP_NOACTIVATE|SWP_SHOWWINDOW);
 auto region=CreateRoundRectRgn(0,0,w+1,height+1,px(24),px(24));
 if(!SetWindowRgn(flyout,region,TRUE))DeleteObject(region);
 InvalidateRect(flyout,nullptr,FALSE);
}
static void paintList(HDC target){
 if(!listing())return;
 RECT rc;GetClientRect(flyout,&rc);
 HDC dc=CreateCompatibleDC(target);auto bmp=CreateCompatibleBitmap(target,rc.right,rc.bottom);auto old=SelectObject(dc,bmp);
 constexpr COLORREF mint=RGB(9,106,112),white=RGB(19,43,73),dim=RGB(56,80,114);
 auto line=[&](const wstring& s,int x,int y,int w,int h,int size,COLORREF color,UINT side=DT_LEFT,bool bold=false){
  if(w>0)text(dc,s,{x,y,x+w,y+h},size,color,DT_SINGLELINE|DT_VCENTER|DT_END_ELLIPSIS|side,bold);
 };
 auto box=[&](DWORD color,int x,int y,int w,int h,int radius){
  Graphics g(dc);g.SetSmoothingMode(SmoothingModeAntiAlias);roundBox(g,Color(color),x,y,w,h,px(radius));
 };
 {Graphics g(dc);g.Clear(Color(0xffffffff));}
 for(int c=0;c<columns;++c){
  auto& list=column(c);int x=c*colW,count=int(list.rows.size());
  if(c){auto pen=CreateSolidBrush(RGB(216,228,240));RECT r{x,px(12),x+1,rc.bottom-px(12)};FillRect(dc,&r,pen);DeleteObject(pen);}
  if(diskPage||pageId){
   if(!diskPage&&hoverRow==-2)box(0xffe5effb,x+px(6),px(4),colW-px(12),headH-px(6),8);
   line((diskPage?L"":L"‹  ")+list.name,x+px(16),0,colW-px(30),headH,16,mint,DT_LEFT,true);
  }
  for(int j=0;j<visibleCount&&list.first+j<count;j++){
   int i=list.first+j,y=headH+j*rowH;
   auto& item=list.rows[i];
   if(i>list.first){RECT rule{x+px(16),y,x+colW-px(16),y+1};auto pen=CreateSolidBrush(RGB(219,230,242));FillRect(dc,&rule,pen);DeleteObject(pen);}
   if(!item.id){line(item.label,x+px(17),y,colW-px(30),rowH,14,mint,DT_LEFT,true);continue;}
   bool over=hoverCol==c&&hoverRow==i,marked=activeCol==c&&list.selected==i;
   if(over||marked||item.checked)box(over?0xffddecff:marked?0xffedf4fe:0xffdef7ee,x+px(6),y+px(1),colW-px(14),rowH-px(2),8);
   int l=x+px(diskPage||pageId?34:17),r=x+colW-px(19);
   if(item.checked){
    Graphics g(dc);g.SetSmoothingMode(SmoothingModeAntiAlias);Pen p(Color(0xff078273),2.2f*scale);
    int mid=y+rowH/2;Point points[]={{x+px(14),mid},{x+px(18),mid+px(4)},{x+px(26),mid-px(5)}};g.DrawLines(&p,points,3);
   }
   if(item.id<0){line(L"›",r-px(12),y,px(12),rowH,20,dim,DT_RIGHT);r-=px(19);}
   if(!item.value.empty()){
    int width=(r-l)/2;
    line(item.value,r-width,y,width,rowH,14,dim,DT_RIGHT);r-=width+px(6);
   }
   line(item.label,l,y,r-l,rowH,15,item.checked?mint:white,DT_LEFT,item.checked);
  }
  if(count>visibleCount){
   int track=rowH*visibleCount,thumb=max(px(18),track*visibleCount/count);
   box(0xff7996b6,x+colW-px(6),headH+(track-thumb)*list.first/(count-visibleCount),px(3),thumb,1);
  }
 }
 BitBlt(target,0,0,rc.right,rc.bottom,dc,0,0,SRCCOPY);
 SelectObject(dc,old);DeleteObject(bmp);DeleteDC(dc);
}
static void listKey(WPARAM k,bool repeat){
 auto& list=column(activeCol);int n=int(list.rows.size()),i=list.selected;
 hoverCol=hoverRow=-1;
 if(k==VK_RETURN||k==VK_SPACE){if(!repeat){suppressClickKey=true;pick(activeCol,i);}return;}
 if(k==VK_LEFT&&pageId&&!diskPage){pick(0,-2);return;}
 if(k==VK_RIGHT&&!diskPage&&list.rows[i].id<0){pick(0,i);return;}
 if(columns==2&&(k==VK_LEFT||k==VK_RIGHT||k==VK_TAB)){
  activeCol=1-activeCol;
 }else{
  int delta=k==VK_UP||k==VK_LEFT||k==VK_PRIOR||(k==VK_TAB&&GetKeyState(VK_SHIFT)<0)?-1:1;
  if(k==VK_HOME)i=-1;
  else if(k==VK_END){i=n;delta=-1;}
  else if(k==VK_NEXT||k==VK_PRIOR)i=clamp(i+delta*visibleCount,0,n-1)-delta;
  else if(k!=VK_UP&&k!=VK_DOWN&&k!=VK_TAB&&k!=VK_LEFT&&k!=VK_RIGHT)return;
  do{i=(i+n+delta)%n;}while(!list.rows[i].id);
  list.select(i,visibleCount);
 }
 InvalidateRect(flyout,nullptr,FALSE);
}
static void itemHint(const wstring& label,bool create=false);
static void scrollList(WPARAM k,LPARAM pos){
 if(!listing())return;
 POINT p{short(LOWORD(pos)),short(HIWORD(pos))};ScreenToClient(flyout,&p);
 int c=clamp(int(p.x)/colW,0,columns-1);
 auto& list=column(c);
 int delta=GET_WHEEL_DELTA_WPARAM(k);
 list.first=clamp(list.first+(delta<0?3:-3),0,max(0,int(list.rows.size())-visibleCount));
 hoverCol=hoverRow=-1;itemHint(L"");InvalidateRect(flyout,nullptr,FALSE);
}
static void itemHint(const wstring& label,bool create){
 static wstring value;
 value=label;
 TOOLINFOW info{};info.cbSize=sizeof(info);info.hwnd=strip;info.uFlags=TTF_IDISHWND|TTF_SUBCLASS;
 info.uId=(UINT_PTR)flyout;info.lpszText=value.data();
 SendMessageW(tip,TTM_SETMAXTIPWIDTH,0,px(420));
 SendMessageW(tip,create?TTM_ADDTOOLW:TTM_UPDATETIPTEXTW,0,(LPARAM)&info);
 if(label.empty())SendMessageW(tip,TTM_POP,0,0);
}
static void listMouse(UINT m,LPARAM pos){
 int x=short(LOWORD(pos)),y=short(HIWORD(pos));
 int c=clamp(x/colW,0,columns-1);
 auto& list=column(c);int at=y<headH?(pageId&&!diskPage?-2:-1):(y-headH)/rowH+list.first;
 if(at>=list.first+visibleCount||at>=int(list.rows.size())||at>=0&&!list.rows[at].id)at=-1;
 if(x-c*colW>=colW-px(9)&&y>=headH&&int(list.rows.size())>visibleCount){
  if(m==WM_LBUTTONDOWN){
   int maxFirst=int(list.rows.size())-visibleCount;
   list.first=clamp((y-headH)*int(list.rows.size())/(rowH*visibleCount)-visibleCount/2,0,maxFirst);
   InvalidateRect(flyout,nullptr,FALSE);
  }
  at=-1;
 }
 if(m==WM_LBUTTONDOWN){if(at!=-1)pick(c,at);return;}
 if(hoverCol!=c||hoverRow!=at){
  hoverCol=c;hoverRow=at;
  if(at>=0){
   activeCol=c;list.selected=at;
   auto& row=list.rows[at];
   itemHint(row.label+(row.value.empty()?L"":L" · "+row.value));
  }else itemHint(L"");
  TRACKMOUSEEVENT t={sizeof(t),TME_LEAVE,flyout,0};TrackMouseEvent(&t);
  InvalidateRect(flyout,nullptr,FALSE);
 }
}

static void menu(bool onlyDisk);
struct StripImage {
 HDC dc=nullptr;HBITMAP bitmap=nullptr;HGDIOBJ old=nullptr;int w=0,h=0;
 wstring paintedTitle,discText;
 int progress=-1,flags=-1;
 HWND focus=nullptr;
 struct State{float over;LRESULT pushed;bool visible;};
 State buttons[32]{};
 // The child buttons also receive WM_PAINT when the strip stops moving.
 // Recompose only when pixels changed, not for each expose notification.
 void ensure(){
  int bits=int(pinned)|(automatic<<1)|(fast<<2)|(paused<<3)|(muted<<4)|(keyboardMode<<5)|(marks::can<<7)|(marks::list.empty()<<8)|(sideBySide()<<9);
  if(tools[10]&&IsWindowEnabled(tools[10]))bits|=64;
  HWND key=keyboardMode?GetFocus():nullptr;
  wchar_t label[512]={};if(tools[10])GetWindowTextW(tools[10],label,512);
  bool dirty=!dc||paintedTitle!=title||progress!=hold||flags!=bits||focus!=key||discText!=label;
  for(int i=0;i<countTools();++i){
   auto b=tools[i];if(!b)continue;
   State s{hot[i],SendMessageW(b,BM_GETSTATE,0,0)&BST_PUSHED,(GetWindowLongPtrW(b,GWL_STYLE)&WS_VISIBLE)!=0};
   auto& oldButton=buttons[i];
   if(oldButton.over!=s.over||oldButton.pushed!=s.pushed||oldButton.visible!=s.visible)dirty=true;
   oldButton=s;
  }
  if(!dirty)return;
  paintedTitle=title;progress=hold;flags=bits;focus=key;discText=label;
  take();
 }
 void clear(){if(dc){SelectObject(dc,old);DeleteObject(bitmap);DeleteDC(dc);dc=nullptr;}}
 ~StripImage(){clear();}
 void take(){
  clear();w=widthPx;h=sizeY();HDC target=GetDC(strip);
  dc=CreateCompatibleDC(target);bitmap=CreateCompatibleBitmap(target,w,h);ReleaseDC(strip,target);
  old=SelectObject(dc,bitmap);draw(strip,dc,-1);
 }
};
static StripImage image;
static Clock::time_point slideStart,nextSlide;
static chrono::nanoseconds refreshStep;
static HMONITOR refreshDisplay;
static bool moving(){return slide!=goal;}
// A short word in the corner, where it is least in the way: the bar stays out of the picture.
static void note(int what,const wstring& message){
 if(!noteHint)return;
 noteIcon=what==marks::MARK?17:18;noteEnd=GetTickCount64()+marks::again;SetWindowTextW(noteHint,message.c_str());
 RECT r;GetClientRect(window,&r);
 const int h=px(42),w=min(int(r.right)-px(24),px(60)+textWidth(message,15,true));
 SetWindowPos(noteHint,HWND_TOP,r.right-w-px(16),r.bottom-h-px(16),w,h,SWP_NOACTIVATE|SWP_SHOWWINDOW);
 auto region=CreateRoundRectRgn(0,0,w+1,h+1,px(18),px(18));if(!SetWindowRgn(noteHint,region,TRUE))DeleteObject(region);
 InvalidateRect(noteHint,nullptr,FALSE);InvalidateRect(strip,nullptr,FALSE);
}
static void layout(){
 image.clear();
 if(!strip)return;
 if(noteEnd){noteEnd=0;ShowWindow(noteHint,SW_HIDE);}
 RECT r;GetClientRect(window,&r);if(!r.right||!r.bottom)return;
 scale=GetDpiForWindow(window)/96.f;
 bool large=kind==103||kind==114;
 scale=min(scale,min(r.right/(large?420.f:arcade()?398.f:320.f),r.bottom/(large?342.f:kind==102?300.f:250.f)));
 const bool multi=diskCount()>1,screens=systemId=="nds";
 compact=r.right<px((arcade()?924:848)+108+(screens?48:0));widthPx=r.right;barHeight=pinned?sizeY():0;
 top=int((slide-1)*sizeY());
 SetWindowPos(strip,0,0,top,r.right,sizeY(),SWP_NOZORDER|SWP_NOACTIVATE);
 int offset=px(12);
 // In a narrow window the rest is in the list behind the three dots.
 bool here[TOOLS]={true};for(int i:{4,14,15})here[i]=true;
 // Mark and recall lead the right group, a line apart from the rest and far from the way back (owner 2026-12-24).
 // Only the very narrowest window has them in the list.
 const int coins=arcade()?96:0;here[17]=here[18]=r.right/scale>=406+coins;const int marked=here[17]?108:0;toolsStart=(coins?60:62)+coins;splits.clear();
 if(!compact){for(int i:{3,2,1,13,12,9,8})here[i]=true;here[16]=screens;here[10]=here[11]=multi;}
 else{
  here[5]=true;float room=r.right/scale-toolsStart-marked-4*48-24-76;
  auto fit=[&](bool wanted,int width,initializer_list<int> ids){if(wanted&&room>=width){room-=width;for(int i:ids)here[i]=true;}};
  fit(multi,115,{10,11});fit(screens,48,{16});fit(true,108,{8,9});
 }
 // From the right; -1 is a dividing line (order and groups: owner 2026-12-24).
 bool divide=false;
 for(int i:{0,4,5,3,-1,14,1,2,-1,16,15,13,-1,12,9,8,-1,11,10,-1,18,17}){
  if(i<0){divide=true;continue;}
  const bool show=here[i];
  auto b=tools[i];ShowWindow(b,show?SW_SHOWNA:SW_HIDE);if(!show)continue;
  int width=px(i==11?31:i==10?66:42);
  const bool first=i==0;
  if(divide){splits.push_back(r.right-offset-px(3));offset+=px(12);divide=false;}
  MoveWindow(b,first?px(12):r.right-offset-width,px(8),width,px(42),TRUE);
  if(!first)offset+=width+(i==11?0:px(6));
 }
 toolsEnd=r.right-offset;
 updateDisc();
 if(arcade())for(int i=6;i<8;i++){
  MoveWindow(tools[i],px(60+48*(i-6)),px(8),px(42),px(42),TRUE);ShowWindow(tools[i],SW_SHOWNA);
 }
 InvalidateRect(strip,nullptr,FALSE);
 if(listing()){menu(diskPage);return;}
 if(kind){
  // Help and settings share the same top clearance and corner radius.
  const int gap=px(10);
  int w=min(px(large?880:504),int(r.right)-px(14)),y=large?min(px(780),int(r.bottom)-sizeY()-2*gap):px(kind==101||kind==116?208:kind==102?282:238);
  int start=large?max(sizeY()+gap,int(r.bottom-y)/2):min(sizeY()+px(12),int(r.bottom)-y-px(6));
  SetWindowPos(card,HWND_TOP,(r.right-w)/2,start,w,y,SWP_NOACTIVATE);
  auto region=CreateRoundRectRgn(0,0,w+1,y+1,px(large?34:28),px(large?34:28));if(!SetWindowRgn(card,region,TRUE))DeleteObject(region);
  for(int i=0;i<level;i++){
   if(kind==103){MoveWindow(choices[i],w-px(150),y-px(54),px(126),px(40),TRUE);continue;}
   bool row=kind==101||kind==107||kind==108||kind==109||kind==116;
   int bw=row?(w-px(38))/2:w-px(28);
   MoveWindow(choices[i],px(14)+(row?i*(bw+px(10)):0),row||!body.empty()?y-px(51):px(46+44*i),bw,px(38),TRUE);
  }
  InvalidateRect(card,nullptr,FALSE);
 }
}
// Use the monitor's presentation cadence independently of emulated frame rate.
static void advance(){
 if(!moving())return;
 auto now=Clock::now();
 if(now<nextSlide)return;
 do{nextSlide+=refreshStep;}while(nextSlide<=now);
 float t=min(1.f,chrono::duration<float,milli>(now-slideStart).count()/160.f);
 slide=t>=1?goal:origin+(goal-origin)*(t*t*(3-2*t));
 int y=int(round((slide-1)*sizeY()));
 if(top!=y){
  top=y;
  SetWindowPos(strip,0,0,top,0,0,SWP_NOSIZE|SWP_NOZORDER|SWP_NOACTIVATE|SWP_NOCOPYBITS);
  RedrawWindow(strip,nullptr,nullptr,RDW_INVALIDATE|RDW_UPDATENOW|RDW_NOCHILDREN);
 }
 if(!moving())InvalidateRect(strip,nullptr,FALSE);
}
static void reveal(bool visible,ULONGLONG){
 float target=visible?1.f:0.f;
 if(goal!=target){
  origin=slide;goal=target;slideStart=nextSlide=Clock::now();
  auto display=MonitorFromWindow(window,MONITOR_DEFAULTTONEAREST);
  if(!refreshStep.count()||display!=refreshDisplay){
   MONITORINFOEXW mi{};mi.cbSize=sizeof(mi);DEVMODEW dm{};dm.dmSize=sizeof(dm);
   int hz=60;
   if(GetMonitorInfoW(display,&mi)&&EnumDisplaySettingsW(mi.szDevice,ENUM_CURRENT_SETTINGS,&dm)&&dm.dmDisplayFrequency>1)
    hz=clamp(int(dm.dmDisplayFrequency),30,240);
   refreshStep=chrono::nanoseconds(1000000000/hz);refreshDisplay=display;
  }
  if(moving())image.ensure();
 }
 advance();
}
static void moved(){
 motion=GetTickCount64();if(concealed){concealed=false;SetCursor(LoadCursor(nullptr,IDC_ARROW));}
}
static wstring savedLabel;
static ULONGLONG labelEnd;
static void feedback(LPCWSTR message){
 if(!labelEnd)savedLabel=title;
 title=message;labelEnd=until=GetTickCount64()+2100;InvalidateRect(strip,nullptr,FALSE);
}
static void showBadge(HWND h){
 if(!badgeHint)return;
 if(!h||!IsWindowVisible(h)||kind||top<0){ShowWindow(badgeHint,SW_HIDE);return;}
 wchar_t label[180]={};GetWindowTextW(h,label,180);
 SetWindowTextW(badgeHint,label);
 RECT r;GetWindowRect(h,&r);MapWindowPoints(nullptr,window,(POINT*)&r,2);
 int w=min(widthPx-px(12),px(max(92,26+int(wcslen(label))*12))),y=px(33);
 int x=clamp((int(r.left)+int(r.right)-w)/2,px(6),widthPx-w-px(6));
 SetWindowPos(badgeHint,HWND_TOP,x,sizeY()+px(6),w,y,SWP_NOACTIVATE|SWP_SHOWWINDOW);
 auto region=CreateRoundRectRgn(0,0,w+1,y+1,px(14),px(14));if(!SetWindowRgn(badgeHint,region,TRUE))DeleteObject(region);
 InvalidateRect(badgeHint,nullptr,FALSE);
}
static void tick(){
 if(noteEnd&&GetTickCount64()>=noteEnd){noteEnd=0;ShowWindow(noteHint,SW_HIDE);}
 static bool oldPause;
 if(oldPause!=paused){oldPause=paused;InvalidateRect(tools[12],nullptr,FALSE);}
 static ULONGLONG refresh;
 if(GetTickCount64()>=refresh){refresh=GetTickCount64()+250;updateDisc();}
 if(labelEnd&&GetTickCount64()>=labelEnd){title=savedLabel;labelEnd=0;InvalidateRect(strip,nullptr,FALSE);}
 if(!strip||IsIconic(window))return;
 if(IsWindowVisible(badgeHint)&&(kind||top<0||!hover))showBadge(nullptr);
 auto now=GetTickCount64();
 POINT cursor;GetCursorPos(&cursor);POINT p=cursor;ScreenToClient(window,&p);RECT area;GetClientRect(window,&area);
 bool inside=active()&&p.x>=0&&p.x<widthPx&&p.y>=0&&p.y<area.bottom;
 bool edge=inside&&p.y<px(40)&&!touched;
 if(!edge)entered=0;else if(!entered)entered=now;
 bool over=inside&&p.y<top+sizeY();
 bool show=over||(edge&&(!pointing()||now-entered>=150));
 if(show||kind||keyboardMode)until=now+800;
 reveal(pinned||show||kind||keyboardMode||now<until||now-started<2000,now);
 bool hide=inside&&!pointing()&&!over&&!kind&&!keyboardMode&&now-motion>=2000&&(concealed||WindowFromPoint(cursor)==window);
 if(hide!=concealed){concealed=hide;SetCursor(hide?nullptr:LoadCursor(nullptr,IDC_ARROW));}
 for(int i=0;i<countTools();i++){
  float to=tools[i]==hover?1.f:0.f;
  if(hot[i]!=to){float d=(now-last)/120.f;hot[i]=to?min(1.f,hot[i]+d):max(0.f,hot[i]-d);InvalidateRect(tools[i],nullptr,FALSE);}
 }
 last=now;
}
static void selectTool(int step){
 HWND* list=kind?choices:tools;int n=kind?level:countTools();
 for(int j=0;j<n;j++){
  focusIndex=(focusIndex+step+n)%n;HWND b=list[focusIndex];
  if(IsWindowVisible(b)&&IsWindowEnabled(b)){SetFocus(b);InvalidateRect(b,nullptr,FALSE);break;}
 }
}
static void dismiss(){
 if(listing()){itemHint(L"");ShowWindow(flyout,SW_HIDE);menus.clear();hoverRow=hoverCol=-1;}
 kind=0;keyboardMode=false;hover=nullptr;ShowWindow(card,SW_HIDE);SetFocus(window);until=GetTickCount64()+800;
}
static void popup(int which,LPCWSTR name,const wstring& message,initializer_list<wstring> labels){
 if(listing())dismiss();
 if(noteEnd){noteEnd=0;ShowWindow(noteHint,SW_HIDE);}
 kind=which;heading=name;body=message;level=0;hover=nullptr;keyboardMode=true;
 SendMessageW(tip,TTM_POP,0,0);
 SetWindowTextW(card,(heading+L" "+message).c_str());
 for(auto& s:labels){
  HWND b=choices[level++];
  SetWindowTextW(b,s.c_str());ShowWindow(b,SW_SHOWNA);
  EnableWindow(b,which!=102||(level==3?fs::exists(fs::u8path(saves)/"before.state"):level!=4||marks::undo.kept));
 }
 for(int i=level;i<CHOICES;i++)ShowWindow(choices[i],SW_HIDE);
 layout();ShowWindow(card,SW_SHOWNA);RedrawWindow(card,nullptr,nullptr,RDW_INVALIDATE|RDW_UPDATENOW|RDW_NOCHILDREN);focusIndex=-1;selectTool(1);
}
static void notice(LPCWSTR msg){popup(105,L"VuvoRetro",msg,{PCText(L"닫기")});}
static void remember(){
 auto data=to_string(automatic)+" "+to_string(rapidMask)+" "+to_string(shape)+" "+to_string(effect)+" "+to_string(slotIndex);
 if(!persist(fs::u8path(saves)/"controls-v1.txt",data.data(),data.size()))notice(PCText(L"저장 실패"));
}
static void capabilities(int* out){
 int modes=1,packs=1,midi=1;
 if(systemId=="msx"){
  int n=0;for(auto label:{L"MSX",L"MSX2",L"MSX2+",L"MSXturboR"}){
   ++n;if(fs::exists(fs::u8path(assets)/"Machines"/label/"config.ini"))modes|=1<<n;
  }
  packs|=4;
  if(fs::exists(contentDir/"extra-fmpac.rom"))packs|=34;
  if(getenv("VUVO_MODEL"))packs|=8;
  if(fs::exists(contentDir/"extra-moon.rom"))packs|=16;
  if(fs::exists(contentDir/"extra-dos2.rom"))packs|=128;
 }else if(systemId=="dos"){
  if(fs::exists(contentDir/"dosbox.sf2"))midi|=2;
  if(fs::exists(contentDir/"MT32_CONTROL.ROM"))midi|=4;
  if(fs::exists(contentDir/"CM32L_CONTROL.ROM"))midi|=8;
 }
 out[0]=modes;out[1]=packs;out[2]=midi;
}
static bool commitHardware(){
 auto data=to_string(pendingHardware[0])+" "+to_string(pendingHardware[1])+" "+to_string(pendingHardware[2]);
 return persist(fs::u8path(saves)/"machine-v1.txt",data.data(),data.size());
}
static void changeDisc(int unit,int to){
 manualInput=true;more::turns=99;bool ok=mountDisk(unit,to);
 updateDisc();
 if(ok)feedback(discTitle(to).c_str());else notice(PCText(L"디스크를 바꿀 수 없습니다. 원래 디스크를 확인해 주세요."));
}
static void updateBindings(){
  if(!arcade())return;
  for(int i=0;i<2;i++)SetWindowTextW(tools[6+i],controls::badge(0,2+i).c_str());
 }
#include "GameSettings.h"
 static void command(int id);
static void menu(bool onlyDisk){
 clearKeys();keyboardMode=true;SetFocus(window);SendMessageW(tip,TTM_POP,0,0);
 diskPage=onlyDisk;pageId=activeCol=0;hoverCol=hoverRow=-1;
 menus.clear();menus.push_back({PCText(L"더 보기")});
 int root=0;
 auto add=[](int h,int id,wstring label,bool checked=false){
  wstring value;auto p=label.find(L'	');
  if(p!=wstring::npos){value=label.substr(p+1);label.resize(p);}
  menus[h].rows.push_back({id,label,value,checked});
  if(checked&&h&&!diskPage){
   auto& info=menus[0].rows.back().value;
   if(!info.empty())info+=L" · ";info+=label;
  }
 };
 auto group=[&](int parent,LPCWSTR name){
  int id=int(menus.size());add(parent,-id,name);menus.push_back({name});return id;
 };
 if(onlyDisk){
  if(systemId=="apple2")menus.push_back({PCText(L"드라이브 2")});
  menus[0].name=systemId=="apple2"?PCText(L"드라이브 1"):PCText(L"디스크");
  for(int j=0;j<int(menus.size());j++){
   int at=mounted(j);menus[j].selected=max(0,at);
   for(unsigned i=0;i<diskCount();++i)add(j,1,discTitle(i),int(i)==at);
   if(blankDisk){
    add(j,2,PCText(L"다른 디스크 넣기…"));
    if(!j)add(j,3,PCText(L"디스크를 처음 상태로"));
   }
  }
  chooseDrive(0);
 }else{
  auto missing=[](int i){return !IsWindowVisible(tools[i]);};
  if(missing(12)||missing(8)||missing(3)||(diskCount()>1&&missing(11))){
   add(root,0,PCText(L"게임 도구"));
   if(missing(17))add(root,117,wstring(PCText(L"마크"))+L"	F11");
   if(missing(18))add(root,118,wstring(PCText(L"리콜"))+L"	F12");
   if(systemId=="nds"&&missing(16))add(root,116,wstring(PCText(L"화면 배치"))+L"	"+(sideBySide()?PCText(L"가로 (양옆)"):PCText(L"세로 (위아래)")));
   if(diskCount()>1&&missing(11))add(root,111,wstring(PCText(L"디스크"))+L"	"+fkey(10));
   if(missing(12))add(root,112,wstring(paused?PCText(L"계속하기"):PCText(L"일시정지"))+L"	Pause",paused);
   if(missing(13))add(root,113,PCText(L"음소거"),muted);
   if(missing(8))add(root,108,wstring(PCText(L"자동 발사"))+L"	"+fkey(7),automatic);
   if(missing(9))add(root,109,wstring(PCText(L"빨리 감기"))+L" ×2	"+fkey(9),fast);
   if(missing(1))add(root,101,wstring(PCText(L"다시 시작"))+L"	"+fkey(2));
   if(missing(3))add(root,103,wstring(PCText(L"조작 안내"))+L"	"+fkey(1));
  }
  if(missing(2))add(root,102,wstring(PCText(L"저장 기록"))+L"\t"+fkey(5)+L" / "+fkey(8));
  menus[0].selected=1;
 }
 kind=diskPage?111:110;
 if(slide<1){goal=slide=origin=1;top=0;SetWindowPos(strip,0,0,0,0,0,SWP_NOSIZE|SWP_NOZORDER|SWP_NOACTIVATE);}
 positionList();
}
static void pick(int c,int i){
 itemHint(L"");
 if(i==-2){
  pageId=0;menus[0].selected=returnRow;menus[0].first=returnScroll;
  hoverCol=hoverRow=-1;positionList();return;
 }
 auto& list=column(c);
 if(i<0||i>=int(list.rows.size()))return;
 int answer=list.rows[i].id;if(!answer)return;
 if(diskPage){
  dismiss();
  if(answer==2)more::wanted=c+1;
  else if(answer==3)popup(116,PCText(L"디스크를 처음 상태로"),PCText(L"게임이 디스크에 저장한 내용을 빼고 처음부터 시작합니다."),{PCText(L"취소"),PCText(L"다시 시작")});
  else{changeDisc(c,i);chooseDrive(0);}
  return;
 }
 if(answer<0){
  returnRow=i;returnScroll=list.first;pageId=-answer;hoverCol=hoverRow=-1;
  auto& sub=column(0);sub.selected=0;
  for(int j=0;j<int(sub.rows.size());++j)if(sub.rows[j].checked){sub.selected=j;break;}
  positionList();return;
 }
 dismiss();
 if(answer>=250){
  int i=(answer-250)/10,v=answer%10;if(hardware[i]==v)return;
  copy(hardware,hardware+3,pendingHardware);pendingHardware[i]=v;
  popup(108,PCText(L"다시 시작"),restartText().message,{PCText(L"취소"),PCText(L"다시 시작")});return;
 }
 if(answer>=240)slotIndex=answer-240;
 else if(answer>=230)effect=answer-230;
 else if(answer>=220)shape=answer-220;
 else if(answer>=200)rapidMask^=1u<<(answer-200);
 else{command(answer);return;}
 remember();InvalidateRect(window,nullptr,TRUE);
}
static void toggleFull(){
 MONITORINFO mi{sizeof(mi)};
 GetMonitorInfoW(MonitorFromWindow(window,MONITOR_DEFAULTTONEAREST),&mi);
 if(!full){
  restoreMax=IsZoomed(window);if(restoreMax)ShowWindow(window,SW_RESTORE);
  GetWindowRect(window,&normal);
 }
 full=!full;markFull();auto r=full?mi.rcMonitor:normal;
 SetWindowLongPtrW(window,GWL_STYLE,WS_VISIBLE|WS_CLIPCHILDREN|(full?WS_POPUP:WS_OVERLAPPEDWINDOW));
 SetWindowPos(window,0,r.left,r.top,r.right-r.left,r.bottom-r.top,SWP_FRAMECHANGED|SWP_NOZORDER);
 if(!full&&restoreMax)ShowWindow(window,SW_MAXIMIZE);
 const auto name=full?PCText(L"원래 크기로"):PCText(L"전체 화면");
 SetWindowTextW(tools[15],name);
 static wstring hint;hint=wstring(name)+L" · Alt+Enter";
 TOOLINFOW info{};info.cbSize=sizeof(info);info.hwnd=strip;info.uFlags=TTF_IDISHWND|TTF_SUBCLASS;
 info.uId=(UINT_PTR)tools[15];info.lpszText=hint.data();SendMessageW(tip,TTM_UPDATETIPTEXTW,0,(LPARAM)&info);
 until=GetTickCount64()+800;layout();InvalidateRect(window,nullptr,TRUE);
}
static void command(int id){
 if(kind==114){
  if(id==114&&GetTickCount64()-settings::opened<=GetDoubleClickTime())return;
  settings::closePanel();return;
 }
 if(id>=130){id-=20;
  int mode=kind;dismiss();
  if(mode==107&&id==111)forceLeave=requestExit=true;
  if(mode==109&&id==111)chooseDosProgram=changingHardware=restarting=true;
  if(mode==108&&id==111)changingHardware=restarting=true;
  if(mode==101&&id==111)restarting=true;
  if(mode==116&&id==111)more::reset=restarting=true;
  if(mode==102){saveNow=id==110;loadNow=id==111;readPrevious=id==112;if(id==113)marks::wanted=marks::UNDO;}
  if(mode==106&&id<113)command(id-9);
  return;
 }
 if(kind){dismiss();return;}
 SetFocus(window);keyboardMode=false;
 const auto t=restartText();
 switch(id){
 case 115:toggleFull();break;
 case 116:if(systemId=="nds")settings::quick(9,!sideBySide());break;
 case 117:marks::wanted=marks::MARK;break;
 case 118:marks::wanted=marks::RECALL;break;
 case 100:requestExit=true;break;
 case 108:automatic=!automatic;beat=0;remember();InvalidateRect(tools[8],nullptr,FALSE);break;
 case 109:fast=!fast;InvalidateRect(tools[9],nullptr,FALSE);break;
 case 110:
  if(const int n=int(realDisks());n>1){const int at=mounted(0);changeDisc(0,at<0||at>=n?0:(at+1)%n);}
  else if(diskCount()>1)menu(true);
  break;
 case 111:if(diskCount()>1)menu(true);break;
 case 112:paused=!paused;break;
 case 114:settings::begin();break;
 case 113:muted=!muted;InvalidateRect(tools[13],nullptr,FALSE);break;
 case 106:case 107:if(arcade())credit[id-106].add();break;
 case 101:popup(101,t.title,t.message,{t.cancel,t.title});break;
 case 102:popup(102,PCText(L"저장 기록"),L"",{wstring(PCText(L"저장"))+L"   "+fkey(5),wstring(PCText(L"이어하기"))+L"   "+fkey(8),t.before,PCText(L"리콜 취소"),PCText(L"닫기")});break;
 case 103:{
  guideTop=0;wstring s=L" ";
  popup(103,PCText(L"조작 안내"),s,{PCText(L"닫기")});break;
 }
 case 104:{
  char c=pinned?'0':'1';
  if(!persist(preference,&c,1)){notice(PCText(L"고정 설정을 저장할 수 없습니다."));break;}
  pinned=!pinned;until=GetTickCount64()+800;
  SetWindowTextW(tools[4],pinned?PCText(L"항상 보이기 켜짐"):PCText(L"항상 보이기"));
  layout();InvalidateRect(window,nullptr,TRUE);break;
 }
 case 105:if(compact)menu(false);break;
 }
}
static bool key(WPARAM k,bool down,bool repeat){
 if((k==VK_RETURN||k==VK_SPACE)&&suppressClickKey){if(!down)suppressClickKey=false;return true;}
 if(listing()){if(down){itemHint(L"");listKey(k,repeat);}return true;}
 if(k==VK_F6){
  if(down&&!repeat){
   if(keyboardMode)dismiss();
   else{keyboardMode=true;focusIndex=-1;selectTool(1);}
  }
  return true;
 }
 if(!kind&&!keyboardMode)return false;
 if(down){
  if(kind==103&&(k==VK_NEXT||k==VK_PRIOR||k==VK_UP||k==VK_DOWN||k==VK_HOME||k==VK_END))
   guideScroll(k==VK_HOME?-guideMax:k==VK_END?guideMax:px(k==VK_NEXT?220:k==VK_PRIOR?-220:k==VK_UP?-44:44));
  else if(k==VK_ESCAPE||k==VK_F1&&kind==103)dismiss();
  else if(k==VK_TAB||k==VK_RIGHT||k==VK_DOWN||k==VK_LEFT||k==VK_UP)selectTool(k==VK_LEFT||k==VK_UP||(k==VK_TAB&&GetKeyState(VK_SHIFT)<0)?-1:1);
  else if(!repeat&&(k==VK_RETURN||k==VK_SPACE)){suppressClickKey=true;SendMessageW(GetFocus(),BM_CLICK,0,0);}
 }
 return true;
}
static LRESULT CALLBACK child(HWND h,UINT m,WPARAM w,LPARAM l,UINT_PTR,DWORD_PTR){
 if(m==WM_ERASEBKGND)return 1;
 if(m==WM_PAINT){
  PAINTSTRUCT p;BeginPaint(h,&p);EndPaint(h,&p);
  auto parent=GetParent(h);
  if(parent!=strip||!moving())RedrawWindow(parent,nullptr,nullptr,RDW_NOCHILDREN|RDW_INVALIDATE);
  return 0;
 }
 if(kind==114&&m==WM_MOUSEWHEEL){settings::wheel(short(HIWORD(w))>0?-1:1);return 0;}
 if(kind==103&&m==WM_MOUSEWHEEL){guideScroll(-int(short(HIWORD(w)))*px(88)/120);return 0;}
 if(m==WM_MOUSEMOVE){
  moved();
  if(hover!=h){hover=h;showBadge(h==tools[6]||h==tools[7]?h:nullptr);TRACKMOUSEEVENT t={sizeof(t),TME_LEAVE,h,0};TrackMouseEvent(&t);InvalidateRect(h,nullptr,FALSE);}
 }
 if(m==WM_MOUSELEAVE&&hover==h){hover=nullptr;showBadge(nullptr);InvalidateRect(h,nullptr,FALSE);}
 if(m==WM_KEYDOWN||m==WM_KEYUP||(kind==114||w==VK_RETURN||w==VK_F11||w==VK_F12)&&(m==WM_SYSKEYDOWN||m==WM_SYSKEYUP))return SendMessageW(window,m,w,l);
 if(m==WM_KILLFOCUS&&GetAncestor((HWND)w,GA_ROOT)!=window)suppressClickKey=false;
 if(m==WM_SETFOCUS||m==WM_KILLFOCUS)InvalidateRect(h,nullptr,FALSE);
 return DefSubclassProc(h,m,w,l);
}
static LRESULT CALLBACK surface(HWND h,UINT m,WPARAM w,LPARAM l){
 if(h==card&&kind==114){
  if(m==WM_LBUTTONDOWN){settings::click(short(LOWORD(l)),short(HIWORD(l)));return 0;}
  if(m==WM_MOUSEWHEEL){settings::wheel(short(HIWORD(w))>0?-1:1);return 0;}
 }
 if(h==flyout&&listing()){
  switch(m){
  case WM_PAINT:{PAINTSTRUCT p;auto dc=BeginPaint(h,&p);paintList(dc);EndPaint(h,&p);return 0;}
  case WM_PRINTCLIENT:paintList((HDC)w);return 0;
  case WM_MOUSEMOVE:case WM_LBUTTONDOWN:listMouse(m,l);return 0;
  case WM_MOUSELEAVE:itemHint(L"");hoverCol=hoverRow=-1;InvalidateRect(h,nullptr,FALSE);return 0;
  case WM_MOUSEWHEEL:scrollList(w,l);return 0;
  }
 }
 switch(m){
 case WM_ERASEBKGND:return 1;
 case WM_NCHITTEST:if(h==noteHint)return HTTRANSPARENT;break;
 case WM_PAINT:{PAINTSTRUCT p;auto dc=BeginPaint(h,&p);if(h==strip){
   if(!moving()||!image.dc)image.ensure();
   BitBlt(dc,0,0,image.w,image.h,image.dc,0,0,SRCCOPY);
  }else draw(h,dc,h==strip?-1:h==badgeHint?-3:h==noteHint?-4:-2);EndPaint(h,&p);return 0;}
 case WM_PRINTCLIENT:draw(h,(HDC)w,h==strip?-1:h==badgeHint?-3:h==noteHint?-4:-2);return 0;
 case WM_MOUSEMOVE:moved();return 0;
 case WM_DRAWITEM:{auto item=(DRAWITEMSTRUCT*)l;RedrawWindow(h,nullptr,nullptr,RDW_NOCHILDREN|RDW_INVALIDATE);return TRUE;}
 case WM_COMMAND:if(HIWORD(w)==BN_CLICKED)command(LOWORD(w));return 0;
 }
 return DefWindowProcW(h,m,w,l);
}
static bool create(const fs::path& root,const fs::path& content){
 GdiplusStartupInput init;if(GdiplusStartup(&token,&init,nullptr)!=Ok)return false;
 preference=dataFolder(root)/"Saves"/"toolbar.pin";
 pinned=ifstream(preference).get()=='1';
 wchar_t name[260]={};auto count=GetEnvironmentVariableW(L"VUVO_TITLE",name,260);
 title=count&&count<260?wstring(name):content.stem().wstring();
 WNDCLASSW wc{};wc.lpszClassName=L"VuvoRail";wc.lpfnWndProc=surface;wc.hInstance=GetModuleHandleW(nullptr);wc.hCursor=LoadCursor(nullptr,IDC_ARROW);RegisterClassW(&wc);
 auto pane=[&](){return CreateWindowW(wc.lpszClassName,PCText(L"게임 도구"),WS_CHILD|WS_CLIPSIBLINGS,0,0,0,0,window,nullptr,wc.hInstance,nullptr);};
 strip=pane();card=pane();flyout=pane();badgeHint=pane();noteHint=pane();
 tip=CreateWindowExW(WS_EX_TOPMOST,TOOLTIPS_CLASSW,nullptr,WS_POPUP|TTS_ALWAYSTIP|TTS_NOPREFIX,0,0,0,0,strip,nullptr,wc.hInstance,nullptr);
 if(!strip||!card||!flyout||!tip)return false;
 itemHint(L"",true);
 auto button=[&](HWND parent,int id,LPCWSTR label){
  auto b=CreateWindowW(L"BUTTON",label,WS_CHILD|WS_TABSTOP|BS_OWNERDRAW,0,0,0,0,parent,(HMENU)(INT_PTR)id,wc.hInstance,nullptr);
  SetWindowSubclass(b,child,1,0);return b;
 };
 exitLabel=wstring(PCText(L"저장하고 나가기"))+L" · "+escLabel();
 wchar_t players[8]={};GetEnvironmentVariableW(L"VUVO_PLAYERS",players,8);two=players[0]=='2';
 contentDir=content.parent_path();
 if(diskCount()>1){
  ifstream labels(contentDir/"sides.txt");string line;
  while(sides.size()<realDisks()&&getline(labels,line))sides.push_back(fromUtf8(line));
 }
 LPCWSTR labels[]={exitLabel.c_str(),restartText().hint,PCText(L"저장 기록"),PCText(L"도움말"),PCText(L"항상 보이기"),PCText(L"더 보기"),PCText(L"동전 5"),PCText(L"시작 1"),PCText(L"자동 발사"),PCText(L"빨리 감기"),PCText(L"다음 디스크"),PCText(L"디스크"),PCText(L"일시정지"),PCText(L"음소거"),PCText(L"설정"),full?PCText(L"원래 크기로"):PCText(L"전체 화면"),PCText(L"화면 배치"),PCText(L"마크"),PCText(L"리콜")};
 for(int i=0;i<countTools();i++){
  static wstring hints[TOOLS];
  const wstring keys[]={L"",fkey(2),fkey(5)+L" / "+fkey(8),fkey(1),L"",L"",L"",L"",fkey(7),fkey(9),L"",fkey(10),L"Pause",L"",L"",L"Alt+Enter",L"",L"F11",L"F12"};
  hints[i]=labels[i];if(!keys[i].empty())hints[i]+=L" · "+keys[i];
  auto b=tools[i]=button(strip,100+i,labels[i]);
  if(i==6||i==7)continue;
  TOOLINFOW info{};info.cbSize=sizeof(info);info.hwnd=strip;info.uFlags=TTF_IDISHWND|TTF_SUBCLASS;
  info.uId=(UINT_PTR)b;info.lpszText=hints[i].data();SendMessageW(tip,TTM_ADDTOOLW,0,(LPARAM)&info);
 }
 if(pinned)SetWindowTextW(tools[4],PCText(L"항상 보이기 켜짐"));
 for(int i=0;i<CHOICES;i++)choices[i]=button(card,130+i,L"");
 updateBindings();started=motion=last=GetTickCount64();layout();ShowWindow(strip,SW_SHOWNA);return true;
}
}
