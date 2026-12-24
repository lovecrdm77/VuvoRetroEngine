// VuvoRetro Engine: PlayStation games load their next part quickly (owner 2026-12-24).
// Copyright (C) 2026 GNSOFTECH. GPL-3.0-or-later.
// While the picture stands still, nothing is heard and the disc is being read, the whole console runs ahead as fast as this
// computer allows. Nothing changes for the game: its drive keeps its own speed (the core's quick drive breaks games).
namespace loading {
static const unsigned STILL=10,LOOK=30;       // turns without a change; turns over which the reading is counted
static const unsigned long long BYTES=65536;  // in those turns: a drive reads 150 KB or more, two pads report 30 KB
static const short QUIET=48;
static unsigned long long seen[LOOK];
static unsigned turn,still,changed,skipped;
static unsigned stood,silent,most;            // for timing.txt: turns with a still picture, also silent, and the most KB read then
static bool off=getenv("VUVO_PLAIN_LOADING")!=nullptr;
static bool quiet(const vector<int16_t>& s){for(const auto v:s)if(v>QUIET||v<-QUIET)return false;return true;}
// After every turn of the console: is it only loading?
static bool now(unsigned changes,const vector<int16_t>& s){
 IO_COUNTERS io{};GetProcessIoCounters(GetCurrentProcess(),&io);
 const auto before=seen[turn%LOOK];seen[turn%LOOK]=io.ReadTransferCount;
 static unsigned same;same=changes==changed?same+1:0;if(same>=STILL)stood++;
 still=changes==changed&&quiet(s)?still+1:0;changed=changes;
 if(++turn<=LOOK||still<STILL)return false;
 silent++;most=max(most,unsigned((io.ReadTransferCount-before)/1024));
 return io.ReadTransferCount-before>=BYTES;
}
// What the player did, or a state that came back: look anew.
static void restart(){turn=still=0;}
}
