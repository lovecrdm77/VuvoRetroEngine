// VuvoRetro Engine: what a disk of an Apple II says about the computer it was made for.
// Copyright (C) 2026 GNSOFTECH. GPL-3.0-or-later.
#pragma once
#include <cstring>
#include <string>
#include <vector>

namespace appledisk{
using Bytes=std::vector<unsigned char>;
struct Needs{unsigned machines=0;bool thirteen=false;}; // bits: 1 II, 2 II Plus, 4 IIe, 8 IIc, 16 enhanced IIe, 32 IIGS
inline unsigned word(const Bytes& b,size_t at){return at+2<=b.size()?b[at]|b[at+1]<<8:0;}
inline size_t dword(const Bytes& b,size_t at){return word(b,at)|size_t(word(b,at+2))<<16;}
// The first track: do its sectors begin as those of the older 13 to a track (D5 AA B5), and none as the later ones (D5 AA 96)?
inline bool older(const unsigned char* data,size_t bytes,size_t bits){
 unsigned nibble=0,last=0;bool old=false;
 if(bits>bytes*8)bits=bytes*8;
 for(size_t i=0;i<bits;i++){
  nibble=nibble<<1|(data[i>>3]>>(7-(i&7))&1);
  if(nibble<128)continue;
  last=(last<<8|(nibble&255))&0xffffff;nibble=0;
  if(last==0xd5aa96)return false;
  old|=last==0xd5aab5;
 }
 return old;
}
inline Needs read(const Bytes& b){
 Needs n;
 if(b.size()==232960){n.thirteen=older(b.data(),6656,6656*8);return n;} // .nib
 const bool two=b.size()>1536&&!memcmp(b.data(),"WOZ2",4);
 if(!two&&(b.size()<1536||memcmp(b.data(),"WOZ1",4)))return n;
 size_t info=0,map=0,tracks=0;std::string told;
 for(size_t at=12;at+8<=b.size();){
  const size_t size=dword(b,at+4),from=at+8;if(size>b.size()-from)break;
  if(!memcmp(&b[at],"INFO",4))info=from;else if(!memcmp(&b[at],"TMAP",4))map=from;else if(!memcmp(&b[at],"TRKS",4))tracks=from;
  else if(!memcmp(&b[at],"META",4))told.assign((const char*)&b[from],size);
  at=from+size;
 }
 if(!info||b[info+1]!=1)return n; // a 5.25 inch disk
 if(two&&b[info]>=2)n.machines=word(b,info+40);
 if(const auto at=told.find("requires_machine\t");!n.machines&&at!=std::string::npos){
  const auto from=at+17;const auto line="|"+told.substr(from,told.find('\n',from)-from)+"|";
  const char* names[]={"|2|","|2+|","|2e|","|2c|","|2e+|","|2gs|"};
  for(int i=0;i<6;i++)if(line.find(names[i])!=std::string::npos)n.machines|=1u<<i;
 }
 // Disks which say they run on every machine, or say nothing, and yet start only on this one (tried on all of them, 2026-12-24):
 // the check value of the WOZ file, and the machine.
 static const struct{size_t sum;unsigned machine;} tried[]={
  {0x8e33b259,4},{0xadce15d4,4},{0x1222c0c4,4},{0x3c54d569,4},{0xbd878fc0,4}};
 for(const auto& t:tried)if(dword(b,8)==t.sum)n.machines=t.machine;
 const int start=two&&b[info]>=2?b[info+38]:0; // 1: 16 sectors, 2: 13, 3: both, 0: it does not say
 n.thirteen=start==2;
 if(!start&&map&&tracks&&b[map]!=255){
  const size_t t=b[map];
  if(two){const size_t e=tracks+t*8,from=size_t(word(b,e))*512,bytes=size_t(word(b,e+2))*512;if(from&&from+bytes<=b.size())n.thirteen=older(&b[from],bytes,dword(b,e+4));}
  else{const size_t from=tracks+t*6656;if(from+6656<=b.size())n.thirteen=older(&b[from],6646,word(b,from+6648));}
 }
 return n;
}
}
