// SPDX-License-Identifier: GPL-3.0-or-later
// NDS only. One owner on NativeCore's thread, software video, free BIOS, no host file access.
#include "NDS.h"
#include "GPU3D_Soft.h"
#include "Args.h"
#include <atomic>
#include <ctime>
#include <future>
#include <cstring>
#include <jni.h>
#include "../frame-buffer.h"
#include <vector>
#include <zlib.h>
using namespace melonDS;
extern std::atomic<bool> coreStopped;
namespace {
using Bytes=std::vector<u8>;
std::unique_ptr<NDS> ds;
std::future<Bytes> prepared;
std::unique_ptr<u8[]> cart;
u32 size, received, count;
constexpr unsigned pixels=256*192;
constexpr unsigned cap=512u<<20, stateCap=16u<<20, batteryCap=8u<<20;
u32 get(const u8* p){u32 n; memcpy(&n,p,4);return n;}
void put(Bytes& b,int i,u32 n){memcpy(&b[i],&n,4);}
void clear(){prepared={};ds.reset();cart.reset();size=received=count=0;coreStopped=false;}
void restart(){
    prepared={};
    ds->Reset();
    ds->SetupDirectBoot("game.nds");
    std::time_t now=std::time(nullptr);
    std::tm tm{};
    if(localtime_r(&now,&tm))ds->RTC.SetDateTime(tm.tm_year+1900,tm.tm_mon+1,tm.tm_mday,tm.tm_hour,tm.tm_min,tm.tm_sec);
    ds->Start();
    count=0;
}
bool boot(){
    auto game=NDSCart::ParseROM(std::move(cart),size);
    if(!game)return false;
    NDSArgs args;
    args.JIT=JITArgs{};
    ds=std::make_unique<NDS>(std::move(args));
    ds->SetNDSCart(std::move(game));
    static_cast<SoftRenderer&>(ds->GPU.GetRenderer3D()).SetThreaded(true,ds->GPU);
    restart();
    return ds->IsJITEnabled() && !coreStopped && ds->GetNDSSaveLength()<=batteryCap;
}
Bytes run(const u8* q,unsigned len){
    if(len!=12 || get(q+4)>4095)return {};
    ds->SetKeyMask(0xfff ^ get(q+4));
    if(q[8]){
        if(q[10]>=192)return {};
        ds->TouchScreen(q[9],q[10]);
    }else ds->ReleaseScreen();
    if(!ds->RunFrame()||coreStopped)return {};
    s16 sound[4096];
    int pairs=ds->SPU.ReadOutput(sound,2048);
    if(pairs<0||pairs>2048)return {};
    Bytes b(28+pixels*8+pairs*4);
    put(b,4,256);put(b,8,384);put(b,12,pairs);put(b,16,(++count)&0xffffff);
    const double hz=59.8261;
    memcpy(&b[20],&hz,8);
    auto& gpu=ds->GPU;
    for(int j=0;j<2;j++){
        const u32* src=gpu.Framebuffer[gpu.FrontBuffer][j].get();
        if(!src)return {};
        auto* dst=b.data()+28+j*pixels*4;
        for(unsigned i=0;i<pixels;i++){
            u32 c=src[i];
            dst[4*i]=c>>16;dst[4*i+1]=c>>8;dst[4*i+2]=c;dst[4*i+3]=255;
        }
    }
    memcpy(b.data()+28+pixels*8,sound,pairs*4);
    return b;
}
Bytes dispatch(const u8* q,unsigned len){
    if(len<4)return {};
    if(q[0]==1){
        clear();
        if(len!=8||q[1]!=7)return {};
        size=get(q+4);
        if(size<1024||size>cap)return {};
        cart=std::make_unique<u8[]>(size);
        Bytes b(16);put(b,12,48000);return b;
    }
    if(q[0]==7){
        if(!cart||len<=4||len-4>size-received)return {};
        memcpy(cart.get()+received,q+4,len-4);received+=len-4;
        if(received==size&&!boot()){clear();return {};}
        return Bytes(4);
    }
    if(!ds||coreStopped)return {};
    unsigned m=ds->GetNDSSaveLength();
    if(m>batteryCap)return {};
    if(q[0]==2)return run(q,len);
    if(q[0]==3){
        if(q[1]==2 && prepared.valid())return prepared.get();
        prepared={};
        Savestate s;
        if(s.Error||!ds->DoSavestate(&s)||s.Error||s.Length()>(32u<<20))return {};
        const auto* p=(const u8*)s.Buffer();
        Bytes raw(p,p+s.Length()), battery;
        if(m)battery.assign(ds->GetNDSSave(),ds->GetNDSSave()+m);
        auto pack=[](Bytes raw,Bytes ram)->Bytes {
            uLongf packed=std::min<uLongf>(compressBound(raw.size()),stateCap-4);
            Bytes b(16+packed+ram.size());
            if(compress2(&b[16],&packed,raw.data(),raw.size(),Z_BEST_SPEED)!=Z_OK)return {};
            const unsigned n=packed+4;
            b.resize(12+n+ram.size());put(b,4,n);put(b,8,ram.size());put(b,12,raw.size());
            if(!ram.empty())memcpy(&b[12+n],ram.data(),ram.size());
            return b;
        };
        if(q[1]!=1)return pack(std::move(raw),std::move(battery));
        // No core pointers or Java objects cross to the packing thread.
        prepared=std::async(std::launch::async,pack,std::move(raw),std::move(battery));
        return Bytes(4);
    }
    if(q[0]==4&&len>=8){
        prepared={};
        const unsigned n=get(q+4);
        if(n>stateCap||n>len-8)return {};
        const unsigned save=len-8-n;
        if(q[1]==1){
            // A SkyEmu snapshot remains archived. Import only a compatible raw battery.
            if(n||save>m)return {};
            if(save)ds->SetNDSSave(q+8,save);
        }else{
            if(n<32||save!=m)return {};
            uLongf length=get(q+8);
            if(length<32||length>(32u<<20))return {};
            Bytes raw(length);
            if(uncompress(raw.data(),&length,q+12,n-4)!=Z_OK||length!=raw.size())return {};
            Savestate s(raw.data(),raw.size(),false);
            if(s.Error||!ds->DoSavestate(&s)||s.Error)return {};
            if(m)ds->SetNDSSave(q+8+n,m);
        }
        return Bytes(4);
    }
    if(q[0]==5){restart();return Bytes(4);}
    return {};
}
}
extern "C" JNIEXPORT jbyteArray JNICALL Java_com_gnsoftech_vuvoretro_engine_NativeNds_call(JNIEnv* env,jclass,jbyteArray q,jobjectArray spare,jbyteArray sent){
    bool isFrame=false;
    Bytes reply;
    try{
        const int n=env->GetArrayLength(q);
        if(n>=4&&n<=int(stateCap+batteryCap+8)){
            Bytes data(n);
            env->GetByteArrayRegion(q,0,n,reinterpret_cast<jbyte*>(data.data()));
            if(env->ExceptionCheck())return nullptr;
            isFrame=data[0]==2;
            reply=dispatch(data.data(),n);
        }
    }catch(...){clear();}
    if(reply.empty())reply={1,0,0,0};
    auto b=frameBuffer(env,isFrame,(jsize)reply.size(),spare,sent);
    if(b)env->SetByteArrayRegion(b,0,reply.size(),reinterpret_cast<const jbyte*>(reply.data()));
    return b;
}
extern "C" JNIEXPORT void JNICALL Java_com_gnsoftech_vuvoretro_engine_NativeNds_unload(JNIEnv*,jclass){clear();}
