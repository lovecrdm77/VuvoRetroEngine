package com.gnsoftech.vuvoretro.engine;

// Interleaved stereo. Continue the envelope across device writes. Never
// repeat a previous block. Only synthetic test sessions keep half a second.
final class AudioTail {
	private final int length;
	private final float[] history;
	private int cursor, count, left;
	private float l, r;
	AudioTail(int rate, boolean test) {
		length = Math.max(1,rate * 8 / 1000);
		history = test ? new float[rate] : null;
	}
	void finish(float[] data, int filled) {
		if (filled > 0) {
			l = data[2*filled-2]; r = data[2*filled-1];
			left = length;
		}
		for (int i = 2*filled; i < data.length; i+=2) {
			float gain = left == 0 ? 0 : (float)--left/length;
			data[i] = l * gain;
			data[i+1] = r * gain;
		}
		if (history != null) {
			for (float value : data) {
				history[cursor] = value;
				cursor = (cursor+1)%history.length;
			}
			count = Math.min(history.length,count+data.length);
		}
	}
	float[] fade() {
		float[] result = new float[left*2];
		finish(result,0);
		return result;
	}
	int at(int n) { return Math.round(32768*history[(cursor+history.length-n)%history.length]); }
	String summary() {
		int repeats=0, peak=0;
		for (int i=1;i<=count;i++) peak=Math.max(peak,Math.abs(at(i)));
		for (int k=1;k+767<=count;k+=384) {
			boolean same=true, signal=false;
			for (int i=k;i<k+384;i++) {
				if (at(i)!=at(i+384)) { same=false; break; }
				signal |= at(i)!=0;
			}
			if (same && signal) repeats++;
		}
		return "qa frames="+count/2+" repeats="+repeats+" peak="+peak+" last="+Math.max(Math.abs(at(1)),Math.abs(at(2)));
	}
}
