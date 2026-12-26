// SPDX-License-Identifier: GPL-3.0-only
package io.github.congee55.inkstone.android;
import android.content.*;
import android.net.*;
import org.json.*;
import java.io.IOException;
import java.util.*;
// Preferences contain no endpoint, token, SSID or network identifier.
final class SyncLinkPolicy {
 private static android.content.SharedPreferences prefs(Context c){return c.getSharedPreferences("inkstone_link_preferences_v1",Context.MODE_PRIVATE);}
 static String link(Context c){
  try{ConnectivityManager cm=c.getSystemService(ConnectivityManager.class);NetworkCapabilities nc=cm.getNetworkCapabilities(cm.getActiveNetwork());
      if(nc==null)return "offline";if(nc.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR))return "cellular";
      if(nc.hasTransport(NetworkCapabilities.TRANSPORT_WIFI))return "wifi";if(nc.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))return "wired";
      return nc.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)?"unmetered":"metered";
  }catch(Exception ignored){return "unknown";}
 }
 static JSONObject get(Context c,String local)throws Exception{
    String key=SyncAutoProfile.slot(local);JSONObject saved=new JSONObject(prefs(c).getString(key,"{}"));
    return new JSONObject().put("mode",saved.optString("mode","smart")).put("mobileText",saved.optBoolean("mobileText",true)).put("cacheMiB",saved.optInt("cacheMiB",128)).put("mobileThumbs",saved.optBoolean("mobileThumbs",true)).put("mobileOriginals",saved.optBoolean("mobileOriginals",false)).put("link",link(c));
 }
 static JSONObject set(Context c,String local,JSONObject in)throws Exception{
    String mode=in.getString("mode");if(!Arrays.asList("smart","wifi","all","manual").contains(mode)||!(in.get("mobileText") instanceof Boolean)||!(in.get("mobileOriginals") instanceof Boolean))throw new IOException("附件设置无效。");
    int cap=in.optInt("cacheMiB",128);if(!Arrays.asList(64,128,256,512).contains(cap))throw new IOException("缓存设置无效。");
    JSONObject v=new JSONObject().put("cacheMiB",cap).put("mobileThumbs",in.optBoolean("mobileThumbs",true)).put("mode",mode).put("mobileText",in.getBoolean("mobileText")).put("mobileOriginals",in.getBoolean("mobileOriginals"));
    if(!prefs(c).edit().putString(SyncAutoProfile.slot(local),v.toString()).commit())throw new IOException("本机未保存设置。");return get(c,local);
 }
 static boolean mobile(JSONObject p){return !Arrays.asList("wifi","wired","unmetered","offline").contains(p.optString("link"));}
 static boolean text(Context c,String local)throws Exception{JSONObject p=get(c,local);return !mobile(p)||p.getBoolean("mobileText");}
 static boolean permit(Context c,JSONObject request)throws Exception{
   JSONObject p=get(c,request.getString("Local"));if(mobile(p)&&!p.getBoolean("mobileText"))return false;
   if(mobile(p)&&request.optBoolean("MobileThumbnail")&&!p.getBoolean("mobileThumbs"))return false;
   if(!request.has("MobileOriginalSize"))return true;long size=request.getLong("MobileOriginalSize");if(size<0)return false;
   if(mobile(p)&&size>=1_048_576L&&!p.getBoolean("mobileOriginals"))return false;
   if("get".equals(request.optString("Op"))&&"wifi".equals(p.getString("mode"))&&!Arrays.asList("wifi","wired").contains(p.getString("link")))return false;
   return true;
 }
}

