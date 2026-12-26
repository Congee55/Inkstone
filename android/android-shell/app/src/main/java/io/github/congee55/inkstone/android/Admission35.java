// SPDX-License-Identifier: GPL-3.0-only
package io.github.congee55.inkstone.android;
import android.os.SystemClock;
import java.util.*;
import org.json.*;

// Separate foreground demand from an actual publication. Never cancel a
// manifest write. Neither a timestamp nor a cache entry authorizes a read.
final class Admission35 {
 static volatile boolean visible;
 static final ThreadLocal<Boolean> background=new ThreadLocal<>();
 private static final LinkedHashMap<String,Long> ends=new LinkedHashMap<>(16,.75f,true);
 static String scope(JSONObject q)throws Exception{JSONArray x=new JSONArray();for(String k:new String[]{"Local","Vault","Provider","Endpoint","User","Password","Key","Token","Prefix","Region","Certificate","SFTPKey"})x.put(q.optString(k));return android.util.Base64.encodeToString(java.security.MessageDigest.getInstance("SHA-256").digest(x.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8)),android.util.Base64.NO_WRAP);}
 static synchronized void completed(JSONObject q)throws Exception{ends.put(scope(q),SystemClock.elapsedRealtime());if(ends.size()>32)ends.remove(ends.keySet().iterator().next());}
 static synchronized long remaining(JSONObject q)throws Exception{Long t=ends.get(scope(q));return t==null?0:Math.max(0,20000-(SystemClock.elapsedRealtime()-t));}
 static boolean yield(){return Boolean.TRUE.equals(background.get())&&visible;}
}
