// SPDX-License-Identifier: GPL-3.0-or-later
// NDS-only local platform. Unused DSi, network, accessory and host filesystem calls return unavailable.
#include "Platform.h"
#include <thread>
#include <mutex>
#include <condition_variable>
#include <dlfcn.h>
#include <chrono>
#include <atomic>
std::atomic<bool> coreStopped{false};
namespace melonDS::Platform{
struct Thread {std::thread t;};
struct Mutex {std::mutex m;};
struct Semaphore {std::mutex m;std::condition_variable cv;int n=0;};
void SignalStop(StopReason,void*){coreStopped=true;}
Thread* Thread_Create(std::function<void()> f){return new Thread{std::thread(f)};}
void Thread_Wait(Thread* t){if(t->t.joinable())t->t.join();}
void Thread_Free(Thread* t){if(t){Thread_Wait(t);delete t;}}
Mutex* Mutex_Create(){return new Mutex;}
void Mutex_Free(Mutex* m){delete m;}
void Mutex_Lock(Mutex* m){m->m.lock();}
void Mutex_Unlock(Mutex* m){m->m.unlock();}
bool Mutex_TryLock(Mutex* m){return m->m.try_lock();}
Semaphore* Semaphore_Create(){return new Semaphore;}
void Semaphore_Free(Semaphore* s){delete s;}
void Semaphore_Reset(Semaphore* s){std::lock_guard l(s->m);s->n=0;}
void Semaphore_Wait(Semaphore* s){std::unique_lock l(s->m);s->cv.wait(l,[s]{return s->n>0;});s->n--;}
bool Semaphore_TryWait(Semaphore* s,int ms){std::unique_lock l(s->m);if(!s->cv.wait_for(l,std::chrono::milliseconds(ms),[s]{return s->n>0;}))return false;s->n--;return true;}
void Semaphore_Post(Semaphore* s,int n){{std::lock_guard l(s->m);s->n+=n;}s->cv.notify_all();}
void Sleep(u64 us){std::this_thread::sleep_for(std::chrono::microseconds(us));}
u64 GetUSCount(){return std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now().time_since_epoch()).count();}
u64 GetMSCount(){return GetUSCount()/1000;}
DynamicLibrary* DynamicLibrary_Load(const char* n){return (DynamicLibrary*)dlopen(n,RTLD_LOCAL|RTLD_NOW);}
void DynamicLibrary_Unload(DynamicLibrary* p){if(p)dlclose(p);}
void* DynamicLibrary_LoadFunction(DynamicLibrary* p,const char*n){return p?dlsym(p,n):nullptr;}
std::string GetLocalFilePath(const std::string& filename){return {};}
FileHandle* OpenFile(const std::string& path, FileMode mode){return {};}
FileHandle* OpenLocalFile(const std::string& path, FileMode mode){return {};}
bool FileExists(const std::string& name){return {};}
bool LocalFileExists(const std::string& name){return {};}
bool CheckFileWritable(const std::string& filepath){return {};}
bool CheckLocalFileWritable(const std::string& filepath){return {};}
bool CloseFile(FileHandle* file){return {};}
bool IsEndOfFile(FileHandle* file){return {};}
bool FileReadLine(char* str, int count, FileHandle* file){return {};}
u64 FilePosition(FileHandle* file){return {};}
bool FileSeek(FileHandle* file, s64 offset, FileSeekOrigin origin){return {};}
void FileRewind(FileHandle* file){}
u64 FileRead(void* data, u64 size, u64 count, FileHandle* file){return {};}
bool FileFlush(FileHandle* file){return {};}
u64 FileWrite(const void* data, u64 size, u64 count, FileHandle* file){return {};}
u64 FileWriteFormatted(FileHandle* file, const char* fmt, ...){return {};}
u64 FileLength(FileHandle* file){return {};}
void Log(LogLevel level, const char* fmt, ...){}
void WriteNDSSave(const u8* savedata, u32 savelen, u32 writeoffset, u32 writelen, void* userdata){}
void WriteGBASave(const u8* savedata, u32 savelen, u32 writeoffset, u32 writelen, void* userdata){}
void WriteFirmware(const Firmware& firmware, u32 writeoffset, u32 writelen, void* userdata){}
void WriteDateTime(int year, int month, int day, int hour, int minute, int second, void* userdata){}
void MP_Begin(void* userdata){}
void MP_End(void* userdata){}
int MP_SendPacket(u8* data, int len, u64 timestamp, void* userdata){return {};}
int MP_RecvPacket(u8* data, u64* timestamp, void* userdata){return {};}
int MP_SendCmd(u8* data, int len, u64 timestamp, void* userdata){return {};}
int MP_SendReply(u8* data, int len, u64 timestamp, u16 aid, void* userdata){return {};}
int MP_SendAck(u8* data, int len, u64 timestamp, void* userdata){return {};}
int MP_RecvHostPacket(u8* data, u64* timestamp, void* userdata){return {};}
u16 MP_RecvReplies(u8* data, u64 timestamp, u16 aidmask, void* userdata){return {};}
int Net_SendPacket(u8* data, int len, void* userdata){return {};}
int Net_RecvPacket(u8* data, void* userdata){return {};}
void Camera_Start(int num, void* userdata){}
void Camera_Stop(int num, void* userdata){}
void Camera_CaptureFrame(int num, u32* frame, int width, int height, bool yuv, void* userdata){}
void Mic_Start(void* userdata){}
void Mic_Stop(void* userdata){}
int Mic_ReadInput(s16* data, int maxlength, void* userdata){return {};}
AACDecoder* AAC_Init(){return {};}
void AAC_DeInit(AACDecoder* dec){}
bool AAC_Configure(AACDecoder* dec, int frequency, int channels){return {};}
bool AAC_DecodeFrame(AACDecoder* dec, const void* input, int inputlen, void* output, int outputlen){return {};}
bool Addon_KeyDown(KeyType type, void* userdata){return {};}
void Addon_RumbleStart(u32 len, void* userdata){}
void Addon_RumbleStop(void* userdata){}
float Addon_MotionQuery(MotionQueryType type, void* userdata){return {};}
}