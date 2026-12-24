; VuvoRetro Engine. GPL-3.0-or-later, see COPYING.
; void KeepRegisters(void (*call)(void*), void* data)
; Calls it and puts back what a Windows function has to leave alone: XMM6 to XMM15 and the rounding mode.
; The recompilers of some MAME machines change them.
.code
KeepRegisters PROC FRAME
 sub rsp,0C8h
 .allocstack 0C8h
 movaps [rsp+20h],xmm6
 .savexmm128 xmm6,20h
 movaps [rsp+30h],xmm7
 .savexmm128 xmm7,30h
 movaps [rsp+40h],xmm8
 .savexmm128 xmm8,40h
 movaps [rsp+50h],xmm9
 .savexmm128 xmm9,50h
 movaps [rsp+60h],xmm10
 .savexmm128 xmm10,60h
 movaps [rsp+70h],xmm11
 .savexmm128 xmm11,70h
 movaps [rsp+80h],xmm12
 .savexmm128 xmm12,80h
 movaps [rsp+90h],xmm13
 .savexmm128 xmm13,90h
 movaps [rsp+0A0h],xmm14
 .savexmm128 xmm14,0A0h
 movaps [rsp+0B0h],xmm15
 .savexmm128 xmm15,0B0h
 .endprolog
 stmxcsr dword ptr [rsp+0C0h]
 mov rax,rcx
 mov rcx,rdx
 call rax
 ldmxcsr dword ptr [rsp+0C0h]
 movaps xmm6,[rsp+20h]
 movaps xmm7,[rsp+30h]
 movaps xmm8,[rsp+40h]
 movaps xmm9,[rsp+50h]
 movaps xmm10,[rsp+60h]
 movaps xmm11,[rsp+70h]
 movaps xmm12,[rsp+80h]
 movaps xmm13,[rsp+90h]
 movaps xmm14,[rsp+0A0h]
 movaps xmm15,[rsp+0B0h]
 add rsp,0C8h
 ret
KeepRegisters ENDP
END
