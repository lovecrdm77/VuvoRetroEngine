// VuvoRetro Engine: mark a moment of the game, go back to it.
// Copyright (C) 2026 GNSOFTECH. GPL-3.0-or-later.
//
// One key marks the moment and another one returns there, without a question, a slot or a pause. The newest three are
// kept: in memory, so that going back takes no time, and as files beside the saves, written by a thread of their own.
// The ordinary saves are never touched. The game loop does the work (wmain); keys and buttons only ask for it.
#pragma once
#include <condition_variable>
#include <functional>
static vector<unsigned char> readFile(const fs::path&);
namespace marks {
constexpr int most=3;
constexpr size_t memory=256u<<20;
constexpr ULONGLONG again=1500; // ms after going back in which the key means the mark before that one
using Bytes=vector<unsigned char>;
struct Mark {
 unsigned long long number=0;
 shared_ptr<const Bytes> kept; // in memory
 weak_ptr<const Bytes> bytes;  // the same, or what is still being written
 vector<unsigned short> keys;  // held down in the computer at that moment
};
enum {MARK=1,RECALL,UNDO};
static int wanted;
static bool can=true; // the state of this game can be kept
static vector<Mark> list;                // oldest first, those of this hardware
static vector<unsigned long long> files; // all of them
static Mark undo;                        // the moment the player left by going back
static int at=-1;
static ULONGLONG until;

struct Clerk {
 thread worker;mutex m;condition_variable wake;deque<function<void()>> jobs;bool leaving=false;
 void add(function<void()> job){
  auto writing=make_shared<SaveActivity>(); // from now on, not only when its turn comes
  {lock_guard<mutex> l(m);jobs.push_back([job=move(job),writing]{job();});}
  if(!worker.joinable())worker=thread([this]{
   for(;;){
    function<void()> next;
    {unique_lock<mutex> l(m);wake.wait(l,[&]{return leaving||!jobs.empty();});if(jobs.empty())return;next=move(jobs.front());jobs.pop_front();}
    try{next();}catch(...){}
   }
  });
  wake.notify_one();
 }
 void finish(){
  {lock_guard<mutex> l(m);leaving=true;}
  wake.notify_one();if(worker.joinable())worker.join();
 }
 ~Clerk(){finish();}
};
static Clerk clerk;

static fs::path file(unsigned long long n){return fs::u8path(saves)/("mark-"+to_string(n)+".state");}
// sign: what every state of this hardware ends with. A mark of another one stays a file and is not offered.
static void find(const unsigned char* sign,size_t n){
 error_code ec;
 for(fs::directory_iterator i(fs::u8path(saves),ec),end;!ec&&i!=end;i.increment(ec)){
  const string name=i->path().filename().u8string();
  unsigned long long v=0;int used=0;
  if(sscanf_s(name.c_str(),"mark-%llu.state%n",&v,&used)!=1||!used||!v)continue;
  if(size_t(used)==name.size())files.push_back(v);
  else if(name.substr(used)==".tmp"){error_code no;fs::remove(i->path(),no);}
 }
 sort(files.begin(),files.end());
 for(auto v:files){
  if(n){
   ifstream f(file(v),ios::binary);vector<unsigned char> tail(n);
   if(!f.seekg(-streamoff(n),ios::end).read((char*)tail.data(),n)||memcmp(tail.data(),sign,n))continue;
  }
  Mark m;m.number=v;list.push_back(m);
 }
}
static void trim(){
 size_t sum=0;for(auto& m:list)if(m.kept)sum+=m.kept->size();
 for(auto& m:list){
  if(sum<=memory||&m==&list.back())return;
  if(m.kept){sum-=m.kept->size();m.kept.reset();}
 }
}
static Mark moment(Bytes&& data){
 Mark m;m.bytes=m.kept=make_shared<const Bytes>(move(data));
 for(unsigned i=1;i<RETROK_LAST;i++)if(keys[i])m.keys.push_back((unsigned short)i);
 return m;
}
static void add(Bytes&& data){
 Mark m=moment(move(data));m.number=(files.empty()?0:files.back())+1;
 list.push_back(m);files.push_back(m.number);at=-1;
 clerk.add([path=file(m.number),bytes=m.kept]{persist(path,bytes->data(),bytes->size());});
 while(files.size()>most){
  const auto old=files.front();files.erase(files.begin());
  if(list.front().number==old)list.erase(list.begin());
  clerk.add([path=file(old)]{error_code ec;fs::remove(path,ec);});
 }
 trim();
}
static shared_ptr<const Bytes> get(Mark& m){
 if(auto p=m.bytes.lock())return p;
 auto p=make_shared<const Bytes>(readFile(file(m.number)));if(p->empty())return {};
 m.bytes=m.kept=p;trim();return p;
}
static bool chain(){return at>=0&&at<int(list.size())&&GetTickCount64()<until;}
// The newest one. Pressed again at once: the one before it, and from the oldest on to the newest again.
static int next(){const int n=int(list.size());return chain()?(at+n-1)%n:n-1;}
static void went(int index){at=index;until=GetTickCount64()+again;}
// The key a mark is made or gone back to with, or 0. The keypad has them too where it belongs to nobody else.
static int asked(WPARAM k){
 if(k==VK_F11)return MARK;
 if(k==VK_F12)return RECALL;
 if(guestEsc()||(k!=VK_DIVIDE&&k!=VK_MULTIPLY))return 0;
 for(auto& player:controls::vk)for(int v:player)if(v==int(k))return 0;
 return k==VK_DIVIDE?MARK:RECALL;
}
}
