// SPDX-License-Identifier: GPL-3.0-only
package io.github.congee55.inkstone.android;
import android.content.Context;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.os.Looper;
import java.io.IOException;
import java.util.TreeSet;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONArray;

/** Opt-in, time-bounded DNS-SD browse. Not an identity system: we never resolve
 * a discovered hostname, establish a socket, read TXT data or save identifiers. */
final class NearbyPresence{
 static final String TYPE="_inkstone-sync._tcp.";
 static boolean allowed(String type,String name){
  return(type!=null&&(TYPE.equals(type)||TYPE.substring(0,TYPE.length()-1).equals(type)))&&name!=null&&name.matches("ink-[0-9a-f]{12}");
 }
 static JSONArray find(Context context)throws IOException{
  if(Looper.myLooper()==Looper.getMainLooper())throw new IOException("请在后台查找附近设备。");
  NsdManager nsd=(NsdManager)context.getApplicationContext().getSystemService(Context.NSD_SERVICE);
  if(nsd==null)throw new IOException("此设备不支持附近发现。");
  TreeSet<String> names=new TreeSet<>();CountDownLatch ended=new CountDownLatch(1);
  AtomicBoolean closing=new AtomicBoolean(false),failed=new AtomicBoolean(false),active=new AtomicBoolean(false);
  NsdManager.DiscoveryListener listener=new NsdManager.DiscoveryListener(){
   public void onStartDiscoveryFailed(String t,int reason){failed.set(true);ended.countDown();}
   public void onStopDiscoveryFailed(String t,int reason){ended.countDown();}
   public void onDiscoveryStarted(String t){active.set(true);if(closing.get())try{nsd.stopServiceDiscovery(this);}catch(RuntimeException ignored){} }
   public void onDiscoveryStopped(String t){active.set(false);ended.countDown();}
   public void onServiceFound(NsdServiceInfo s){if(s==null||closing.get()||!allowed(s.getServiceType(),s.getServiceName()))return;synchronized(names){if(names.size()<12)names.add(s.getServiceName());}}
   public void onServiceLost(NsdServiceInfo s){if(s==null||!allowed(s.getServiceType(),s.getServiceName()))return;synchronized(names){names.remove(s.getServiceName());}}
  };
  try{
   nsd.discoverServices(TYPE,NsdManager.PROTOCOL_DNS_SD,listener);ended.await(4200,TimeUnit.MILLISECONDS);
   if(failed.get())throw new IOException("本机网络不允许附近发现，仍可扫码。");
   synchronized(names){return new JSONArray(names);}
  }catch(InterruptedException e){Thread.currentThread().interrupt();throw new IOException("已取消附近发现。");}
  catch(RuntimeException e){throw new IOException("本机网络不允许附近发现，仍可扫码。");}
  finally{closing.set(true);try{nsd.stopServiceDiscovery(listener);}catch(RuntimeException ignored){}}
 }
 private NearbyPresence(){}
}

