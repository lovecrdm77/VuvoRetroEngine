// VuvoRetro Engine: images of cartridges as copiers of the time kept them.
// Copyright (C) 2026 GNSOFTECH. GPL-3.0-or-later.
#pragma once
#include <cstring>
#include <vector>

namespace cartridge{
using Bytes=std::vector<unsigned char>;
inline size_t before(const Bytes& b){return b.size()%1024==512?512:0;} // what the copier wrote in front of the image
// The kind of map in a Super NES header whose check sum has its complement and whose program starts in the upper half.
inline int map(const Bytes& b,size_t at){
 at+=before(b);if(b.size()<at+64)return -1;
 const auto* h=b.data()+at;const auto word=[h](int i){return h[i]|h[i+1]<<8;};
 return (word(28)^word(30))==0xffff&&word(60)>=0x8000&&word(60)!=0xffff?h[21]&0xef:-1;
}
// Some copiers kept the upper halves of all 64 KB banks of a game first and the lower ones behind them. The header of
// such a game lies where only a game of 32 KB banks has it, and still speaks of 64 KB. The core takes straight images.
inline bool straighten(Bytes& b){
 const size_t from=before(b),n=b.size()-from,banks=n>>16,half=0x8000;
 if(n<0x20000||n>0x400000||n%0x10000||map(b,0x7fc0)!=0x21||map(b,0xffc0)==0x21)return false;
 Bytes out(n);const auto* in=b.data()+from;
 for(size_t i=0;i<banks;i++){
  std::memcpy(&out[(2*i+1)*half],in+i*half,half);
  std::memcpy(&out[2*i*half],in+(banks+i)*half,half);
 }
 b=std::move(out);return true;
}
}
