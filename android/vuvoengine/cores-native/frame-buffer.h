#pragma once
#include <jni.h>
// Replies vary in length. The last array posted to the page cannot be
// lent to the producer. Snapshots and all other messages are never pooled.
static jbyteArray frameBuffer(JNIEnv* env, bool frame, jsize size, jobjectArray spare, jbyteArray sent) {
  jbyteArray out = nullptr;
  if(frame && spare && size >= 28 && size <= 640*512*4) {
    jsize free = -1;
    for(jsize i = 0; i < env->GetArrayLength(spare); ++i) {
      auto a = (jbyteArray)env->GetObjectArrayElement(spare, i);
      if(!a) { if(free < 0) free = i; continue; }
      if(!env->IsSameObject(a, sent) && env->GetArrayLength(a) == (jsize)size) {
        out = a; break;
      }
      env->DeleteLocalRef(a);
    }
    if(!out && free >= 0) {
      out = env->NewByteArray((jsize)size);
      if(!out) return nullptr;
      env->SetObjectArrayElement(spare, free, out);
    }
  }
  if(!out) out = env->NewByteArray((jsize)size);
  return out;
}
