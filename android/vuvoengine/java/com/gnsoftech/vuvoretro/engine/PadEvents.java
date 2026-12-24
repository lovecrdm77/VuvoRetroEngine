package com.gnsoftech.vuvoretro.engine;

import android.content.Context;
import android.hardware.input.InputManager;
import android.os.SystemClock;
import android.view.InputDevice;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.webkit.WebView;
import java.util.LinkedHashMap;
import java.util.Locale;
import org.json.JSONArray;

/** Already connected devices only. UI-thread events, no scanning or polling. */
final class PadEvents implements InputManager.InputDeviceListener {
    private final InputManager inputs;
    private final WebView web;
    private final LinkedHashMap<Integer,Pad> pads=new LinkedHashMap<>();
    private boolean active,keyboard;
    boolean owns(WebView view){return web==view;}
    private static class Pad {
        String name,id;
        int instance;
        long bits;
        int[] axes=new int[8];
        int family;
        Pad(InputDevice d){
            instance=d.getId();
            name=d.getName();
            String model=name.toLowerCase(Locale.ROOT);
            int v=d.getVendorId();
            family=v==1356||model.contains("dualshock")||model.contains("dualsense")||model.contains("playstation")||model.equals("wireless controller")?2:
                v==1406||model.contains("switch")||model.contains("joy-con")?3:
                v==1118||model.contains("xbox")?1:0;
            // The descriptor never leaves the process. InputDevice IDs can change on reconnect.
            long hash=1469598103934665603L;
            for(char c:String.valueOf(d.getDescriptor()).toCharArray()) hash=(hash^c)*1099511628211L;
            id=Long.toString(hash&Long.MAX_VALUE);
        }
    }
    PadEvents(WebView view){
        web=view;
        inputs=(InputManager)view.getContext().getSystemService(Context.INPUT_SERVICE);
    }
    private static boolean match(int src,int kind){return (src&kind)==kind;}
    private static boolean game(int src){return match(src,InputDevice.SOURCE_JOYSTICK)||match(src,InputDevice.SOURCE_GAMEPAD);}
    private void notifyPage(String action,long when){
        if(!active)return;
        JSONArray all=new JSONArray();
        for(Pad d:pads.values()){
            JSONArray axes=new JSONArray();
            for(int v:d.axes)axes.put(v);
            all.put(new JSONArray().put(d.id).put(d.name).put(d.family).put(Long.toString(d.bits)).put(axes));
        }
        JSONArray data=new JSONArray().put(action).put(keyboard).put(all).put(Math.max(0,SystemClock.uptimeMillis()-when));
        web.evaluateJavascript("window.vuvoHardware&&window.vuvoHardware("+data.toString()+")",null);
    }
    void start(){
        if(!active){active=true;inputs.registerInputDeviceListener(this,null);}
        refresh();web.removeCallbacks(ready);web.postDelayed(ready,350);web.postDelayed(ready,1750);
    }
    private final Runnable ready=this::refresh;
    void stop(){
        if(!active)return;
        web.removeCallbacks(ready);pads.clear();notifyPage("stop",SystemClock.uptimeMillis());
        active=false;inputs.unregisterInputDeviceListener(this);
    }
    void refresh(){
        if(!active)return;
        keyboard=false;
        for(int k:inputs.getInputDeviceIds()){
            InputDevice d=inputs.getInputDevice(k);
            if(d==null||d.isVirtual())continue;
            if(game(d.getSources())){
                if(!pads.containsKey(k)&&pads.size()<8){
                    Pad p=new Pad(d);String orig=p.id;int extra=0;
                    boolean used;
                    do{used=false;for(Pad old:pads.values())if(old.id.equals(p.id)){used=true;p.id=orig+"-"+(++extra);break;}}while(used);
                    pads.put(k,p);
                }
            }else if(d.getKeyboardType()==InputDevice.KEYBOARD_TYPE_ALPHABETIC)keyboard=true;
        }
        notifyPage("devices",SystemClock.uptimeMillis());
    }
    public void onInputDeviceAdded(int i){refresh();}
    public void onInputDeviceChanged(int i){refresh();}
    public void onInputDeviceRemoved(int i){
        if(pads.remove(i)!=null)notifyPage("lost",SystemClock.uptimeMillis());
        refresh();
    }
    static int index(int k){
        switch(k){
        case 96:return 0;case 97:return 1;case 99:return 2;case 100:return 3;
        case 102:return 4;case 103:return 5;case 104:return 6;case 105:return 7;
        case 109:case 4:return 8;case 108:return 9;case 106:return 10;case 107:return 11;
        case 19:return 12;case 20:return 13;case 21:return 14;case 22:return 15;
        case 98:return 16;case 101:return 17;case 110:return 18;case 23:return 0;
        default:return k>=188&&k<=203?19+k-188:-1;
        }
    }
    boolean key(KeyEvent e){
        if(!active)return false;
        Pad d=pads.get(e.getDeviceId());
        if(d==null&&game(e.getSource())){refresh();d=pads.get(e.getDeviceId());}
        if(d==null)return false;
        int i=index(e.getKeyCode());if(i<0)return false;
        long before=d.bits;
        if(e.getAction()==KeyEvent.ACTION_DOWN)d.bits|=1L<<i;else d.bits&=~(1L<<i);
        if(before!=d.bits)notifyPage("input",e.getEventTime());
        return true;
    }
    private int axis(MotionEvent e,int... codes){
        for(int code:codes)if(e.getDevice().getMotionRange(code,e.getSource())!=null){
            return Math.round(32767*Math.max(-1,Math.min(1,e.getAxisValue(code))));
        }
        return 0;
    }
    boolean motion(MotionEvent e){
        if(!active||!match(e.getSource(),InputDevice.SOURCE_JOYSTICK)||e.getDevice()==null)return false;
        Pad p=pads.get(e.getDeviceId());
        if(p==null){refresh();p=pads.get(e.getDeviceId());}
        if(p==null)return false;
        int[] a={axis(e,0),axis(e,1),axis(e,11,12),axis(e,14,13),axis(e,17,23),axis(e,18,22),axis(e,15),axis(e,16)};
        if(!java.util.Arrays.equals(p.axes,a)){p.axes=a;notifyPage("input",e.getEventTime());}
        return true;
    }
}